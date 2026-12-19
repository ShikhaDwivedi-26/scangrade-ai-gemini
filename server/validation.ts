// Input validation for API requests and strict validation/normalisation of
// Gemini output before anything is saved as an evaluation.
import { z } from 'zod';
import type { AiEvaluationOutput, AiQuestionResult, MappingStatus, Question, QualityWarning } from './types.js';

const text = (max: number) => z.string().trim().max(max);

export const rubricItemSchema = z.object({
  id: text(40).optional(),
  description: text(500).min(1, 'Rubric step description is required'),
  marks: z.number().min(0).max(100),
});

export const questionSchema = z
  .object({
    id: text(40).optional(),
    number: z.number().int().min(1).max(200),
    text: text(4000).min(1, 'Question text is required'),
    expectedAnswer: text(8000).default(''),
    maxMarks: z.number().positive().max(100),
    rubric: z.array(rubricItemSchema).max(30).default([]),
    alternativeMethods: z.array(text(4000)).max(10).default([]),
    topics: z.array(text(60).min(1)).max(10).default([]),
  })
  .refine((q) => q.rubric.length === 0 || Math.abs(q.rubric.reduce((s, r) => s + r.marks, 0) - q.maxMarks) < 1e-6, {
    message: 'Rubric step marks must add up to the maximum marks for the question',
    path: ['rubric'],
  });

