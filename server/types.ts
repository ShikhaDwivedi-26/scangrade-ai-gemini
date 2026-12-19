// Shared data model for ScanGrade AI. Every stored record carries teacherId so
// ownership can be checked on the server for every read and write.

export interface RubricItem {
  id: string;
  description: string;
  marks: number;
}

export interface Question {
  id: string;
  number: number;
  text: string;
  expectedAnswer: string;
  maxMarks: number;
  rubric: RubricItem[];
  alternativeMethods: string[];
  topics: string[];
}

export interface Exam {
  id: string;
  teacherId: string;
  name: string;
  subject: string;
  batch: string;
  date: string;
  instructions: string;
  questions: Question[];
  studentIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string;
  teacherId: string;
  name: string;
  rollNumber: string;
  batch: string;
  createdAt: string;
  updatedAt: string;
}

export interface QualityReport {
  warnings: QualityWarning[];
  metrics: {
    width: number;
    height: number;
    brightness: number;
    sharpness: number;
    lightingUnevenness: number;
  };
}

export interface QualityWarning {
  code: 'low_resolution' | 'blurry' | 'too_dark' | 'overexposed' | 'uneven_lighting' | 'rotated' | 'cropped' | 'incomplete' | 'unreadable' | 'other';
  message: string;
  source: 'image_check' | 'gemini';
}

export interface PageImage {
  id: string;
  storagePath: string;
  contentType: string;
  size: number;
  sha256: string;
  width: number;
  height: number;
  quality: QualityReport;
  uploadedAt: string;
}

export type SubmissionStatus = 'draft' | 'evaluating' | 'needs_review' | 'approved' | 'failed';

export interface Submission {
  id: string;
  teacherId: string;
  examId: string;
  studentId: string;
  pages: PageImage[];
  status: SubmissionStatus;
  statusBeforeLock?: SubmissionStatus;
  lockedAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MappingStatus = 'confirmed' | 'uncertain' | 'missing' | 'duplicate';

export interface AiQuestionResult {
  questionNumber: number;
  extractedAnswer: string;
  answerLanguage: 'english' | 'hindi' | 'mixed' | 'none';
  isBlank: boolean;
  isUnreadable: boolean;
  maximumMarks: number;
  suggestedMarks: number | null;
  rubricScores: { criterion: string; awarded: number; max: number; note: string }[];
  correctSteps: string[];
  incorrectSteps: string[];
  usesAlternativeMethod: boolean;
  evaluationExplanation: string;
  personalizedFeedback: string;
  needsTeacherReview: boolean;
  reviewReasons: string[];
  mappingStatus: MappingStatus;
  mappingNote: string;
  sourcePages: number[];
}

export interface AiEvaluationOutput {
  questions: AiQuestionResult[];
  pageIssues: { pageIndex: number; issues: QualityWarning[] }[];
  unmappedContent: { pageIndex: number; text: string; possibleQuestionNumber: number | null }[];
  mappingNotes: string[];
  overallFeedback: string;
}

export interface Evaluation {
  id: string;
  teacherId: string;
  submissionId: string;
  examId: string;
  studentId: string;
  status: 'succeeded' | 'failed';
  model: string;
  demo: boolean;
  examVersion: number;
  fingerprint: string;
  scopeQuestionNumbers: number[] | null;
  teacherHint: string | null;
  attempts: number;
  error: string | null;
  output: AiEvaluationOutput | null;
  usage: { inputTokens: number; outputTokens: number };
  durationMs: number;
  createdAt: string;
}

export type QuestionDecision = 'pending' | 'accepted' | 'edited' | 'rejected';

export interface ResultQuestion {
  questionId: string;
  number: number;
  maxMarks: number;
  // Original AI values: never edited by the teacher.
  ai: AiQuestionResult;
  evaluationId: string;
  // Teacher-controlled values.
  extractedAnswer: string;
  teacherMarks: number | null;
  feedback: string;
  teacherComment: string;
  decision: QuestionDecision;
  mappingStatus: MappingStatus;
  finalMarks: number | null;
}

export interface Result {
  id: string; // same as submissionId
  teacherId: string;
  submissionId: string;
  examId: string;
  studentId: string;
  questions: ResultQuestion[];
  unmappedContent: AiEvaluationOutput['unmappedContent'];
  mappingNotes: string[];
  overallFeedback: string;
  status: 'in_review' | 'approved';
  maxTotal: number;
  totalApproved: number | null;
  approvedAt: string | null;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: string;
  teacherId: string;
  submissionId: string | null;
  examId: string | null;
  studentId: string | null;
  action: string;
  questionNumber: number | null;
  before: unknown;
  after: unknown;
  note: string | null;
  at: string;
}

export interface TeacherProfile {
  id: string; // = uid
  teacherId: string; // = uid, kept for uniform ownership checks
  name: string;
  email: string;
  school: string;
  settings: {
    retentionDays: number;
    supportThresholdPct: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface UsageDay {
  id: string; // `${teacherId}_${YYYY-MM-DD}`
  teacherId: string;
  date: string;
  evaluations: number;
  failedEvaluations: number;
  inputTokens: number;
  outputTokens: number;
}
