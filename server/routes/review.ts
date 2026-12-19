import type { Express, Request } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { HttpError } from '../errors.js';
import { computeExamAnalytics } from '../analytics.js';
import { C, audit, deleteSubmissionCascade, nowIso, owned } from '../helpers.js';
import { reviewPatchSchema } from '../validation.js';
import type { AuditEntry, Evaluation, Exam, Result, ResultQuestion, Student, Submission, TeacherProfile, UsageDay } from '../types.js';

const uidOf = (req: Request) => req.user!.uid;
const param = (req: Request, name: string) => String(req.params[name] ?? '');

export function approvalProblems(result: Result, exam: Exam): string[] {
  const problems: string[] = [];
  for (const q of exam.questions) {
    const rq = result.questions.find((x) => x.questionId === q.id);
    if (!rq) problems.push(`Q${q.number} has no evaluation (the answer key changed). Re-evaluate first.`);
    else if (rq.maxMarks !== q.maxMarks) problems.push(`Q${q.number} maximum marks changed in the answer key. Re-evaluate it.`);
  }
  for (const rq of result.questions) {
    if (rq.mappingStatus !== 'confirmed') problems.push(`Q${rq.number}: confirm the question mapping (${rq.mappingStatus}).`);
    if (rq.ai.needsTeacherReview && rq.decision === 'pending') problems.push(`Q${rq.number} is flagged for review: accept, edit or reject the AI suggestion.`);
    const marks = rq.teacherMarks ?? (rq.decision === 'rejected' ? null : rq.ai.suggestedMarks);
    if (marks === null || marks === undefined) problems.push(`Q${rq.number} needs marks from you.`);
  }
  return problems;
}

