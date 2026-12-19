import crypto from 'node:crypto';
import type { Express, Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { HttpError } from '../errors.js';
import { newId } from '../db.js';
import { EvaluatorError } from '../gemini.js';
import { InvalidImageError, prepareImage } from '../quality.js';
import { InvalidAiOutputError, evaluateSchema, normaliseAiOutput } from '../validation.js';
import { C, applyEvaluation, audit, deleteSubmissionCascade, getUsageToday, nowIso, owned, recordUsage } from '../helpers.js';
import type { Evaluation, Exam, PageImage, Result, Student, Submission } from '../types.js';

const uidOf = (req: Request) => req.user!.uid;
const param = (req: Request, name: string) => String(req.params[name] ?? '');
const flag = (v: unknown) => v === '1' || v === 'true' || v === true;

export function registerSubmissionRoutes(app: Express, deps: AppDeps) {
  const { repo, blobs } = deps;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: deps.limits.maxUploadBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!/^image\/(jpe?g|png|webp)$/i.test(file.mimetype)) return cb(new HttpError(415, 'Only JPG, JPEG, PNG and WebP images are supported.'));
      cb(null, true);
    },
  });

  const loadSub = (req: Request) => owned<Submission>(repo, C.submissions, param(req, 'id'), uidOf(req), 'Answer sheet');

  app.get('/api/submissions', async (req, res) => {
    const uid = uidOf(req);
    const examId = typeof req.query.examId === 'string' ? req.query.examId : undefined;
    const subs = await repo.query<Submission>(C.submissions, examId ? { teacherId: uid, examId } : { teacherId: uid });
    const results = await repo.query<Result>(C.results, examId ? { teacherId: uid, examId } : { teacherId: uid });
    res.json({
      submissions: subs
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s) => {
          const r = results.find((x) => x.submissionId === s.id);
          return {
            ...s,
            pages: s.pages.map((p) => ({ ...p, storagePath: undefined })),
            summary: r
              ? {
                  flagged: r.questions.filter((q) => q.ai.needsTeacherReview).length,
                  aiTotal: r.questions.reduce((t, q) => t + (q.ai.suggestedMarks ?? 0), 0),
                  approvedTotal: r.totalApproved,
                  maxTotal: r.maxTotal,
                  demo: r.demo,
                }
              : null,
          };
        }),
    });
  });

  // Create (or find) the submission for an exam + student pair. One per pair prevents duplicate grading.
  app.post('/api/submissions', async (req, res) => {
    const uid = uidOf(req);
    const { examId, studentId } = z.object({ examId: z.string().min(1).max(64), studentId: z.string().min(1).max(64) }).parse(req.body);
    const exam = await owned<Exam>(repo, C.exams, examId, uid, 'Examination');
    const student = await owned<Student>(repo, C.students, studentId, uid, 'Student');
    if (!exam.studentIds.includes(student.id)) {
      throw new HttpError(400, `${student.name} is not assigned to "${exam.name}". Add them to the exam first.`, 'not_assigned');
    }
    const existing = (await repo.query<Submission>(C.submissions, { teacherId: uid, examId, studentId }))[0];
    if (existing) return res.json({ submission: existing, existing: true });
    const t = nowIso();
    const sub: Submission = { id: newId(), teacherId: uid, examId, studentId, pages: [], status: 'draft', lockedAt: null, lastError: null, createdAt: t, updatedAt: t };
    await repo.set(C.submissions, sub);
    await audit(repo, { teacherId: uid, action: 'submission_created', submissionId: sub.id, examId, studentId });
    res.status(201).json({ submission: sub, existing: false });
  });

  app.get('/api/submissions/:id', async (req, res) => {
    const sub = await loadSub(req);
    res.json({ submission: { ...sub, pages: sub.pages.map((p) => ({ ...p, storagePath: undefined })) } });
  });

  app.delete('/api/submissions/:id', async (req, res) => {
    const sub = await loadSub(req);
    await deleteSubmissionCascade(repo, blobs, sub);
    await audit(repo, { teacherId: sub.teacherId, action: 'submission_deleted', examId: sub.examId, note: `Deleted an answer sheet (${sub.pages.length} pages) and its evaluation` });
    res.json({ deleted: true });
  });

  /** Before pages change, make sure an approved result is not silently invalidated. */
  async function guardPageChange(req: Request, sub: Submission) {
    if (sub.status === 'evaluating') throw new HttpError(409, 'This answer sheet is being evaluated right now. Please wait for it to finish.', 'busy');
    const result = await repo.get<Result>(C.results, sub.id);
    if (result?.status === 'approved' && !flag(req.query.confirm)) {
      throw new HttpError(409, 'Marks for this answer sheet are already approved. Changing pages will reopen it for review and re-evaluation.', 'approved_confirm');
    }
    return result;
  }

  async function afterPageChange(sub: Submission, result: Result | null, pages: PageImage[], action: string, note: string) {
    const t = nowIso();
    await repo.update(C.submissions, sub.id, { pages, status: 'draft', updatedAt: t, lastError: null });
    if (result?.status === 'approved') {
      await repo.update(C.results, sub.id, { status: 'in_review', totalApproved: null, approvedAt: null, updatedAt: t, questions: result.questions.map((q) => ({ ...q, finalMarks: null })) });
      await audit(repo, { teacherId: sub.teacherId, action: 'approval_revoked', submissionId: sub.id, examId: sub.examId, studentId: sub.studentId, note: 'Pages changed after approval' });
    }
    await audit(repo, { teacherId: sub.teacherId, action, submissionId: sub.id, examId: sub.examId, studentId: sub.studentId, note });
  }

  // Upload one page (call once per file so the browser can show per-file progress).
  // ?replacePageId=... replaces a page in place; ?allowDuplicate=1 accepts an image already used elsewhere.
  app.post('/api/submissions/:id/pages', upload.single('image'), async (req, res) => {
    const uid = uidOf(req);
    const sub = await loadSub(req);
    if (!req.file) throw new HttpError(400, 'Choose an image to upload.');
    const result = await guardPageChange(req, sub);
    const replaceId = typeof req.query.replacePageId === 'string' ? req.query.replacePageId : '';
    const replaceIdx = replaceId ? sub.pages.findIndex((p) => p.id === replaceId) : -1;
    if (replaceId && replaceIdx < 0) throw new HttpError(404, 'Page to replace not found.');
    if (!replaceId && sub.pages.length >= deps.limits.maxPagesPerSubmission) {
      throw new HttpError(400, `A student can have at most ${deps.limits.maxPagesPerSubmission} pages.`);
    }

    const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const sameHere = sub.pages.findIndex((p) => p.sha256 === sha);
    if (sameHere >= 0 && sameHere !== replaceIdx) {
      throw new HttpError(409, `This exact image is already page ${sameHere + 1} of this answer sheet.`, 'duplicate_in_submission');
    }
    if (!flag(req.query.allowDuplicate)) {
      const others = (await repo.query<Submission>(C.submissions, { teacherId: uid })).filter((s) => s.id !== sub.id && s.pages.some((p) => p.sha256 === sha));
      if (others.length) {
        const s0 = others[0];
        const [st, ex] = await Promise.all([repo.get<Student>(C.students, s0.studentId), repo.get<Exam>(C.exams, s0.examId)]);
        throw new HttpError(409, `This exact image was already uploaded for ${st?.name ?? 'another student'} (${ex?.name ?? 'another exam'}). Upload it anyway?`, 'duplicate_elsewhere');
      }
    }

    let prepared;
    try {
      prepared = await prepareImage(req.file.buffer);
    } catch (e) {
      if (e instanceof InvalidImageError) throw new HttpError(415, e.message);
      throw e;
    }
    const pageId = replaceIdx >= 0 ? newId() : newId();
    const storagePath = `teachers/${uid}/submissions/${sub.id}/${pageId}.jpg`;
    await blobs.put(storagePath, prepared.data, prepared.contentType);
    const page: PageImage = {
      id: pageId,
      storagePath,
      contentType: prepared.contentType,
      size: prepared.data.length,
      sha256: prepared.sha256,
      width: prepared.width,
      height: prepared.height,
      quality: prepared.quality,
      uploadedAt: nowIso(),
    };
    const pages = [...sub.pages];
    if (replaceIdx >= 0) {
      const old = pages[replaceIdx];
      pages[replaceIdx] = page;
      await blobs.delete(old.storagePath).catch(() => undefined);
    } else pages.push(page);
    await afterPageChange(sub, result, pages, replaceIdx >= 0 ? 'page_replaced' : 'page_uploaded', replaceIdx >= 0 ? `Replaced page ${replaceIdx + 1}` : `Uploaded page ${pages.length}`);
    res.status(201).json({ page: { ...page, storagePath: undefined }, pageNumber: (replaceIdx >= 0 ? replaceIdx : pages.length - 1) + 1, warnings: page.quality.warnings });
  });

  app.delete('/api/submissions/:id/pages/:pageId', async (req, res) => {
    const sub = await loadSub(req);
    const result = await guardPageChange(req, sub);
    const idx = sub.pages.findIndex((p) => p.id === param(req, 'pageId'));
    if (idx < 0) throw new HttpError(404, 'Page not found.');
    await blobs.delete(sub.pages[idx].storagePath).catch(() => undefined);
    const pages = sub.pages.filter((_, i) => i !== idx);
    await afterPageChange(sub, result, pages, 'page_deleted', `Removed page ${idx + 1}`);
    res.json({ deleted: true });
  });

  app.put('/api/submissions/:id/pages/order', async (req, res) => {
    const sub = await loadSub(req);
    const { pageIds } = z.object({ pageIds: z.array(z.string()).max(50) }).parse(req.body);
    if (pageIds.length !== sub.pages.length || !sub.pages.every((p) => pageIds.includes(p.id))) {
      throw new HttpError(400, 'Page order must include every page exactly once.');
    }
    const result = await guardPageChange(req, sub);
    const pages = pageIds.map((id) => sub.pages.find((p) => p.id === id)!);
    await afterPageChange(sub, result, pages, 'pages_reordered', 'Changed page order');
    res.json({ ok: true });
  });

  // Images are private: streamed only to the owning teacher.
  app.get('/api/submissions/:id/pages/:pageId/image', async (req, res) => {
    const sub = await loadSub(req);
    const page = sub.pages.find((p) => p.id === param(req, 'pageId'));
    if (!page) throw new HttpError(404, 'Page not found.');
    const data = await blobs.get(page.storagePath);
    res.set({ 'Content-Type': page.contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(data);
  });

  // ---------- AI evaluation ----------
  app.post('/api/submissions/:id/evaluate', async (req, res) => {
    const uid = uidOf(req);
    const body = evaluateSchema.parse(req.body ?? {});
    const sub = await loadSub(req);
    if (!deps.evaluator) {
      throw new HttpError(503, 'Gemini is not configured on the server. Set GEMINI_API_KEY (or Vertex AI) and redeploy.', 'gemini_not_configured');
    }
    const evaluator = deps.evaluator;
    if (sub.pages.length === 0) throw new HttpError(400, 'Upload at least one page before evaluating.');
    const exam = await owned<Exam>(repo, C.exams, sub.examId, uid, 'Examination');
    if (exam.questions.length === 0) throw new HttpError(400, 'Add questions and the answer key to this examination first.');
    const prevResult = await repo.get<Result>(C.results, sub.id);
    if (prevResult?.status === 'approved') throw new HttpError(409, 'Marks are already approved. Reopen the review before re-evaluating.', 'approved');

    let questions = exam.questions;
    if (body.questionNumbers?.length) {
      if (!prevResult) throw new HttpError(400, 'Run a full evaluation before re-evaluating single questions.');
      questions = exam.questions.filter((q) => body.questionNumbers!.includes(q.number));
      if (!questions.length) throw new HttpError(400, 'None of those question numbers are in this examination.');
    }

    const fingerprint = crypto
      .createHash('sha256')
      .update(JSON.stringify([evaluator.model, exam.version, sub.pages.map((p) => p.sha256), questions.map((q) => q.number), body.teacherHint ?? '', body.corrections ?? []]))
      .digest('hex');
    if (!body.force) {
      const same = (await repo.query<Evaluation>(C.evaluations, { teacherId: uid, submissionId: sub.id, fingerprint, status: 'succeeded' }))[0];
      if (same && prevResult) {
        return res.json({ reused: true, evaluationId: same.id, message: 'These pages were already evaluated with the same answer key. Open the review, or choose Re-evaluate to run Gemini again.' });
      }
    }

    const usage = await getUsageToday(repo, uid);
    if (usage.evaluations >= deps.limits.dailyEvaluationsPerTeacher) {
      throw new HttpError(429, `Daily evaluation limit reached (${deps.limits.dailyEvaluationsPerTeacher}). It resets at midnight UTC.`, 'quota');
    }

    // Lock the submission so double clicks or parallel tabs cannot start duplicate paid requests.
    const lockMs = deps.limits.evaluationLockMs;
    let gotLock = false;
    await repo.transact<Submission>(C.submissions, sub.id, (cur) => {
      if (!cur) return undefined;
      if (cur.status === 'evaluating' && cur.lockedAt && Date.now() - Date.parse(cur.lockedAt) < lockMs) return undefined;
      gotLock = true;
      return { ...cur, status: 'evaluating', statusBeforeLock: cur.status === 'evaluating' ? (cur.statusBeforeLock ?? 'draft') : cur.status, lockedAt: nowIso() };
    });
    if (!gotLock) throw new HttpError(409, 'This answer sheet is already being evaluated. Please wait.', 'busy');

    const started = Date.now();
    const evId = newId();
    const base: Omit<Evaluation, 'status' | 'error' | 'output' | 'usage' | 'attempts' | 'durationMs'> = {
      id: evId,
      teacherId: uid,
      submissionId: sub.id,
      examId: exam.id,
      studentId: sub.studentId,
      model: evaluator.model,
      demo: evaluator.demo,
      examVersion: exam.version,
      fingerprint,
      scopeQuestionNumbers: body.questionNumbers?.length ? questions.map((q) => q.number) : null,
      teacherHint: body.teacherHint || null,
      createdAt: nowIso(),
    };

    try {
      const pages = await Promise.all(sub.pages.map(async (p) => ({ mimeType: p.contentType, data: await blobs.get(p.storagePath) })));
      let raw;
      let output;
      let attemptsUsed = 0;
      let tokens = { inputTokens: 0, outputTokens: 0 };
      // One extra try if Gemini returns JSON that fails validation; never loop indefinitely.
      for (let round = 0; round < 2; round++) {
        raw = await evaluator.evaluate({ exam, questions, pages, teacherHint: body.teacherHint, teacherCorrections: body.corrections });
        attemptsUsed += raw.attempts;
        tokens = { inputTokens: tokens.inputTokens + raw.usage.inputTokens, outputTokens: tokens.outputTokens + raw.usage.outputTokens };
        try {
          output = normaliseAiOutput(raw.raw, questions, sub.pages.length);
          break;
        } catch (e) {
          if (!(e instanceof InvalidAiOutputError) || round === 1) throw Object.assign(e as Error, { tokens, attemptsUsed });
        }
      }
      const evaluation: Evaluation = { ...base, status: 'succeeded', error: null, output: output!, usage: tokens, attempts: attemptsUsed, durationMs: Date.now() - started };
      await repo.set(C.evaluations, evaluation);
      const result = applyEvaluation(prevResult, exam, sub, evaluation);
      await repo.set(C.results, result);

      // Attach Gemini-detected page problems to the page quality warnings.
      const pagesWithAi = sub.pages.map((p, i) => {
        const aiIssues = output!.pageIssues.find((x) => x.pageIndex === i + 1)?.issues ?? [];
        return { ...p, quality: { ...p.quality, warnings: [...p.quality.warnings.filter((w) => w.source !== 'gemini'), ...aiIssues] } };
      });
      await repo.update(C.submissions, sub.id, { status: 'needs_review', lockedAt: null, lastError: null, pages: pagesWithAi, updatedAt: nowIso() });
      await recordUsage(repo, uid, { ok: true, ...tokens });
      await audit(repo, {
        teacherId: uid,
        action: base.scopeQuestionNumbers ? 're_evaluated' : prevResult ? 're_evaluated' : 'ai_evaluated',
        submissionId: sub.id,
        examId: exam.id,
        studentId: sub.studentId,
        after: { evaluationId: evId, model: evaluator.model, suggested: output!.questions.map((q) => ({ q: q.questionNumber, marks: q.suggestedMarks })) },
        note: [evaluator.demo ? 'DEMO (simulated)' : `Model ${evaluator.model}`, base.scopeQuestionNumbers ? `questions ${base.scopeQuestionNumbers.join(', ')}` : 'all questions', body.teacherHint ? `hint: ${body.teacherHint}` : ''].filter(Boolean).join(' · '),
      });
      res.json({ evaluationId: evId, result, demo: evaluator.demo });
    } catch (err) {
      const e = err as Error & { tokens?: { inputTokens: number; outputTokens: number }; attemptsUsed?: number };
      const message = err instanceof EvaluatorError || err instanceof InvalidAiOutputError ? e.message : 'Evaluation failed unexpectedly.';
      if (!(err instanceof EvaluatorError || err instanceof InvalidAiOutputError)) console.error(`[evaluate] submission=${sub.id}:`, e?.message);
      await repo.set(C.evaluations, { ...base, status: 'failed', error: message, output: null, usage: e.tokens ?? { inputTokens: 0, outputTokens: 0 }, attempts: e.attemptsUsed ?? (err instanceof EvaluatorError ? err.attempts : 1), durationMs: Date.now() - started } satisfies Evaluation);
      // Restore the previous state: an earlier successful evaluation stays intact.
      const restore = prevResult ? 'needs_review' : 'failed';
      await repo.update(C.submissions, sub.id, { status: restore, lockedAt: null, lastError: message, updatedAt: nowIso() });
      await recordUsage(repo, uid, { ok: false, ...(e.tokens ?? { inputTokens: 0, outputTokens: 0 }) });
      await audit(repo, { teacherId: uid, action: 'ai_evaluation_failed', submissionId: sub.id, examId: exam.id, studentId: sub.studentId, note: message });
      throw new HttpError(502, message, 'evaluation_failed');
    }
  });
}
