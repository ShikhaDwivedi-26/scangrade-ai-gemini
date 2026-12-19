import { describe, expect, it } from 'vitest';
import { InvalidAiOutputError, examSchema, normaliseAiOutput } from '../server/validation.js';
import type { Question } from '../server/types.js';

const q = (number: number, maxMarks = 5): Question => ({
  id: `q${number}`,
  number,
  text: `Question ${number}`,
  expectedAnswer: 'x = 3',
  maxMarks,
  rubric: [],
  alternativeMethods: [],
  topics: ['Linear equations'],
});

const ans = (over: Record<string, unknown>) => ({
  question_number: 1,
  label_seen_on_sheet: 'Q1',
  mapping_confidence: 'certain',
  mapping_note: '',
  source_pages: [1],
  extracted_answer: '2x = 6, x = 3',
  answer_language: 'english',
  is_blank: false,
  is_unreadable: false,
  marks_determinable: true,
  maximum_marks: 5,
  suggested_marks: 5,
  rubric_scores: [],
  correct_steps: ['all'],
  incorrect_steps: [],
  uses_alternative_method: false,
  evaluation_explanation: 'ok',
  personalized_feedback: 'Well done',
  needs_teacher_review: false,
  review_reason: '',
  ...over,
});

const out = (answers: unknown[], extra: Record<string, unknown> = {}) => ({ pages: [], answers, unmapped_content: [], overall_feedback: 'x', ...extra });

describe('normaliseAiOutput', () => {
  it('rejects output that is not in the required format', () => {
    expect(() => normaliseAiOutput({ foo: 1 }, [q(1)], 1)).toThrow(InvalidAiOutputError);
    expect(() => normaliseAiOutput('not json', [q(1)], 1)).toThrow(InvalidAiOutputError);
    expect(() => normaliseAiOutput(out([{ question_number: 1 }]), [q(1)], 1)).toThrow(InvalidAiOutputError);
  });

  it('clamps marks to 0..max and flags it', () => {
    const r = normaliseAiOutput(out([ans({ suggested_marks: 9 })]), [q(1)], 1);
    expect(r.questions[0].suggestedMarks).toBe(5);
    expect(r.questions[0].needsTeacherReview).toBe(true);
    const neg = normaliseAiOutput(out([ans({ suggested_marks: -2 })]), [q(1)], 1);
    expect(neg.questions[0].suggestedMarks).toBe(0);
  });

  it('never auto-zeros unreadable answers', () => {
    const r = normaliseAiOutput(out([ans({ is_unreadable: true, suggested_marks: 0 })]), [q(1)], 1);
    expect(r.questions[0].suggestedMarks).toBeNull();
    expect(r.questions[0].needsTeacherReview).toBe(true);
  });

  it('flags missing, duplicate, unknown and out-of-order answers', () => {
    const r = normaliseAiOutput(
      out([ans({ question_number: 3 }), ans({ question_number: 1 }), ans({ question_number: 1, extracted_answer: 'other' }), ans({ question_number: 9 })]),
      [q(1), q(2), q(3)],
      2,
    );
    const by = (n: number) => r.questions.find((x) => x.questionNumber === n)!;
    expect(by(1).mappingStatus).toBe('duplicate');
    expect(by(2).mappingStatus).toBe('missing');
    expect(by(2).suggestedMarks).toBeNull();
    expect(by(3).mappingStatus).toBe('confirmed');
    expect(r.unmappedContent.length).toBe(1);
    expect(r.mappingNotes.join(' ')).toMatch(/out of order/);
  });

  it('keeps blank answers at zero without forcing review', () => {
    const r = normaliseAiOutput(out([ans({ is_blank: true, suggested_marks: 0, extracted_answer: '' })]), [q(1)], 1);
    expect(r.questions[0].suggestedMarks).toBe(0);
    expect(r.questions[0].needsTeacherReview).toBe(false);
  });

  it('marks uncertain mappings for review and rounds to half marks', () => {
    const r = normaliseAiOutput(out([ans({ mapping_confidence: 'uncertain', suggested_marks: 3.3 })]), [q(1)], 1);
    expect(r.questions[0].mappingStatus).toBe('uncertain');
    expect(r.questions[0].suggestedMarks).toBe(3.5);
    expect(r.questions[0].needsTeacherReview).toBe(true);
  });

  it('keeps Gemini page issues for valid pages only', () => {
    const r = normaliseAiOutput(out([ans({})], { pages: [{ page_index: 1, readable: true, issues: ['blurry', 'bogus'], note: '' }, { page_index: 5, readable: false, issues: ['cropped'], note: '' }] }), [q(1)], 1);
    expect(r.pageIssues).toHaveLength(1);
    expect(r.pageIssues[0].issues.map((i) => i.code)).toEqual(['blurry']);
  });
});

describe('examSchema', () => {
  it('requires rubric marks to add up to the maximum', () => {
    const base = { name: 'T', subject: 'Mathematics', batch: '10-A', date: '2026-12-18' };
    expect(examSchema.safeParse({ ...base, questions: [{ number: 1, text: 'a', maxMarks: 5, rubric: [{ description: 'x', marks: 2 }] }] }).success).toBe(false);
    expect(examSchema.safeParse({ ...base, questions: [{ number: 1, text: 'a', maxMarks: 5, rubric: [{ description: 'x', marks: 2 }, { description: 'y', marks: 3 }] }] }).success).toBe(true);
  });
  it('rejects duplicate question numbers', () => {
    const base = { name: 'T', subject: 'Mathematics', batch: '10-A', date: '2026-12-18' };
    expect(examSchema.safeParse({ ...base, questions: [{ number: 1, text: 'a', maxMarks: 5 }, { number: 1, text: 'b', maxMarks: 5 }] }).success).toBe(false);
  });
});
