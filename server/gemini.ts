// Server-side Gemini integration. The API key never leaves the server.
import { GoogleGenAI } from '@google/genai';
import { config } from './config.js';
import type { Exam, Question } from './types.js';

export interface EvaluatorInput {
  exam: Exam;
  questions: Question[]; // the questions to evaluate (all, or a re-evaluation subset)
  pages: { mimeType: string; data: Buffer }[];
  teacherHint?: string | null;
  teacherCorrections?: { questionNumber: number; correctedTranscription: string }[];
}

export interface EvaluatorOutput {
  raw: unknown; // parsed JSON from the model, NOT yet validated
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  attempts: number;
  demo: boolean;
}

export interface Evaluator {
  readonly model: string;
  readonly demo: boolean;
  evaluate(input: EvaluatorInput): Promise<EvaluatorOutput>;
}

export class EvaluatorError extends Error {
  constructor(message: string, public retryable: boolean, public attempts = 1) {
    super(message);
  }
}

// JSON schema the model must follow. Validated again on the server (validation.ts).
export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      description: 'One entry per uploaded page image, in the order given.',
      items: {
        type: 'object',
        properties: {
          page_index: { type: 'integer', description: '1-based page number in upload order' },
          readable: { type: 'boolean' },
          issues: {
            type: 'array',
            items: { type: 'string', enum: ['blurry', 'too_dark', 'uneven_lighting', 'rotated', 'cropped', 'incomplete', 'low_resolution', 'unreadable', 'other'] },
          },
          note: { type: 'string' },
        },
        required: ['page_index', 'readable', 'issues', 'note'],
      },
    },
    answers: {
      type: 'array',
      description: 'One entry per answer found on the sheet, in the order the answers appear.',
      items: {
        type: 'object',
        properties: {
          question_number: { type: 'integer', description: 'Question number from the answer key that this answer belongs to' },
          label_seen_on_sheet: { type: 'string', description: 'The question label exactly as written by the student, or empty if none' },
          mapping_confidence: { type: 'string', enum: ['certain', 'uncertain'] },
          mapping_note: { type: 'string' },
          source_pages: { type: 'array', items: { type: 'integer' } },
          extracted_answer: { type: 'string', description: 'Verbatim transcription in the original script. Use [illegible] for unreadable parts. Never guess.' },
          answer_language: { type: 'string', enum: ['english', 'hindi', 'mixed', 'none'] },
          is_blank: { type: 'boolean' },
          is_unreadable: { type: 'boolean' },
          marks_determinable: { type: 'boolean', description: 'false if marks cannot be fairly suggested (unreadable, ambiguous, rubric does not cover it)' },
          maximum_marks: { type: 'number' },
          suggested_marks: { type: 'number' },
          rubric_scores: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                criterion: { type: 'string' },
                awarded: { type: 'number' },
                max: { type: 'number' },
                note: { type: 'string' },
              },
              required: ['criterion', 'awarded', 'max', 'note'],
            },
          },
          correct_steps: { type: 'array', items: { type: 'string' } },
          incorrect_steps: { type: 'array', items: { type: 'string' } },
          uses_alternative_method: { type: 'boolean' },
          evaluation_explanation: { type: 'string' },
          personalized_feedback: { type: 'string' },
          needs_teacher_review: { type: 'boolean' },
          review_reason: { type: 'string' },
        },
        required: [
          'question_number', 'label_seen_on_sheet', 'mapping_confidence', 'mapping_note', 'source_pages', 'extracted_answer',
          'answer_language', 'is_blank', 'is_unreadable', 'marks_determinable', 'maximum_marks', 'suggested_marks',
          'rubric_scores', 'correct_steps', 'incorrect_steps', 'uses_alternative_method', 'evaluation_explanation',
          'personalized_feedback', 'needs_teacher_review', 'review_reason',
        ],
      },
    },
    unmapped_content: {
      type: 'array',
      description: 'Written content that could not be confidently assigned to any question.',
      items: {
        type: 'object',
        properties: {
          page_index: { type: 'integer' },
          text: { type: 'string' },
          possible_question_number: { type: 'integer', description: '0 if no guess' },
        },
        required: ['page_index', 'text', 'possible_question_number'],
      },
    },
    overall_feedback: { type: 'string', description: 'Two or three specific, constructive sentences for the student.' },
  },
  required: ['pages', 'answers', 'unmapped_content', 'overall_feedback'],
} as const;

