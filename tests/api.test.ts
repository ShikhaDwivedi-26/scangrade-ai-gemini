import { beforeAll, describe, expect, it } from 'vitest';
import { as, makeApp, sheet } from './helpers.js';
import { DemoEvaluator, EvaluatorError, type Evaluator, type EvaluatorInput } from '../server/gemini.js';

/** Test double that behaves like Gemini returning structured JSON. */
class ScriptedEvaluator implements Evaluator {
  readonly model = 'scripted-test';
  readonly demo = false;
  calls = 0;
  mode: 'ok' | 'invalid' | 'error' = 'ok';
  async evaluate(input: EvaluatorInput) {
    this.calls++;
    if (this.mode === 'error') throw new EvaluatorError('Gemini rate limit or quota reached.', false, 3);
    if (this.mode === 'invalid') return { raw: { nonsense: true }, usage: { inputTokens: 10, outputTokens: 1 }, model: this.model, attempts: 1, demo: false };
    return {
      raw: {
        pages: input.pages.map((_, i) => ({ page_index: i + 1, readable: true, issues: i === 1 ? ['cropped'] : [], note: '' })),
        answers: input.questions.map((q) => ({
          question_number: q.number,
          label_seen_on_sheet: `Q${q.number}`,
          mapping_confidence: q.number === 2 ? 'uncertain' : 'certain',
          mapping_note: q.number === 2 ? 'label not visible' : '',
          source_pages: [1],
          extracted_answer: `answer ${q.number}`,
          answer_language: q.number === 2 ? 'hindi' : 'english',
          is_blank: false,
          is_unreadable: false,
          marks_determinable: true,
          maximum_marks: q.maxMarks,
          suggested_marks: q.number === 1 ? 4 : 99, // Q2 out of range on purpose
          rubric_scores: [],
          correct_steps: ['setup correct'],
          incorrect_steps: q.number === 1 ? ['sign error in last step'] : [],
          uses_alternative_method: false,
          evaluation_explanation: 'explained',
          personalized_feedback: `feedback ${q.number}`,
          needs_teacher_review: false,
          review_reason: '',
        })),
        unmapped_content: [],
        overall_feedback: 'Good work overall.',
      },
      usage: { inputTokens: 1000, outputTokens: 200 },
      model: this.model,
      attempts: 1,
      demo: false,
    };
  }
}

const examBody = {
  name: 'Unit Test 1 — Linear Equations',
  subject: 'Mathematics',
  batch: '8-A',
  date: '2026-12-18',
  instructions: '',
  questions: [
    {
      number: 1,
      text: 'Solve 2x + 4 = 10',
      expectedAnswer: 'x = 3',
      maxMarks: 5,
      rubric: [
        { description: 'Correct equation setup', marks: 1 },
        { description: 'Correct subtraction', marks: 1 },
        { description: 'Correct intermediate equation', marks: 1 },
        { description: 'Correct division', marks: 1 },
        { description: 'Correct final answer', marks: 1 },
      ],
      alternativeMethods: ['Divide both sides by 2 first: x + 2 = 5'],
      topics: ['Linear equations'],
    },
    { number: 2, text: 'Find the area of a circle of radius 7 cm', expectedAnswer: '154 cm²', maxMarks: 3, rubric: [], alternativeMethods: [], topics: ['Mensuration'] },
  ],
};

