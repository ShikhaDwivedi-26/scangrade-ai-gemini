// Class analytics. Uses ONLY teacher-approved results; unapproved AI marks are
// never counted. Missing submissions are reported separately from zero marks.
import type { Exam, Result, Student, Submission } from './types.js';

export const MIN_STUDENTS_FOR_CONCLUSIONS = 5;

export interface ExamAnalytics {
  examId: string;
  assignedStudents: number;
  submitted: number;
  approved: number;
  pendingReview: number;
  notSubmitted: { id: string; name: string; rollNumber: string }[];
  lowData: boolean;
  classAverage: { marks: number; pct: number; n: number; maxTotal: number } | null;
  distribution: { band: string; count: number }[];
  highest: number | null;
  lowest: number | null;
  questions: {
    number: number;
    text: string;
    maxMarks: number;
    topics: string[];
    n: number;
    avgMarks: number;
    avgPct: number;
    fullMarks: number;
    partial: number;
    zero: number;
    commonMistakes: { text: string; count: number }[];
  }[];
  topics: { topic: string; avgPct: number; nStudents: number; questions: number[] }[];
  mostMissed: { number: number; avgPct: number; n: number }[];
  weakTopics: { topic: string; avgPct: number; nStudents: number }[];
  studentsNeedingSupport: { studentId: string; name: string; rollNumber: string; pct: number; weakTopics: string[]; submissionId: string }[];
  students: { studentId: string; name: string; rollNumber: string; marks: number; pct: number; submissionId: string }[];
  /** How closely Gemini's suggestions matched the teacher's final marks (approved results only). */
  aiAgreement: {
    questionsCompared: number;
    exactAgreementPct: number | null;
    meanAbsDifference: number | null;
    overridePct: number | null;
    noSuggestionCount: number;
    flaggedForReviewPct: number | null;
    mappingCorrections: number;
    transcriptionsEdited: number;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function normaliseMistake(s: string) {
  return s.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '');
}

export function computeExamAnalytics(
  exam: Exam,
  students: Student[],
  submissions: Submission[],
  results: Result[],
  supportThresholdPct = 40,
): ExamAnalytics {
  const studentById = new Map(students.map((s) => [s.id, s]));
  const assigned = exam.studentIds.filter((id) => studentById.has(id));
  const subByStudent = new Map(submissions.filter((s) => s.pages.length > 0).map((s) => [s.studentId, s]));
  const approved = results.filter((r) => r.status === 'approved' && r.totalApproved !== null);
  const approvedStudentIds = new Set(approved.map((r) => r.studentId));

  const notSubmitted = assigned
    .filter((id) => !subByStudent.has(id))
    .map((id) => studentById.get(id)!)
    .map((s) => ({ id: s.id, name: s.name, rollNumber: s.rollNumber }));
  const pendingReview = [...subByStudent.values()].filter((s) => !approvedStudentIds.has(s.studentId)).length;

  const maxTotal = exam.questions.reduce((s, q) => s + q.maxMarks, 0);
  const studentsRows = approved.map((r) => {
    const st = studentById.get(r.studentId);
    const pct = r.maxTotal > 0 ? (100 * (r.totalApproved ?? 0)) / r.maxTotal : 0;
    return { studentId: r.studentId, name: st?.name ?? 'Deleted student', rollNumber: st?.rollNumber ?? '', marks: r.totalApproved ?? 0, pct: r1(pct), submissionId: r.submissionId };
  });

  const n = approved.length;
  const classAverage = n
    ? { marks: r1(studentsRows.reduce((s, x) => s + x.marks, 0) / n), pct: r1(studentsRows.reduce((s, x) => s + x.pct, 0) / n), n, maxTotal }
    : null;

  const bands = ['0–39%', '40–59%', '60–79%', '80–100%'];
  const distribution = bands.map((band, i) => ({
    band,
    count: studentsRows.filter((s) => (i === 0 ? s.pct < 40 : i === 1 ? s.pct >= 40 && s.pct < 60 : i === 2 ? s.pct >= 60 && s.pct < 80 : s.pct >= 80)).length,
  }));

  const questions = exam.questions
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((q) => {
      const rows = approved
        .map((r) => r.questions.find((x) => x.questionId === q.id || x.number === q.number))
        .filter((x): x is NonNullable<typeof x> => Boolean(x) && x!.finalMarks !== null);
      const qn = rows.length;
      const sum = rows.reduce((s, x) => s + (x.finalMarks ?? 0), 0);
      const mistakes = new Map<string, number>();
      for (const row of rows) {
        if ((row.finalMarks ?? 0) >= q.maxMarks) continue;
        for (const m of row.ai.incorrectSteps) {
          const k = normaliseMistake(m);
          if (k) mistakes.set(k, (mistakes.get(k) ?? 0) + 1);
        }
      }
      return {
        number: q.number,
        text: q.text,
        maxMarks: q.maxMarks,
        topics: q.topics,
        n: qn,
        avgMarks: qn ? r1(sum / qn) : 0,
        avgPct: qn ? r1((100 * sum) / (qn * q.maxMarks)) : 0,
        fullMarks: rows.filter((x) => (x.finalMarks ?? 0) >= q.maxMarks).length,
        partial: rows.filter((x) => (x.finalMarks ?? 0) > 0 && (x.finalMarks ?? 0) < q.maxMarks).length,
        zero: rows.filter((x) => (x.finalMarks ?? 0) === 0).length,
        commonMistakes: [...mistakes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([text, count]) => ({ text, count })),
      };
    });

  // Topic performance: per student, marks earned / marks available on that topic's questions.
  const topicMap = new Map<string, { earned: number; max: number; students: Set<string>; questions: Set<number> }>();
  const studentTopic = new Map<string, Map<string, { earned: number; max: number }>>();
  for (const r of approved) {
    for (const rq of r.questions) {
      const q = exam.questions.find((x) => x.id === rq.questionId || x.number === rq.number);
      if (!q || rq.finalMarks === null) continue;
      for (const t of q.topics.length ? q.topics : ['Untagged']) {
        const e = topicMap.get(t) ?? { earned: 0, max: 0, students: new Set(), questions: new Set() };
        e.earned += rq.finalMarks; e.max += q.maxMarks; e.students.add(r.studentId); e.questions.add(q.number);
        topicMap.set(t, e);
        const st = studentTopic.get(r.studentId) ?? new Map();
        const se = st.get(t) ?? { earned: 0, max: 0 };
        se.earned += rq.finalMarks; se.max += q.maxMarks;
        st.set(t, se);
        studentTopic.set(r.studentId, st);
      }
    }
  }
  const topics = [...topicMap.entries()]
    .map(([topic, e]) => ({ topic, avgPct: e.max ? r1((100 * e.earned) / e.max) : 0, nStudents: e.students.size, questions: [...e.questions].sort((a, b) => a - b) }))
    .sort((a, b) => a.avgPct - b.avgPct);

  const mostMissed = questions.filter((q) => q.n > 0).sort((a, b) => a.avgPct - b.avgPct).slice(0, 3).map((q) => ({ number: q.number, avgPct: q.avgPct, n: q.n }));
  const weakTopics = topics.filter((t) => t.avgPct < 60 && t.topic !== 'Untagged').slice(0, 5).map(({ topic, avgPct, nStudents }) => ({ topic, avgPct, nStudents }));

  const studentsNeedingSupport = studentsRows
    .filter((s) => s.pct < supportThresholdPct)
    .map((s) => ({
      ...s,
      weakTopics: [...(studentTopic.get(s.studentId)?.entries() ?? [])]
        .filter(([t, e]) => t !== 'Untagged' && e.max > 0 && e.earned / e.max < 0.5)
        .map(([t]) => t),
    }))
    .sort((a, b) => a.pct - b.pct)
    .map(({ studentId, name, rollNumber, pct, weakTopics, submissionId }) => ({ studentId, name, rollNumber, pct, weakTopics, submissionId }));

  const allQ = approved.flatMap((r) => r.questions).filter((q) => q.finalMarks !== null);
  const compared = allQ.filter((q) => q.ai.suggestedMarks !== null);
  const exact = compared.filter((q) => Math.abs((q.ai.suggestedMarks ?? 0) - (q.finalMarks ?? 0)) < 1e-9).length;
  const aiAgreement = {
    questionsCompared: compared.length,
    exactAgreementPct: compared.length ? r1((100 * exact) / compared.length) : null,
    meanAbsDifference: compared.length ? Math.round((100 * compared.reduce((s, q) => s + Math.abs((q.ai.suggestedMarks ?? 0) - (q.finalMarks ?? 0)), 0)) / compared.length) / 100 : null,
    overridePct: compared.length ? r1((100 * (compared.length - exact)) / compared.length) : null,
    noSuggestionCount: allQ.length - compared.length,
    flaggedForReviewPct: allQ.length ? r1((100 * allQ.filter((q) => q.ai.needsTeacherReview).length) / allQ.length) : null,
    mappingCorrections: allQ.filter((q) => q.ai.mappingStatus !== 'confirmed').length,
    transcriptionsEdited: allQ.filter((q) => q.extractedAnswer !== q.ai.extractedAnswer).length,
  };

  const sortedPcts = studentsRows.map((s) => s.pct);
  return {
    examId: exam.id,
    assignedStudents: assigned.length,
    submitted: subByStudent.size,
    approved: n,
    pendingReview,
    notSubmitted,
    lowData: n < MIN_STUDENTS_FOR_CONCLUSIONS,
    classAverage,
    distribution,
    highest: sortedPcts.length ? Math.max(...sortedPcts) : null,
    lowest: sortedPcts.length ? Math.min(...sortedPcts) : null,
    questions,
    topics,
    mostMissed,
    weakTopics,
    studentsNeedingSupport,
    students: studentsRows.sort((a, b) => b.pct - a.pct),
    aiAgreement,
  };
}
