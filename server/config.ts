// Central runtime configuration. Everything comes from environment variables so
// the same container image works locally and on Cloud Run.

const env = process.env;

const onCloudRun = Boolean(env.K_SERVICE);

export const config = {
  port: Number(env.PORT || 8080),
  onCloudRun,
  // Local demo mode: in-memory/JSON database, local image folder, simple sign-in,
  // and simulated (clearly labelled) evaluations when no Gemini key is set.
  // It can never switch on inside Cloud Run.
  devMode: env.DEV_MODE === 'true' && !onCloudRun,
  localDataDir: env.LOCAL_DATA_DIR || '.localdata',

  projectId: env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '',
  storageBucket: env.FIREBASE_STORAGE_BUCKET || '',
  firestoreDatabaseId: env.FIRESTORE_DATABASE_ID || '(default)',

  // Public Firebase web config, sent to the browser at runtime (not secret).
  firebaseWeb: {
    apiKey: env.FIREBASE_WEB_API_KEY || '',
    authDomain: env.FIREBASE_AUTH_DOMAIN || '',
    projectId: env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '',
    appId: env.FIREBASE_APP_ID || '',
  },

  gemini: {
    apiKey: env.GEMINI_API_KEY || '',
    useVertex: env.GOOGLE_GENAI_USE_VERTEXAI === 'true',
    location: env.GOOGLE_CLOUD_LOCATION || 'global',
    model: env.GEMINI_MODEL || 'gemini-3.8-flash',
    timeoutMs: Number(env.GEMINI_TIMEOUT_MS || 120_000),
    maxAttempts: Math.min(Math.max(Number(env.GEMINI_MAX_ATTEMPTS || 3), 1), 5),
  },

  limits: {
    dailyEvaluationsPerTeacher: Number(env.DAILY_EVAL_LIMIT || 150),
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
    maxPagesPerSubmission: Number(env.MAX_PAGES || 12),
    evaluationLockMs: 5 * 60 * 1000,
  },
};

export function geminiConfigured(): boolean {
  return Boolean(config.gemini.apiKey) || config.gemini.useVertex;
}