describe('ScanGrade API workflow', () => {
  const scripted = new ScriptedEvaluator();
  const { app } = makeApp(scripted);
  const t = as(app, 'teacher@school.in');
  const other = as(app, 'intruder@school.in');
  let examId = '';
  const studentIds: string[] = [];
  let subId = '';
  let page1 = '';

  beforeAll(async () => {
    expect((await t.post('/api/me', { name: 'Mrs Sharma', school: 'DPS' })).status).toBe(201);
  });

  it('requires sign-in', async () => {
    const { default: request } = await import('supertest');
    expect((await request(app).get('/api/exams')).status).toBe(401);
    expect((await request(app).get('/api/exams').set('Authorization', 'Bearer forged')).status).toBe(401);
  });

  it('creates students and an exam that auto-associates the batch', async () => {
    const bulk = await t.post('/api/students/bulk', {
      students: [
        { name: 'Aarav', rollNumber: '1', batch: '8-A' },
        { name: 'Diya', rollNumber: '2', batch: '8-A' },
        { name: 'Kabir', rollNumber: '3', batch: '8-A' },
        { name: 'Aarav dup', rollNumber: '1', batch: '8-A' },
      ],
    });
    expect(bulk.status).toBe(201);
    expect(bulk.body.created).toHaveLength(3);
    expect(bulk.body.skipped).toHaveLength(1);
    studentIds.push(...bulk.body.created.map((s: { id: string }) => s.id));

    const bad = await t.post('/api/exams', { ...examBody, questions: [{ ...examBody.questions[0], maxMarks: 6 }] });
    expect(bad.status).toBe(400);
    const ex = await t.post('/api/exams', examBody);
    expect(ex.status).toBe(201);
    examId = ex.body.exam.id;
    expect(ex.body.exam.studentIds).toHaveLength(3);
  });

  it('uploads pages with quality warnings and duplicate detection', async () => {
    const s = await t.post('/api/submissions', { examId, studentId: studentIds[0] });
    expect(s.status).toBe(201);
    subId = s.body.submission.id;
    const again = await t.post('/api/submissions', { examId, studentId: studentIds[0] });
    expect(again.body.existing).toBe(true);

    const clear = await sheet();
    const up1 = await t.upload(`/api/submissions/${subId}/pages`, clear);
    expect(up1.status).toBe(201);
    page1 = up1.body.page.id;
    expect(up1.body.warnings.map((w: { code: string }) => w.code)).not.toContain('too_dark');

    const dark = await t.upload(`/api/submissions/${subId}/pages`, await sheet({ dark: true, seed: 2 }));
    expect(dark.status).toBe(201);
    expect(dark.body.warnings.map((w: { code: string }) => w.code)).toContain('too_dark');

    const blurry = await sheet({ blur: true, seed: 3, width: 600, height: 700 });
    const b = await t.upload(`/api/submissions/${subId}/pages`, blurry);
    const codes = b.body.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('blurry');
    expect(codes).toContain('low_resolution');
    // Remove the blurry page again.
    expect((await t.del(`/api/submissions/${subId}/pages/${b.body.page.id}`)).status).toBe(200);

    const dupSame = await t.upload(`/api/submissions/${subId}/pages`, clear);
    expect(dupSame.status).toBe(409);
    expect(dupSame.body.code).toBe('duplicate_in_submission');

    const s2 = await t.post('/api/submissions', { examId, studentId: studentIds[1] });
    const dupOther = await t.upload(`/api/submissions/${s2.body.submission.id}/pages`, clear);
    expect(dupOther.body.code).toBe('duplicate_elsewhere');

    const notImage = await t.upload(`/api/submissions/${subId}/pages`, Buffer.from('hello'), 'x.jpg');
    expect(notImage.status).toBe(415);
  });

  it('keeps other teachers out of every record and image', async () => {
    expect((await other.get(`/api/exams/${examId}`)).status).toBe(404);
    expect((await other.get(`/api/submissions/${subId}`)).status).toBe(404);
    expect((await other.get(`/api/submissions/${subId}/pages/${page1}/image`)).status).toBe(404);
    expect((await other.post(`/api/submissions/${subId}/evaluate`)).status).toBe(404);
    expect((await other.get(`/api/analytics/${examId}`)).status).toBe(404);
    expect((await other.get('/api/students')).body.students).toHaveLength(0);
    expect((await other.post('/api/submissions', { examId, studentId: studentIds[0] })).status).toBe(404);
    const img = await t.get(`/api/submissions/${subId}/pages/${page1}/image`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
  });

  it('evaluates with validated output, then reuses instead of paying twice', async () => {
    const r = await t.post(`/api/submissions/${subId}/evaluate`);
    expect(r.status).toBe(200);
    const qs = r.body.result.questions;
    expect(qs[0].ai.suggestedMarks).toBe(4);
    expect(qs[1].ai.suggestedMarks).toBe(3); // clamped from 99
    expect(qs[1].ai.needsTeacherReview).toBe(true);
    expect(qs[1].mappingStatus).toBe('uncertain');
    expect(scripted.calls).toBe(1);

    const again = await t.post(`/api/submissions/${subId}/evaluate`);
    expect(again.body.reused).toBe(true);
    expect(scripted.calls).toBe(1);

    const review = await t.get(`/api/review/${subId}`);
    expect(review.body.submission.pages[1].quality.warnings.some((w: { source: string; code: string }) => w.source === 'gemini' && w.code === 'cropped')).toBe(true);
    expect(review.body.approvalProblems.length).toBeGreaterThan(0);
  });

  it('keeps the previous evaluation when Gemini fails or returns invalid JSON', async () => {
    scripted.mode = 'invalid';
    const bad = await t.post(`/api/submissions/${subId}/evaluate`, { force: true });
    expect(bad.status).toBe(502);
    scripted.mode = 'error';
    const err = await t.post(`/api/submissions/${subId}/evaluate`, { force: true });
    expect(err.status).toBe(502);
    expect(err.body.error).toMatch(/rate limit/);
    scripted.mode = 'ok';
    const review = await t.get(`/api/review/${subId}`);
    expect(review.body.result.questions[0].ai.suggestedMarks).toBe(4);
    expect(review.body.submission.status).toBe('needs_review');
    expect(review.body.evaluations.filter((e: { status: string }) => e.status === 'failed')).toHaveLength(2);
  });

  it('blocks approval until flagged questions are reviewed, records audit, keeps AI originals', async () => {
    const blocked = await t.post(`/api/results/${subId}/approve`);
    expect(blocked.status).toBe(400);
    expect(blocked.body.details.join(' ')).toMatch(/Q2/);

    expect((await t.patch(`/api/results/${subId}/questions/2`, { teacherMarks: 9 })).status).toBe(400);
    const edit = await t.patch(`/api/results/${subId}/questions/2`, { teacherMarks: 1, extractedAnswer: 'πr² = 22/7 × 49 = 154', feedback: 'Write the unit.', teacherComment: 'checked', confirmMapping: true });
    expect(edit.status).toBe(200);
    expect(edit.body.question.decision).toBe('edited');
    expect(edit.body.approvalProblems).toEqual([]);

    const ok = await t.post(`/api/results/${subId}/approve`);
    expect(ok.status).toBe(200);
    expect(ok.body.result.totalApproved).toBe(5);
    expect(ok.body.result.questions[1].ai.suggestedMarks).toBe(3);
    expect(ok.body.result.questions[1].ai.extractedAnswer).toBe('answer 2');

    const locked = await t.patch(`/api/results/${subId}/questions/1`, { teacherMarks: 1 });
    expect(locked.status).toBe(409);

    const review = await t.get(`/api/review/${subId}`);
    const actions = review.body.audit.map((a: { action: string }) => a.action);
    expect(actions).toContain('result_approved');
    expect(actions).toContain('question_edited');
    expect(actions).toContain('ai_evaluated');
  });

  it('builds the report and class analytics from approved marks only', async () => {
    const rep = await t.get(`/api/reports/${subId}`);
    expect(rep.status).toBe(200);
    expect(rep.body.total).toBe(5);
    expect(rep.body.pct).toBe(62.5);
    expect(rep.body.weakTopics).toContain('Mensuration');

    // Second student evaluated but NOT approved: must not count.
    const s2 = (await t.post('/api/submissions', { examId, studentId: studentIds[1] })).body.submission.id;
    await t.upload(`/api/submissions/${s2}/pages`, await sheet({ seed: 7 }));
    await t.post(`/api/submissions/${s2}/evaluate`);
    expect((await t.get(`/api/reports/${s2}`)).status).toBe(409);

    const a = (await t.get(`/api/analytics/${examId}`)).body.analytics;
    expect(a.approved).toBe(1);
    expect(a.submitted).toBe(2);
    expect(a.pendingReview).toBe(1);
    expect(a.notSubmitted.map((s: { name: string }) => s.name)).toEqual(['Kabir']);
    expect(a.lowData).toBe(true);
    expect(a.classAverage.pct).toBe(62.5);
    expect(a.questions[0].commonMistakes[0].text).toBe('sign error in last step');
    // Q1: AI 4 = final 4 (agree); Q2: AI 3 (clamped) vs final 1 (override).
    expect(a.aiAgreement.questionsCompared).toBe(2);
    expect(a.aiAgreement.exactAgreementPct).toBe(50);
    expect(a.aiAgreement.meanAbsDifference).toBe(1);
    expect(a.aiAgreement.transcriptionsEdited).toBe(1);

    const d = (await t.get('/api/dashboard')).body;
    expect(d.totals.exams).toBe(1);
    expect(d.totals.completed).toBe(1);
    expect(d.totals.pendingReviews).toBe(1);
    expect(d.totals.averageApprovedPct).toBe(62.5);
  });

  it('reopening removes marks from analytics; changing pages after approval needs confirmation', async () => {
    const upd = await t.upload(`/api/submissions/${subId}/pages`, await sheet({ seed: 11 }));
    expect(upd.body.code).toBe('approved_confirm');
    await t.post(`/api/results/${subId}/reopen`);
    expect((await t.get(`/api/analytics/${examId}`)).body.analytics.approved).toBe(0);
  });

  it('enforces one evaluation at a time per answer sheet', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: Evaluator = { model: 'slow', demo: false, evaluate: async (i) => { await gate; return scripted.evaluate(i); } };
    const { app: app2 } = makeApp(slow);
    const u = as(app2, 'x@y.in');
    await u.post('/api/me', { name: 'X' });
    const st = (await u.post('/api/students', { name: 'A', rollNumber: '1', batch: 'B' })).body.student;
    const ex = (await u.post('/api/exams', { ...examBody, batch: 'B' })).body.exam;
    const sub = (await u.post('/api/submissions', { examId: ex.id, studentId: st.id })).body.submission;
    await u.upload(`/api/submissions/${sub.id}/pages`, await sheet({ seed: 21 }));
    const first = u.post(`/api/submissions/${sub.id}/evaluate`).then((r) => r);
    await new Promise((r) => setTimeout(r, 150));
    const second = await u.post(`/api/submissions/${sub.id}/evaluate`);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });

  it('demo evaluator output is clearly labelled', async () => {
    const { app: app3 } = makeApp(new DemoEvaluator());
    const u = as(app3, 'demo@y.in');
    await u.post('/api/me', { name: 'D' });
    const st = (await u.post('/api/students', { name: 'A', rollNumber: '1', batch: 'B' })).body.student;
    const ex = (await u.post('/api/exams', { ...examBody, batch: 'B' })).body.exam;
    const sub = (await u.post('/api/submissions', { examId: ex.id, studentId: st.id })).body.submission;
    await u.upload(`/api/submissions/${sub.id}/pages`, await sheet({ seed: 31 }));
    const r = await u.post(`/api/submissions/${sub.id}/evaluate`);
    expect(r.body.demo).toBe(true);
    expect(r.body.result.demo).toBe(true);
    expect(r.body.result.questions[0].ai.extractedAnswer).toMatch(/DEMO/);
  });

  it('returns 503 with guidance when Gemini is not configured', async () => {
    const { app: app4 } = makeApp(null);
    const u = as(app4, 'n@y.in');
    const st = (await u.post('/api/students', { name: 'A', rollNumber: '1', batch: 'B' })).body.student;
    const ex = (await u.post('/api/exams', { ...examBody, batch: 'B' })).body.exam;
    const sub = (await u.post('/api/submissions', { examId: ex.id, studentId: st.id })).body.submission;
    const r = await u.post(`/api/submissions/${sub.id}/evaluate`);
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/GEMINI_API_KEY/);
  });

  it('deletes all of a teacher’s data on request', async () => {
    expect((await t.del('/api/me/data', { confirm: 'nope' })).status).toBe(400);
    expect((await t.del('/api/me/data', { confirm: 'DELETE' })).status).toBe(200);
    expect((await t.get('/api/exams')).body.exams).toHaveLength(0);
    expect((await t.get('/api/students')).body.students).toHaveLength(0);
  });
});
