import type { Express, Request } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { HttpError } from '../errors.js';
import { newId } from '../db.js';
import { computeExamAnalytics } from '../analytics.js';
import { C, audit, deleteSubmissionCascade, getUsageToday, nowIso, owned } from '../helpers.js';
import { examSchema, profileSchema, settingsSchema, studentSchema } from '../validation.js';
import type { AuditEntry, Exam, Question, Result, Student, Submission, TeacherProfile } from '../types.js';

const uidOf = (req: Request) => req.user!.uid;
const param = (req: Request, name: string) => String(req.params[name] ?? '');

export async function getProfile(deps: AppDeps, req: Request): Promise<TeacherProfile | null> {
  return deps.repo.get<TeacherProfile>(C.teachers, uidOf(req));
}

function normaliseQuestions(input: z.infer<typeof examSchema>['questions']): Question[] {
  return input
    .map((q) => ({
      id: q.id || newId(),
      number: q.number,
      text: q.text,
      expectedAnswer: q.expectedAnswer,
      maxMarks: q.maxMarks,
      rubric: q.rubric.map((r) => ({ id: r.id || newId(), description: r.description, marks: r.marks })),
      alternativeMethods: q.alternativeMethods.filter((m) => m.trim()),
      topics: [...new Set(q.topics.map((t) => t.trim()).filter(Boolean))],
    }))
    .sort((a, b) => a.number - b.number);
}

