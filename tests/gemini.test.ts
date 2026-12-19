import { afterEach, describe, expect, it, vi } from 'vitest';

// Exercise the real @google/genai client with fetch intercepted (no network in CI).
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_MAX_ATTEMPTS = '3';
const { GeminiEvaluator } = await import('../server/gemini.js');

const exam = {
  id: 'e', teacherId: 't', name: 'UT', subject: 'Mathematics', batch: '8-A', date: '2026-12-18', instructions: '', studentIds: [], version: 1, createdAt: '', updatedAt: '',
  questions: [{ id: 'q1', number: 1, text: 'Solve 2x+4=10', expectedAnswer: 'x=3', maxMarks: 5, rubric: [{ id: 'r', description: 'Final answer', marks: 5 }], alternativeMethods: [], topics: ['Linear equations'] }],
};
const modelJson = { pages: [], answers: [], unmapped_content: [], overall_feedback: 'ok' };
const okResponse = () =>
  new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(modelJson) }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.restoreAllMocks());

describe('GeminiEvaluator (real SDK, mocked HTTP)', () => {
  it('sends images, schema and store=false server-side, and parses JSON + usage', async () => {
    const calls: { url: string; body: any; headers: any }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      return okResponse();
    });
    const ev = new GeminiEvaluator('gemini-3.8-flash');
    const out = await ev.evaluate({ exam, questions: exam.questions, pages: [{ mimeType: 'image/jpeg', data: Buffer.from([1, 2, 3]) }], teacherHint: 'Check page 2' });
    expect(out.raw).toEqual(modelJson);
    expect(out.usage).toEqual({ inputTokens: 1200, outputTokens: 300 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('models/gemini-3.8-flash:generateContent');
    const parts = calls[0].body.contents[0].parts;
    expect(parts.some((p: any) => p.inlineData?.mimeType === 'image/jpeg' && p.inlineData.data === 'AQID')).toBe(true);
    expect(parts[0].text).toContain('Teacher\'s note for this re-evaluation: Check page 2');
    const gc = calls[0].body.generationConfig;
    expect(gc.responseMimeType).toBe('application/json');
    expect(gc.responseJsonSchema.required).toContain('answers');
    expect(JSON.stringify(calls[0].body)).toContain('"store":false');
  });

  it('retries temporary failures (503) and then succeeds', async () => {
    let n = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (++n < 2 ? new Response(JSON.stringify({ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }), { status: 503 }) : okResponse()));
    const out = await new GeminiEvaluator().evaluate({ exam, questions: exam.questions, pages: [{ mimeType: 'image/jpeg', data: Buffer.from([1]) }] });
    expect(out.attempts).toBe(2);
  }, 20000);

  it('does not retry an invalid key and explains it', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ error: { code: 403, message: 'API key not valid', status: 'PERMISSION_DENIED' } }), { status: 403 }));
    await expect(new GeminiEvaluator().evaluate({ exam, questions: exam.questions, pages: [{ mimeType: 'image/jpeg', data: Buffer.from([1]) }] })).rejects.toThrow(/API key/);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempt limit instead of retrying forever', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }), { status: 429 }));
    await expect(new GeminiEvaluator().evaluate({ exam, questions: exam.questions, pages: [{ mimeType: 'image/jpeg', data: Buffer.from([1]) }] })).rejects.toThrow(/rate limit or quota/);
    expect(spy).toHaveBeenCalledTimes(3);
  }, 30000);
});