export const SYSTEM_INSTRUCTION = `You are an assistant to a school teacher in India, helping evaluate handwritten answer sheets.
The teacher makes every final decision. Your job is to read the answer sheet faithfully and SUGGEST marks with clear reasons.

Reading rules:
- Read handwriting in English, Hindi (Devanagari) or a mix. Transcribe exactly what is written, in the original script. Write mathematics in plain text (e.g. x^2, sqrt(3), 3/4).
- NEVER invent, complete or "fix" missing or unreadable words, symbols, numbers or steps. Mark unreadable parts as [illegible].
- Ignore content that is clearly crossed out, but mention it in mapping_note if it matters (e.g. overwritten final answer).
- Answers may span several pages and appear in any order. Use the question labels written by the student and the content to map each answer to the answer key.
- If a label is missing, duplicated, or the content could belong to another question, set mapping_confidence to "uncertain" and explain.

Marking rules:
- Follow the teacher's rubric for each question. Award partial marks for correct steps even when the final answer is wrong.
- Do not use keyword or exact string matching. Judge the mathematics: an equivalent or alternative correct method earns credit, even if not listed.
- A blank answer gets 0 with is_blank true. An unreadable or ambiguous answer is NOT automatically 0: set marks_determinable false and needs_teacher_review true.
- If the rubric does not cover the student's approach, or a diagram/graph cannot be judged reliably, set needs_teacher_review true with a reason.
- suggested_marks must be between 0 and maximum_marks. Use whole or half marks.
- personalized_feedback must be specific to this student's work (what was right, the exact mistake, how to fix it). Never just "study harder". Keep it short and kind, in simple English.`;

export function buildPrompt(input: EvaluatorInput): string {
  const key = input.questions.map((q) => ({
    question_number: q.number,
    question: q.text,
    maximum_marks: q.maxMarks,
    expected_answer: q.expectedAnswer,
    marking_rubric: q.rubric.map((r) => ({ criterion: r.description, marks: r.marks })),
    accepted_alternative_methods: q.alternativeMethods,
    topics: q.topics,
  }));
  const parts = [
    `Examination: ${input.exam.name} | Subject: ${input.exam.subject} | Class/Batch: ${input.exam.batch}`,
    input.exam.instructions ? `Teacher instructions: ${input.exam.instructions}` : '',
    `The student's answer sheet has ${input.pages.length} page image(s), given in order (page 1 first).`,
    `Answer key and marking scheme (evaluate ONLY these question numbers: ${input.questions.map((q) => q.number).join(', ')}):`,
    JSON.stringify(key, null, 2),
  ];
  if (input.teacherCorrections?.length) {
    parts.push(
      'The teacher has checked the handwriting and corrected these transcriptions. Treat them as what the student wrote:',
      JSON.stringify(input.teacherCorrections, null, 2),
    );
  }
  if (input.teacherHint) parts.push(`Teacher's note for this re-evaluation: ${input.teacherHint}`);
  parts.push('Return JSON only, following the response schema.');
  return parts.filter(Boolean).join('\n\n');
}