export function registerCoreRoutes(app: Express, deps: AppDeps) {
  const { repo, blobs } = deps;

  // ---------- Teacher profile ----------
  app.get('/api/me', async (req, res) => {
    const profile = await getProfile(deps, req);
    const usage = await getUsageToday(repo, uidOf(req));
    res.json({
      profile,
      user: req.user,
      usage,
      limits: { dailyEvaluations: deps.limits.dailyEvaluationsPerTeacher, maxUploadMb: Math.round(deps.limits.maxUploadBytes / 1048576), maxPages: deps.limits.maxPagesPerSubmission },
      geminiConfigured: Boolean(deps.evaluator),
      evaluatorModel: deps.evaluator?.model ?? null,
      demoEvaluator: Boolean(deps.evaluator?.demo),
    });
  });

  app.post('/api/me', async (req, res) => {
    const body = profileSchema.parse(req.body);
    const existing = await getProfile(deps, req);
    const t = nowIso();
    const profile: TeacherProfile = existing
      ? { ...existing, name: body.name, school: body.school, updatedAt: t }
      : {
          id: uidOf(req),
          teacherId: uidOf(req),
          name: body.name,
          email: req.user!.email,
          school: body.school,
          settings: { retentionDays: 365, supportThresholdPct: 40 },
          createdAt: t,
          updatedAt: t,
        };
    await repo.set(C.teachers, profile);
    res.status(existing ? 200 : 201).json({ profile });
  });

  app.put('/api/me/settings', async (req, res) => {
    const body = settingsSchema.parse(req.body);
    const profile = await getProfile(deps, req);
    if (!profile) throw new HttpError(400, 'Complete your teacher profile first.');
    const next: TeacherProfile = {
      ...profile,
      name: body.name ?? profile.name,
      school: body.school ?? profile.school,
      settings: {
        retentionDays: body.retentionDays ?? profile.settings.retentionDays,
        supportThresholdPct: body.supportThresholdPct ?? profile.settings.supportThresholdPct,
      },
      updatedAt: nowIso(),
    };
    await repo.set(C.teachers, next);
    res.json({ profile: next });
  });

  // ---------- Dashboard (all figures computed from stored records) ----------
  app.get('/api/dashboard', async (req, res) => {
    const uid = uidOf(req);
    const [exams, students, submissions, results, auditEntries] = await Promise.all([
      repo.query<Exam>(C.exams, { teacherId: uid }),
      repo.query<Student>(C.students, { teacherId: uid }),
      repo.query<Submission>(C.submissions, { teacherId: uid }),
      repo.query<Result>(C.results, { teacherId: uid }),
      repo.query<AuditEntry>(C.audit, { teacherId: uid }),
    ]);
    const approved = results.filter((r) => r.status === 'approved' && r.totalApproved !== null);
    const profile = await getProfile(deps, req);
    const threshold = profile?.settings.supportThresholdPct ?? 40;

    const frequentlyIncorrect: { examId: string; examName: string; number: number; text: string; avgPct: number; n: number }[] = [];
    const topicAgg = new Map<string, { earned: number; max: number; students: Set<string> }>();
    for (const exam of exams) {
      const a = computeExamAnalytics(
        exam,
        students,
        submissions.filter((s) => s.examId === exam.id),
        approved.filter((r) => r.examId === exam.id),
        threshold,
      );
      for (const q of a.questions.filter((q) => q.n > 0 && q.avgPct < 60)) {
        frequentlyIncorrect.push({ examId: exam.id, examName: exam.name, number: q.number, text: q.text, avgPct: q.avgPct, n: q.n });
      }
      for (const r of approved.filter((x) => x.examId === exam.id)) {
        for (const rq of r.questions) {
          const q = exam.questions.find((x) => x.id === rq.questionId);
          if (!q || rq.finalMarks === null) continue;
          for (const t of q.topics) {
            const e = topicAgg.get(t) ?? { earned: 0, max: 0, students: new Set() };
            e.earned += rq.finalMarks; e.max += q.maxMarks; e.students.add(r.studentId);
            topicAgg.set(t, e);
          }
        }
      }
    }
    const examName = new Map(exams.map((e) => [e.id, e.name]));
    const studentName = new Map(students.map((s) => [s.id, s.name]));
    res.json({
      totals: {
        exams: exams.length,
        students: students.length,
        studentsEvaluated: new Set(approved.map((r) => r.studentId)).size,
        answerSheets: submissions.filter((s) => s.pages.length > 0).length,
        pagesUploaded: submissions.reduce((s, x) => s + x.pages.length, 0),
        averageApprovedPct: approved.length ? Math.round((10 * approved.reduce((s, r) => s + (100 * (r.totalApproved ?? 0)) / (r.maxTotal || 1), 0)) / approved.length) / 10 : null,
        approvedCount: approved.length,
        pendingReviews: submissions.filter((s) => s.status === 'needs_review').length,
        awaitingEvaluation: submissions.filter((s) => (s.status === 'draft' || s.status === 'failed') && s.pages.length > 0).length,
        completed: approved.length,
      },
      frequentlyIncorrect: frequentlyIncorrect.sort((a, b) => a.avgPct - b.avgPct).slice(0, 5),
      weakTopics: [...topicAgg.entries()]
        .map(([topic, e]) => ({ topic, avgPct: Math.round((1000 * e.earned) / (e.max || 1)) / 10, nStudents: e.students.size }))
        .filter((t) => t.avgPct < 60)
        .sort((a, b) => a.avgPct - b.avgPct)
        .slice(0, 5),
      recentExams: exams
        .slice()
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((e) => ({
          id: e.id,
          name: e.name,
          date: e.date,
          batch: e.batch,
          students: e.studentIds.length,
          submitted: submissions.filter((s) => s.examId === e.id && s.pages.length > 0).length,
          approved: approved.filter((r) => r.examId === e.id).length,
        })),
      recentActivity: auditEntries
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 10)
        .map((a) => ({ ...a, examName: a.examId ? examName.get(a.examId) ?? null : null, studentName: a.studentId ? studentName.get(a.studentId) ?? null : null, before: undefined, after: undefined })),
    });
  });

  // ---------- Examinations ----------
  app.get('/api/exams', async (req, res) => {
    const uid = uidOf(req);
    const [exams, submissions] = await Promise.all([repo.query<Exam>(C.exams, { teacherId: uid }), repo.query<Submission>(C.submissions, { teacherId: uid })]);
    res.json({
      exams: exams
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
        .map((e) => {
          const subs = submissions.filter((s) => s.examId === e.id);
          return {
            ...e,
            stats: {
              questions: e.questions.length,
              maxTotal: e.questions.reduce((s, q) => s + q.maxMarks, 0),
              students: e.studentIds.length,
              submitted: subs.filter((s) => s.pages.length > 0).length,
              needsReview: subs.filter((s) => s.status === 'needs_review').length,
              approved: subs.filter((s) => s.status === 'approved').length,
            },
          };
        }),
    });
  });

  app.post('/api/exams', async (req, res) => {
    const body = examSchema.parse(req.body);
    const uid = uidOf(req);
    const t = nowIso();
    // By default, associate every student in the same batch.
    const batchStudents = (await repo.query<Student>(C.students, { teacherId: uid, batch: body.batch })).map((s) => s.id);
    const exam: Exam = {
      id: newId(),
      teacherId: uid,
      name: body.name,
      subject: body.subject,
      batch: body.batch,
      date: body.date,
      instructions: body.instructions,
      questions: normaliseQuestions(body.questions),
      studentIds: batchStudents,
      version: 1,
      createdAt: t,
      updatedAt: t,
    };
    await repo.set(C.exams, exam);
    await audit(repo, { teacherId: uid, action: 'exam_created', examId: exam.id, note: `${exam.questions.length} questions` });
    res.status(201).json({ exam });
  });

  app.get('/api/exams/:id', async (req, res) => {
    const exam = await owned<Exam>(repo, C.exams, param(req, 'id'), uidOf(req), 'Examination');
    res.json({ exam });
  });

  app.put('/api/exams/:id', async (req, res) => {
    const uid = uidOf(req);
    const exam = await owned<Exam>(repo, C.exams, param(req, 'id'), uid, 'Examination');
    const body = examSchema.parse(req.body);
    const questions = normaliseQuestions(body.questions);
    const keyChanged = JSON.stringify(questions) !== JSON.stringify(exam.questions) || body.instructions !== exam.instructions;
    const next: Exam = {
      ...exam,
      name: body.name,
      subject: body.subject,
      batch: body.batch,
      date: body.date,
      instructions: body.instructions,
      questions,
      version: keyChanged ? exam.version + 1 : exam.version,
      updatedAt: nowIso(),
    };
    await repo.set(C.exams, next);
    if (keyChanged) await audit(repo, { teacherId: uid, action: 'answer_key_updated', examId: exam.id, note: `Version ${next.version}, ${questions.length} questions` });
    res.json({ exam: next, keyChanged });
  });

  app.put('/api/exams/:id/students', async (req, res) => {
    const uid = uidOf(req);
    const exam = await owned<Exam>(repo, C.exams, param(req, 'id'), uid, 'Examination');
    const { studentIds } = z.object({ studentIds: z.array(z.string().max(64)).max(500) }).parse(req.body);
    const mine = new Set((await repo.query<Student>(C.students, { teacherId: uid })).map((s) => s.id));
    const valid = [...new Set(studentIds)].filter((id) => mine.has(id));
    await repo.update(C.exams, exam.id, { studentIds: valid, updatedAt: nowIso() });
    res.json({ studentIds: valid });
  });

  app.delete('/api/exams/:id', async (req, res) => {
    const uid = uidOf(req);
    const exam = await owned<Exam>(repo, C.exams, param(req, 'id'), uid, 'Examination');
    const subs = await repo.query<Submission>(C.submissions, { teacherId: uid, examId: exam.id });
    for (const s of subs) await deleteSubmissionCascade(repo, blobs, s);
    for (const a of await repo.query<AuditEntry>(C.audit, { teacherId: uid, examId: exam.id })) await repo.delete(C.audit, a.id);
    await repo.delete(C.exams, exam.id);
    await audit(repo, { teacherId: uid, action: 'exam_deleted', note: `Deleted "${exam.name}" and ${subs.length} submission(s)` });
    res.json({ deleted: true, submissionsDeleted: subs.length });
  });

  // ---------- Students ----------
  app.get('/api/students', async (req, res) => {
    const students = await repo.query<Student>(C.students, { teacherId: uidOf(req) });
    res.json({ students: students.sort((a, b) => a.batch.localeCompare(b.batch) || a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })) });
  });

  const createStudent = async (uid: string, body: z.infer<typeof studentSchema>, existing: Student[]) => {
    if (existing.some((s) => s.batch.toLowerCase() === body.batch.toLowerCase() && s.rollNumber.toLowerCase() === body.rollNumber.toLowerCase())) {
      throw new HttpError(409, `Roll number ${body.rollNumber} already exists in ${body.batch}.`, 'duplicate_roll');
    }
    const t = nowIso();
    const s: Student = { id: newId(), teacherId: uid, ...body, createdAt: t, updatedAt: t };
    await repo.set(C.students, s);
    existing.push(s);
    // Add the student to this teacher's exams for the same batch.
    for (const e of await repo.query<Exam>(C.exams, { teacherId: uid, batch: body.batch })) {
      if (!e.studentIds.includes(s.id)) await repo.update(C.exams, e.id, { studentIds: [...e.studentIds, s.id] });
    }
    return s;
  };

  app.post('/api/students', async (req, res) => {
    const uid = uidOf(req);
    const body = studentSchema.parse(req.body);
    const existing = await repo.query<Student>(C.students, { teacherId: uid });
    const student = await createStudent(uid, body, existing);
    res.status(201).json({ student });
  });

  app.post('/api/students/bulk', async (req, res) => {
    const uid = uidOf(req);
    const { students } = z.object({ students: z.array(studentSchema).min(1).max(200) }).parse(req.body);
    const existing = await repo.query<Student>(C.students, { teacherId: uid });
    const created: Student[] = [];
    const skipped: { rollNumber: string; reason: string }[] = [];
    for (const s of students) {
      try {
        created.push(await createStudent(uid, s, existing));
      } catch (e) {
        skipped.push({ rollNumber: s.rollNumber, reason: (e as Error).message });
      }
    }
    res.status(201).json({ created, skipped });
  });

  app.get('/api/students/:id', async (req, res) => {
    const uid = uidOf(req);
    const student = await owned<Student>(repo, C.students, param(req, 'id'), uid, 'Student');
    const [subs, results, exams] = await Promise.all([
      repo.query<Submission>(C.submissions, { teacherId: uid, studentId: student.id }),
      repo.query<Result>(C.results, { teacherId: uid, studentId: student.id }),
      repo.query<Exam>(C.exams, { teacherId: uid }),
    ]);
    const history = exams
      .filter((e) => e.studentIds.includes(student.id) || subs.some((s) => s.examId === e.id))
      .map((e) => {
        const sub = subs.find((s) => s.examId === e.id);
        const r = results.find((x) => x.examId === e.id);
        return {
          examId: e.id,
          examName: e.name,
          subject: e.subject,
          date: e.date,
          submissionId: sub?.id ?? null,
          status: sub ? sub.status : 'not_submitted',
          pages: sub?.pages.length ?? 0,
          approvedMarks: r?.status === 'approved' ? r.totalApproved : null,
          maxTotal: e.questions.reduce((s, q) => s + q.maxMarks, 0),
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    res.json({ student, history });
  });

  app.put('/api/students/:id', async (req, res) => {
    const uid = uidOf(req);
    const student = await owned<Student>(repo, C.students, param(req, 'id'), uid, 'Student');
    const body = studentSchema.parse(req.body);
    const others = (await repo.query<Student>(C.students, { teacherId: uid })).filter((s) => s.id !== student.id);
    if (others.some((s) => s.batch.toLowerCase() === body.batch.toLowerCase() && s.rollNumber.toLowerCase() === body.rollNumber.toLowerCase())) {
      throw new HttpError(409, `Roll number ${body.rollNumber} already exists in ${body.batch}.`, 'duplicate_roll');
    }
    const next = { ...student, ...body, updatedAt: nowIso() };
    await repo.set(C.students, next);
    res.json({ student: next });
  });

  app.delete('/api/students/:id', async (req, res) => {
    const uid = uidOf(req);
    const student = await owned<Student>(repo, C.students, param(req, 'id'), uid, 'Student');
    const subs = await repo.query<Submission>(C.submissions, { teacherId: uid, studentId: student.id });
    for (const s of subs) await deleteSubmissionCascade(repo, blobs, s);
    for (const e of await repo.query<Exam>(C.exams, { teacherId: uid })) {
      if (e.studentIds.includes(student.id)) await repo.update(C.exams, e.id, { studentIds: e.studentIds.filter((x) => x !== student.id) });
    }
    for (const a of await repo.query<AuditEntry>(C.audit, { teacherId: uid, studentId: student.id })) await repo.delete(C.audit, a.id);
    await repo.delete(C.students, student.id);
    await audit(repo, { teacherId: uid, action: 'student_deleted', note: `Deleted a student and ${subs.length} answer sheet(s)` });
    res.json({ deleted: true, submissionsDeleted: subs.length });
  });
}