export const examSchema = z
  .object({
    name: text(200).min(1, 'Examination name is required'),
    subject: text(60).min(1),
    batch: text(100).min(1, 'Class or batch is required'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
    instructions: text(2000).default(''),
    questions: z.array(questionSchema).max(100).default([]),
  })
  .refine((e) => new Set(e.questions.map((q) => q.number)).size === e.questions.length, {
    message: 'Question numbers must be unique',
    path: ['questions'],
  });

export const studentSchema = z.object({
  name: text(120).min(1, 'Student name is required'),
  rollNumber: text(40).min(1, 'Roll number is required'),
  batch: text(100).min(1, 'Class or batch is required'),
});

export const profileSchema = z.object({
  name: text(120).min(1),
  school: text(200).default(''),
});

export const settingsSchema = z.object({
  name: text(120).min(1).optional(),
  school: text(200).optional(),
  retentionDays: z.number().int().min(7).max(3650).optional(),
  supportThresholdPct: z.number().min(0).max(100).optional(),
});

export const reviewPatchSchema = z.object({
  extractedAnswer: text(8000).optional(),
  teacherMarks: z.number().min(0).max(100).nullable().optional(),
  feedback: text(4000).optional(),
  teacherComment: text(4000).optional(),
  decision: z.enum(['accepted', 'edited', 'rejected', 'pending']).optional(),
  confirmMapping: z.boolean().optional(),
});

export const evaluateSchema = z.object({
  questionNumbers: z.array(z.number().int()).max(100).optional(),
  teacherHint: text(2000).optional(),
  corrections: z.array(z.object({ questionNumber: z.number().int(), correctedTranscription: text(8000) })).max(100).optional(),
  force: z.boolean().optional(),
});

// ---------- Gemini output ----------

const aiAnswerSchema = z.object({
  question_number: z.coerce.number().int(),
  label_seen_on_sheet: z.string().optional().default(''),
  mapping_confidence: z.enum(['certain', 'uncertain']).catch('uncertain'),
  mapping_note: z.string().optional().default(''),
  source_pages: z.array(z.coerce.number().int()).optional().default([]),
  extracted_answer: z.string(),
  answer_language: z.enum(['english', 'hindi', 'mixed', 'none']).catch('english'),
  is_blank: z.boolean().optional().default(false),
  is_unreadable: z.boolean().optional().default(false),
  marks_determinable: z.boolean().optional().default(true),
  maximum_marks: z.coerce.number().optional(),
  suggested_marks: z.coerce.number().optional(),
  rubric_scores: z
    .array(z.object({ criterion: z.string(), awarded: z.coerce.number(), max: z.coerce.number(), note: z.string().optional().default('') }))
    .optional()
    .default([]),
  correct_steps: z.array(z.string()).optional().default([]),
  incorrect_steps: z.array(z.string()).optional().default([]),
  uses_alternative_method: z.boolean().optional().default(false),
  evaluation_explanation: z.string().optional().default(''),
  personalized_feedback: z.string().optional().default(''),
  needs_teacher_review: z.boolean().optional().default(false),
  review_reason: z.string().optional().default(''),
});

const aiOutputSchema = z.object({
  pages: z
    .array(z.object({ page_index: z.coerce.number().int(), readable: z.boolean().optional().default(true), issues: z.array(z.string()).optional().default([]), note: z.string().optional().default('') }))
    .optional()
    .default([]),
  answers: z.array(aiAnswerSchema),
  unmapped_content: z
    .array(z.object({ page_index: z.coerce.number().int(), text: z.string(), possible_question_number: z.coerce.number().int().optional().default(0) }))
    .optional()
    .default([]),
  overall_feedback: z.string().optional().default(''),
});

export class InvalidAiOutputError extends Error {}

const ISSUE_MESSAGES: Record<string, string> = {
  blurry: 'Gemini reported this page as blurry.',
  too_dark: 'Gemini reported this page as too dark.',
  uneven_lighting: 'Gemini reported shadows or uneven lighting.',
  rotated: 'Gemini reported this page as rotated.',
  cropped: 'Gemini reported this page as cropped (content cut off at the edge).',
  incomplete: 'Gemini reported this page as incomplete.',
  low_resolution: 'Gemini reported the resolution as too low.',
  unreadable: 'Gemini could not read this page.',
  other: 'Gemini reported a problem with this page.',
};

const roundHalf = (n: number) => Math.round(n * 2) / 2;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Validate raw model JSON against the answer key and turn it into a safe,
 * normalised evaluation. Throws InvalidAiOutputError if the output is unusable.
 */
export function normaliseAiOutput(raw: unknown, questions: Question[], pageCount: number): AiEvaluationOutput {
  const parsed = aiOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidAiOutputError(`Gemini output did not match the required format: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`);
  }
  const out = parsed.data;
  const byNumber = new Map(questions.map((q) => [q.number, q]));
  const mappingNotes: string[] = [];
  const unmapped: AiEvaluationOutput['unmappedContent'] = out.unmapped_content
    .filter((u) => u.text.trim())
    .map((u) => ({ pageIndex: u.page_index, text: u.text, possibleQuestionNumber: u.possible_question_number > 0 ? u.possible_question_number : null }));

  // Group answers by question number; detect unknown numbers, duplicates and order.
  const groups = new Map<number, z.infer<typeof aiAnswerSchema>[]>();
  const order: number[] = [];
  for (const a of out.answers) {
    if (!byNumber.has(a.question_number)) {
      unmapped.push({
        pageIndex: a.source_pages[0] ?? 0,
        text: a.extracted_answer,
        possibleQuestionNumber: null,
      });
      mappingNotes.push(`An answer labelled "${a.label_seen_on_sheet || a.question_number}" does not match any question in the answer key.`);
      continue;
    }
    order.push(a.question_number);
    groups.set(a.question_number, [...(groups.get(a.question_number) ?? []), a]);
  }
  const firstSeen = order.filter((n, i) => order.indexOf(n) === i);
  if (firstSeen.some((n, i) => i > 0 && n < firstSeen[i - 1])) {
    mappingNotes.push(`Answers appear out of order on the sheet (${firstSeen.map((n) => 'Q' + n).join(' → ')}). Check the question mapping.`);
  }

  const results: AiQuestionResult[] = questions.map((q) => {
    const found = groups.get(q.number) ?? [];
    const reasons: string[] = [];
    if (found.length === 0) {
      return {
        questionNumber: q.number,
        extractedAnswer: '',
        answerLanguage: 'none',
        isBlank: true,
        isUnreadable: false,
        maximumMarks: q.maxMarks,
        suggestedMarks: null,
        rubricScores: [],
        correctSteps: [],
        incorrectSteps: [],
        usesAlternativeMethod: false,
        evaluationExplanation: 'No answer for this question was found on the sheet.',
        personalizedFeedback: '',
        needsTeacherReview: true,
        reviewReasons: ['Answer not found on the sheet. Confirm the question was not attempted (or that the answer is on a missing page).'],
        mappingStatus: 'missing',
        mappingNote: '',
        sourcePages: [],
      };
    }
    let mappingStatus: MappingStatus = found.some((a) => a.mapping_confidence === 'uncertain') ? 'uncertain' : 'confirmed';
    let a = found[0];
    let extracted = a.extracted_answer;
    if (found.length > 1) {
      mappingStatus = 'duplicate';
      extracted = found.map((f, i) => `[Answer ${i + 1} labelled Q${q.number}]\n${f.extracted_answer}`).join('\n\n');
      reasons.push(`The sheet has ${found.length} answers mapped to Q${q.number}. Decide which one counts.`);
      a = found.reduce((best, f) => ((f.suggested_marks ?? 0) > (best.suggested_marks ?? 0) ? f : best), found[0]);
    }
    if (mappingStatus === 'uncertain') reasons.push(`Question mapping is uncertain${a.mapping_note ? `: ${a.mapping_note}` : '.'}`);

    let suggested: number | null = a.suggested_marks === undefined || Number.isNaN(a.suggested_marks) ? null : a.suggested_marks;
    if (a.is_unreadable || !a.marks_determinable) suggested = null; // unclear answers are never auto-zeroed
    if (suggested !== null) {
      if (suggested < 0 || suggested > q.maxMarks) reasons.push(`AI suggested ${suggested} marks, outside 0–${q.maxMarks}; value was clamped.`);
      suggested = roundHalf(clamp(suggested, 0, q.maxMarks));
    }
    if (a.is_unreadable) reasons.push('Handwriting could not be read reliably.');
    if (suggested === null && !a.is_unreadable) reasons.push('AI could not determine marks fairly for this answer.');
    if (a.review_reason.trim()) reasons.push(a.review_reason.trim());
    if (a.maximum_marks !== undefined && Math.abs(a.maximum_marks - q.maxMarks) > 1e-6) {
      reasons.push(`AI used a different maximum (${a.maximum_marks}); the answer key maximum of ${q.maxMarks} is used.`);
    }
    const needsReview = a.needs_teacher_review || a.is_unreadable || suggested === null || mappingStatus !== 'confirmed' || reasons.length > 0;

    return {
      questionNumber: q.number,
      extractedAnswer: extracted,
      answerLanguage: a.answer_language,
      isBlank: a.is_blank,
      isUnreadable: a.is_unreadable,
      maximumMarks: q.maxMarks,
      suggestedMarks: suggested,
      rubricScores: a.rubric_scores.map((r) => ({ criterion: r.criterion, awarded: clamp(r.awarded, 0, Math.max(r.max, 0)), max: r.max, note: r.note })),
      correctSteps: a.correct_steps.filter(Boolean),
      incorrectSteps: a.incorrect_steps.filter(Boolean),
      usesAlternativeMethod: a.uses_alternative_method,
      evaluationExplanation: a.evaluation_explanation,
      personalizedFeedback: a.personalized_feedback,
      needsTeacherReview: needsReview,
      reviewReasons: [...new Set(reasons)],
      mappingStatus,
      mappingNote: a.mapping_note,
      sourcePages: a.source_pages.filter((p) => p >= 1 && p <= pageCount),
    };
  });

  const pageIssues = out.pages
    .filter((p) => p.page_index >= 1 && p.page_index <= pageCount)
    .map((p) => ({
      pageIndex: p.page_index,
      issues: [...new Set(p.issues)]
        .filter((i) => i in ISSUE_MESSAGES)
        .map((i): QualityWarning => ({ code: i as QualityWarning['code'], message: p.note ? `${ISSUE_MESSAGES[i]} ${p.note}` : ISSUE_MESSAGES[i], source: 'gemini' })),
    }))
    .filter((p) => p.issues.length > 0);

  return { questions: results, pageIssues, unmappedContent: unmapped, mappingNotes, overallFeedback: out.overall_feedback };
}
