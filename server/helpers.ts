import { newId, type Repo } from './db.js';
import type { BlobStore } from './blobs.js';
import { HttpError } from './errors.js';
import type { AuditEntry, Evaluation, Exam, Result, ResultQuestion, Submission, UsageDay } from './types.js';

export const C = {
  teachers: 'teachers',
  exams: 'exams',
  students: 'students',
  submissions: 'submissions',
  evaluations: 'evaluations',
  results: 'results',
  audit: 'audit',
  usage: 'usage',
} as const;

export const nowIso = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

/** Load a record and verify it belongs to the signed-in teacher. 404 otherwise (no existence leak). */
export async function owned<T extends { teacherId: string }>(repo: Repo, collection: string, id: string, uid: string, label = 'Record'): Promise<T> {
  if (!id || typeof id !== 'string' || id.length > 128) throw new HttpError(404, `${label} not found.`);
  const doc = await repo.get<T>(collection, id);
  if (!doc || doc.teacherId !== uid) throw new HttpError(404, `${label} not found.`);
  return doc;
}

export async function audit(repo: Repo, entry: Omit<AuditEntry, 'id' | 'at' | 'questionNumber' | 'before' | 'after' | 'note' | 'submissionId' | 'examId' | 'studentId'> & Partial<AuditEntry>) {
  const doc: AuditEntry = {
    id: newId(),
    at: nowIso(),
    submissionId: null,
    examId: null,
    studentId: null,
    questionNumber: null,
    before: null,
    after: null,
    note: null,
    ...entry,
  };
  await repo.set(C.audit, doc);
  return doc;
}

export async function getUsageToday(repo: Repo, uid: string): Promise<UsageDay> {
  const id = `${uid}_${today()}`;
  return (await repo.get<UsageDay>(C.usage, id)) ?? { id, teacherId: uid, date: today(), evaluations: 0, failedEvaluations: 0, inputTokens: 0, outputTokens: 0 };
}

export async function recordUsage(repo: Repo, uid: string, delta: { ok: boolean; inputTokens: number; outputTokens: number }) {
  const id = `${uid}_${today()}`;
  await repo.transact<UsageDay>(C.usage, id, (cur) => {
    const u = cur ?? { id, teacherId: uid, date: today(), evaluations: 0, failedEvaluations: 0, inputTokens: 0, outputTokens: 0 };
    return {
      ...u,
      evaluations: u.evaluations + (delta.ok ? 1 : 0),
      failedEvaluations: u.failedEvaluations + (delta.ok ? 0 : 1),
      inputTokens: u.inputTokens + delta.inputTokens,
      outputTokens: u.outputTokens + delta.outputTokens,
    };
  });
}

/** Merge a successful evaluation into the teacher-review result without touching the stored AI record. */
export function applyEvaluation(prev: Result | null, exam: Exam, submission: Submission, ev: Evaluation): Result {
  const out = ev.output!;
  const scope = new Set(out.questions.map((q) => q.questionNumber));
  const prevByNumber = new Map((prev?.questions ?? []).map((q) => [q.number, q]));
  const questions: ResultQuestion[] = exam.questions
    .slice()
    .sort((a, b) => a.number - b.number)
    .flatMap((q) => {
      const ai = out.questions.find((x) => x.questionNumber === q.number);
      const old = prevByNumber.get(q.number);
      if (!ai || !scope.has(q.number)) return old ? [{ ...old, maxMarks: q.maxMarks, questionId: q.id }] : [];
      return [
        {
          questionId: q.id,
          number: q.number,
          maxMarks: q.maxMarks,
          ai,
          evaluationId: ev.id,
          extractedAnswer: ai.extractedAnswer,
          teacherMarks: null,
          feedback: ai.personalizedFeedback,
          teacherComment: old?.teacherComment ?? '',
          decision: 'pending',
          mappingStatus: ai.mappingStatus,
          finalMarks: null,
        },
      ];
    });
  const t = nowIso();
  const partial = prev && ev.scopeQuestionNumbers;
  return {
    id: submission.id,
    teacherId: submission.teacherId,
    submissionId: submission.id,
    examId: exam.id,
    studentId: submission.studentId,
    questions,
    unmappedContent: partial ? prev.unmappedContent : out.unmappedContent,
    mappingNotes: partial ? prev.mappingNotes : out.mappingNotes,
    overallFeedback: partial ? prev.overallFeedback : out.overallFeedback,
    status: 'in_review',
    maxTotal: exam.questions.reduce((s, q) => s + q.maxMarks, 0),
    totalApproved: null,
    approvedAt: null,
    demo: ev.demo || Boolean(prev?.demo && partial),
    createdAt: prev?.createdAt ?? t,
    updatedAt: t,
  };
}

export async function deleteSubmissionCascade(repo: Repo, blobs: BlobStore, sub: Submission) {
  await Promise.all(sub.pages.map((p) => blobs.delete(p.storagePath).catch(() => undefined)));
  for (const e of await repo.query<Evaluation>(C.evaluations, { submissionId: sub.id })) await repo.delete(C.evaluations, e.id);
  for (const a of await repo.query<AuditEntry>(C.audit, { submissionId: sub.id })) await repo.delete(C.audit, a.id);
  await repo.delete(C.results, sub.id);
  await repo.delete(C.submissions, sub.id);
}