export function registerReviewRoutes(app: Express, deps: AppDeps) {
  const { repo, blobs } = deps;

  const loadResult = (req: Request) => owned<Result>(repo, C.results, param(req, 'id'), uidOf(req), 'Evaluation');

  // Everything the review panel needs in one call.
  app.get('/api/review/:id', async (req, res) => {
    const uid = uidOf(req);
    const sub = await owned<Submission>(repo, C.submissions, param(req, 'id'), uid, 'Answer sheet');
    const [exam, student, result, evaluations, auditEntries] = await Promise.all([
      owned<Exam>(repo, C.exams, sub.examId, uid, 'Examination'),
      repo.get<Student>(C.students, sub.studentId),
      repo.get<Result>(C.results, sub.id),
      repo.query<Evaluation>(C.evaluations, { teacherId: uid, submissionId: sub.id }),
      repo.query<AuditEntry>(C.audit, { teacherId: uid, submissionId: sub.id }),
    ]);
    const lastOk = evaluations.filter((e) => e.status === 'succeeded').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    res.json({
      submission: { ...sub, pages: sub.pages.map((p) => ({ ...p, storagePath: undefined })) },
      exam,
      student,
      result,
      examChangedSinceEvaluation: Boolean(lastOk && lastOk.examVersion < exam.version),
      approvalProblems: result && result.status !== 'approved' ? approvalProblems(result, exam) : [],
      evaluations: evaluations
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((e) => ({ id: e.id, status: e.status, model: e.model, demo: e.demo, createdAt: e.createdAt, error: e.error, scopeQuestionNumbers: e.scopeQuestionNumbers, teacherHint: e.teacherHint, attempts: e.attempts, durationMs: e.durationMs, usage: e.usage, suggested: e.output?.questions.map((q) => ({ q: q.questionNumber, marks: q.suggestedMarks })) ?? null })),
      audit: auditEntries.sort((a, b) => b.at.localeCompare(a.at)),
    });
  });

  app.get('/api/evaluations/:id', async (req, res) => {
    const ev = await owned<Evaluation>(repo, C.evaluations, param(req, 'id'), uidOf(req), 'Evaluation');
    res.json({ evaluation: ev });
  });

  app.patch('/api/results/:id/questions/:number', async (req, res) => {
    const uid = uidOf(req);
    const result = await loadResult(req);
    if (result.status === 'approved') throw new HttpError(409, 'Marks are approved. Reopen the review to make changes.', 'approved');
    const body = reviewPatchSchema.parse(req.body);
    const number = Number(param(req, 'number'));
    const idx = result.questions.findIndex((q) => q.number === number);
    if (idx < 0) throw new HttpError(404, 'Question not found in this evaluation.');
    const q = result.questions[idx];
    const next: ResultQuestion = { ...q };

    if (body.extractedAnswer !== undefined) next.extractedAnswer = body.extractedAnswer;
    if (body.feedback !== undefined) next.feedback = body.feedback;
    if (body.teacherComment !== undefined) next.teacherComment = body.teacherComment;
    if (body.confirmMapping) next.mappingStatus = 'confirmed';
    if (body.teacherMarks !== undefined) {
      if (body.teacherMarks !== null && body.teacherMarks > q.maxMarks) throw new HttpError(400, `Marks cannot exceed ${q.maxMarks}.`);
      next.teacherMarks = body.teacherMarks === null ? null : Math.round(body.teacherMarks * 4) / 4;
      if (next.teacherMarks !== null && next.decision !== 'rejected') next.decision = next.teacherMarks === q.ai.suggestedMarks ? 'accepted' : 'edited';
    }
    if (body.decision) {
      if (body.decision === 'accepted') {
        if (q.ai.suggestedMarks === null) throw new HttpError(400, 'There is no AI suggestion to accept for this question. Enter marks instead.');
        next.teacherMarks = null;
      }
      if (body.decision === 'rejected' && body.teacherMarks === undefined) next.teacherMarks = null;
      next.decision = body.decision;
    }

    const changed = (Object.keys(next) as (keyof ResultQuestion)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(q[k]));
    if (!changed.length) return res.json({ question: q, approvalProblems: [] });
    const questions = result.questions.map((x, i) => (i === idx ? next : x));
    await repo.update(C.results, result.id, { questions, updatedAt: nowIso() });
    const pick = (o: ResultQuestion) => Object.fromEntries(changed.map((k) => [k, o[k]]));
    await audit(repo, {
      teacherId: uid,
      action: body.decision === 'rejected' ? 'ai_suggestion_rejected' : changed.length === 1 && changed[0] === 'mappingStatus' ? 'mapping_confirmed' : body.decision === 'accepted' ? 'ai_suggestion_accepted' : 'question_edited',
      submissionId: result.submissionId,
      examId: result.examId,
      studentId: result.studentId,
      questionNumber: number,
      before: pick(q),
      after: pick(next),
    });
    const exam = await owned<Exam>(repo, C.exams, result.examId, uid, 'Examination');
    res.json({ question: next, approvalProblems: approvalProblems({ ...result, questions }, exam) });
  });

  app.post('/api/results/:id/approve', async (req, res) => {
    const uid = uidOf(req);
    const result = await loadResult(req);
    if (result.status === 'approved') return res.json({ result });
    const exam = await owned<Exam>(repo, C.exams, result.examId, uid, 'Examination');
    const problems = approvalProblems(result, exam);
    if (problems.length) throw new HttpError(400, 'Some questions still need your attention before approval.', 'not_ready', problems);
    const t = nowIso();
    const questions = result.questions.map((q) => {
      const finalMarks = q.teacherMarks ?? q.ai.suggestedMarks!;
      return { ...q, finalMarks, decision: q.decision === 'pending' ? ('accepted' as const) : q.decision };
    });
    const total = questions.reduce((s, q) => s + (q.finalMarks ?? 0), 0);
    const next: Result = { ...result, questions, status: 'approved', totalApproved: total, maxTotal: exam.questions.reduce((s, q) => s + q.maxMarks, 0), approvedAt: t, updatedAt: t };
    await repo.set(C.results, next);
    await repo.update(C.submissions, result.submissionId, { status: 'approved', updatedAt: t });
    await audit(repo, {
      teacherId: uid,
      action: 'result_approved',
      submissionId: result.submissionId,
      examId: result.examId,
      studentId: result.studentId,
      after: { total, maxTotal: next.maxTotal, marks: questions.map((q) => ({ q: q.number, ai: q.ai.suggestedMarks, final: q.finalMarks, decision: q.decision })) },
      note: `Approved ${total}/${next.maxTotal}`,
    });
    res.json({ result: next });
  });

  app.post('/api/results/:id/reopen', async (req, res) => {
    const uid = uidOf(req);
    const result = await loadResult(req);
    if (result.status !== 'approved') return res.json({ result });
    const t = nowIso();
    const next: Result = { ...result, status: 'in_review', totalApproved: null, approvedAt: null, updatedAt: t, questions: result.questions.map((q) => ({ ...q, finalMarks: null })) };
    await repo.set(C.results, next);
    await repo.update(C.submissions, result.submissionId, { status: 'needs_review', updatedAt: t });
    await audit(repo, { teacherId: uid, action: 'approval_revoked', submissionId: result.submissionId, examId: result.examId, studentId: result.studentId, before: { total: result.totalApproved }, note: 'Reopened for review' });
    res.json({ result: next });
  });

  // ---------- Student report (approved marks only) ----------
  app.get('/api/reports/:id', async (req, res) => {
    const uid = uidOf(req);
    const result = await loadResult(req);
    if (result.status !== 'approved') throw new HttpError(409, 'A report is available only after you approve the marks.', 'not_approved');
    const [exam, student, profile] = await Promise.all([
      owned<Exam>(repo, C.exams, result.examId, uid, 'Examination'),
      repo.get<Student>(C.students, result.studentId),
      repo.get<TeacherProfile>(C.teachers, uid),
    ]);
    const qs = result.questions.map((rq) => {
      const q = exam.questions.find((x) => x.id === rq.questionId);
      return {
        number: rq.number,
        text: q?.text ?? '',
        topics: q?.topics ?? [],
        maxMarks: rq.maxMarks,
        marks: rq.finalMarks ?? 0,
        feedback: rq.feedback,
        teacherComment: rq.teacherComment,
        correctSteps: rq.ai.correctSteps,
        incorrectSteps: rq.ai.incorrectSteps,
      };
    });
    const topic = new Map<string, { earned: number; max: number }>();
    for (const q of qs) for (const t of q.topics) {
      const e = topic.get(t) ?? { earned: 0, max: 0 };
      e.earned += q.marks; e.max += q.maxMarks; topic.set(t, e);
    }
    const topics = [...topic.entries()].map(([t, e]) => ({ topic: t, pct: Math.round((1000 * e.earned) / (e.max || 1)) / 10 }));
    res.json({
      teacher: { name: profile?.name ?? '', school: profile?.school ?? '' },
      student,
      exam: { id: exam.id, name: exam.name, subject: exam.subject, batch: exam.batch, date: exam.date },
      total: result.totalApproved,
      maxTotal: result.maxTotal,
      pct: Math.round((1000 * (result.totalApproved ?? 0)) / (result.maxTotal || 1)) / 10,
      approvedAt: result.approvedAt,
      questions: qs,
      strengths: [...new Set(qs.filter((q) => q.marks >= q.maxMarks).flatMap((q) => q.topics))],
      topics: topics.sort((a, b) => a.pct - b.pct),
      weakTopics: topics.filter((t) => t.pct < 60).map((t) => t.topic),
      suggestions: qs.filter((q) => q.marks < q.maxMarks && q.feedback.trim()).map((q) => `Q${q.number}: ${q.feedback.trim()}`),
      overallFeedback: result.overallFeedback,
      demo: result.demo,
    });
  });

  // ---------- Class analytics ----------
  app.get('/api/analytics/:examId', async (req, res) => {
    const uid = uidOf(req);
    const exam = await owned<Exam>(repo, C.exams, param(req, 'examId'), uid, 'Examination');
    const [students, subs, results, profile] = await Promise.all([
      repo.query<Student>(C.students, { teacherId: uid }),
      repo.query<Submission>(C.submissions, { teacherId: uid, examId: exam.id }),
      repo.query<Result>(C.results, { teacherId: uid, examId: exam.id }),
      repo.get<TeacherProfile>(C.teachers, uid),
    ]);
    res.json({
      exam: { id: exam.id, name: exam.name, subject: exam.subject, batch: exam.batch, date: exam.date },
      analytics: computeExamAnalytics(exam, students, subs, results, profile?.settings.supportThresholdPct ?? 40),
      includesDemo: results.some((r) => r.status === 'approved' && r.demo),
    });
  });

  // ---------- Data management ----------
  app.get('/api/export', async (req, res) => {
    const uid = uidOf(req);
    const cols = [C.teachers, C.exams, C.students, C.submissions, C.evaluations, C.results, C.audit, C.usage];
    const data: Record<string, unknown[]> = {};
    for (const c of cols) data[c] = await repo.query(c, { teacherId: uid });
    data[C.submissions] = (data[C.submissions] as Submission[]).map((s) => ({ ...s, pages: s.pages.map((p) => ({ ...p, storagePath: undefined })) }));
    res.set('Content-Disposition', `attachment; filename="scangrade-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ exportedAt: nowIso(), note: 'Answer-sheet images are not included in this export.', data });
  });

  app.get('/api/usage', async (req, res) => {
    const days = await repo.query<UsageDay>(C.usage, { teacherId: uidOf(req) });
    res.json({ days: days.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30) });
  });

  // Delete answer-sheet images older than the retention period. Marks and feedback are kept.
  app.post('/api/retention/apply', async (req, res) => {
    const uid = uidOf(req);
    const profile = await repo.get<TeacherProfile>(C.teachers, uid);
    const days = profile?.settings.retentionDays ?? 365;
    const cutoff = Date.now() - days * 86400_000;
    let images = 0;
    for (const s of await repo.query<Submission>(C.submissions, { teacherId: uid })) {
      if (Date.parse(s.createdAt) > cutoff || s.pages.length === 0 || s.status === 'evaluating') continue;
      await Promise.all(s.pages.map((p) => blobs.delete(p.storagePath).catch(() => undefined)));
      images += s.pages.length;
      await repo.update(C.submissions, s.id, { pages: [], updatedAt: nowIso() });
    }
    await audit(repo, { teacherId: uid, action: 'retention_applied', note: `Deleted ${images} image(s) older than ${days} days` });
    res.json({ imagesDeleted: images, retentionDays: days });
  });

  app.delete('/api/me/data', async (req, res) => {
    const uid = uidOf(req);
    z.object({ confirm: z.literal('DELETE') }).parse(req.body);
    for (const s of await repo.query<Submission>(C.submissions, { teacherId: uid })) await deleteSubmissionCascade(repo, blobs, s);
    for (const c of [C.exams, C.students, C.evaluations, C.results, C.audit, C.usage]) {
      for (const d of await repo.query<{ id: string }>(c, { teacherId: uid })) await repo.delete(c, d.id);
    }
    await repo.delete(C.teachers, uid);
    res.json({ deleted: true });
  });
}