function statusOf(err: unknown): number | undefined {
  const e = err as { status?: number; code?: number; message?: string };
  if (typeof e?.status === 'number') return e.status;
  if (typeof e?.code === 'number') return e.code;
  const m = /\b(4\d\d|5\d\d)\b/.exec(String(e?.message ?? ''));
  return m ? Number(m[1]) : undefined;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof EvaluatorError) return err.retryable;
  const s = statusOf(err);
  if (s === undefined) return true; // network errors, timeouts
  return s === 408 || s === 429 || s >= 500;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GeminiEvaluator implements Evaluator {
  readonly demo = false;
  private ai: GoogleGenAI;
  constructor(readonly model = config.gemini.model) {
    this.ai = config.gemini.useVertex
      ? new GoogleGenAI({ vertexai: true, project: config.projectId, location: config.gemini.location })
      : new GoogleGenAI({ apiKey: config.gemini.apiKey });
  }

  async evaluate(input: EvaluatorInput): Promise<EvaluatorOutput> {
    const contents = [
      {
        role: 'user',
        parts: [
          { text: buildPrompt(input) },
          ...input.pages.flatMap((p, i) => [
            { text: `Page ${i + 1}:` },
            { inlineData: { mimeType: p.mimeType, data: p.data.toString('base64') } },
          ]),
        ],
      },
    ];

    let lastErr: unknown;
    for (let attempt = 1; attempt <= config.gemini.maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.gemini.timeoutMs);
      try {
        const res = await this.ai.models.generateContent({
          model: this.model,
          contents,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseJsonSchema: RESPONSE_SCHEMA,
            abortSignal: controller.signal,
            // Student work must not be kept in API logs.
            store: false,
          },
        });
        const text = res.text ?? '';
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          throw new EvaluatorError('Gemini returned a response that was not valid JSON.', true);
        }
        return {
          raw,
          usage: {
            inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
            outputTokens: (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0),
          },
          model: this.model,
          attempts: attempt,
          demo: false,
        };
      } catch (err) {
        lastErr = controller.signal.aborted ? new EvaluatorError(`Gemini did not respond within ${Math.round(config.gemini.timeoutMs / 1000)}s.`, true) : err;
        if (!isRetryable(lastErr) || attempt === config.gemini.maxAttempts) break;
        await sleep(1500 * 2 ** (attempt - 1) + Math.random() * 500);
      } finally {
        clearTimeout(timer);
      }
    }
    const status = statusOf(lastErr);
    const msg =
      status === 429 ? 'Gemini rate limit or quota reached. Please wait a minute and try again.'
      : status === 401 || status === 403 ? 'The Gemini API key is missing, invalid or not allowed to use this model. Check server configuration.'
      : status === 400 ? `Gemini rejected the request: ${(lastErr as Error)?.message ?? 'bad request'}`
      : lastErr instanceof Error ? lastErr.message : 'Gemini request failed.';
    throw new EvaluatorError(msg, false, config.gemini.maxAttempts);
  }
}

/**
 * Local demo only (DEV_MODE without a Gemini key). Produces placeholder output
 * that is clearly labelled as simulated; it does not read the images.
 */
export class DemoEvaluator implements Evaluator {
  readonly demo = true;
  readonly model = 'demo-simulated (not a real AI evaluation)';
  async evaluate(input: EvaluatorInput): Promise<EvaluatorOutput> {
    const answers = input.questions.map((q, i) => {
      const unclear = i === input.questions.length - 1 && input.questions.length > 2;
      const marks = unclear ? 0 : Math.max(0, q.maxMarks - (i % 3));
      return {
        question_number: q.number,
        label_seen_on_sheet: `Q${q.number}`,
        mapping_confidence: unclear ? 'uncertain' : 'certain',
        mapping_note: unclear ? 'DEMO: simulated uncertain mapping.' : '',
        source_pages: [1],
        extracted_answer: `[DEMO — simulated transcription for Q${q.number}; images were not read]`,
        answer_language: 'english',
        is_blank: false,
        is_unreadable: unclear,
        marks_determinable: !unclear,
        maximum_marks: q.maxMarks,
        suggested_marks: marks,
        rubric_scores: q.rubric.map((r, j) => ({ criterion: r.description, awarded: j < q.rubric.length - (i % 3) ? r.marks : 0, max: r.marks, note: 'DEMO' })),
        correct_steps: ['DEMO: setup of the problem'],
        incorrect_steps: marks < q.maxMarks ? ['DEMO: error in a later step'] : [],
        uses_alternative_method: false,
        evaluation_explanation: 'DEMO MODE: simulated result for testing the workflow. Configure GEMINI_API_KEY for real evaluation.',
        personalized_feedback: 'DEMO: simulated feedback.',
        needs_teacher_review: unclear,
        review_reason: unclear ? 'DEMO: simulated unclear handwriting' : '',
      };
    });
    return {
      raw: {
        pages: input.pages.map((_, i) => ({ page_index: i + 1, readable: true, issues: [], note: '' })),
        answers,
        unmapped_content: [],
        overall_feedback: 'DEMO MODE: simulated overall feedback.',
      },
      usage: { inputTokens: 0, outputTokens: 0 },
      model: this.model,
      attempts: 1,
      demo: true,
    };
  }
}
