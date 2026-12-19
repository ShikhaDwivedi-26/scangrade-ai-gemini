import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, geminiConfigured } from './config.js';
import { createApp } from './app.js';
import { FirestoreRepo, MemoryRepo, type Repo } from './db.js';
import { FirebaseBlobStore, LocalBlobStore, type BlobStore } from './blobs.js';
import { devVerifier, firebaseVerifier, type TokenVerifier } from './auth.js';
import { DemoEvaluator, GeminiEvaluator, type Evaluator } from './gemini.js';

async function main() {
  let repo: Repo;
  let blobs: BlobStore;
  let verify: TokenVerifier;

  if (config.devMode) {
    console.warn('[scangrade] LOCAL DEMO MODE: JSON database in', config.localDataDir, '- not for production.');
    repo = new MemoryRepo(path.join(config.localDataDir, 'db.json'));
    blobs = new LocalBlobStore(path.join(config.localDataDir, 'images'));
    verify = devVerifier();
  } else {
    const { initializeApp, applicationDefault } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const { getStorage } = await import('firebase-admin/storage');
    const { getAuth } = await import('firebase-admin/auth');
    if (!config.projectId) throw new Error('FIREBASE_PROJECT_ID is not set.');
    if (!config.storageBucket) throw new Error('FIREBASE_STORAGE_BUCKET is not set.');
    const fbApp = initializeApp({ credential: applicationDefault(), projectId: config.projectId, storageBucket: config.storageBucket });
    const db = getFirestore(fbApp, config.firestoreDatabaseId);
    repo = new FirestoreRepo(db);
    blobs = new FirebaseBlobStore(getStorage(fbApp).bucket(config.storageBucket));
    verify = firebaseVerifier(getAuth(fbApp));
  }

  let evaluator: Evaluator | null = null;
  if (geminiConfigured()) evaluator = new GeminiEvaluator();
  else if (config.devMode) evaluator = new DemoEvaluator();
  else console.warn('[scangrade] Gemini is NOT configured: set GEMINI_API_KEY. Evaluation endpoints will return 503.');

  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, '../client'), path.resolve(here, '../dist/client')];
  const staticDir = candidates.find((d) => fs.existsSync(path.join(d, 'index.html')));

  const app = createApp({
    repo,
    blobs,
    verify,
    evaluator,
    staticDir,
    limits: config.limits,
    publicConfig: {
      mode: config.devMode ? 'local-demo' : 'firebase',
      firebase: config.devMode ? null : config.firebaseWeb,
      geminiConfigured: Boolean(evaluator),
      demoEvaluator: Boolean(evaluator?.demo),
      model: evaluator?.model ?? null,
      maxUploadMb: Math.round(config.limits.maxUploadBytes / 1048576),
      maxPages: config.limits.maxPagesPerSubmission,
    },
  });

  app.listen(config.port, () => console.log(`[scangrade] listening on :${config.port} (${config.devMode ? 'local demo' : 'firebase'} mode, model ${evaluator?.model ?? 'none'})`));
}

main().catch((e) => {
  console.error('[scangrade] failed to start:', e);
  process.exit(1);
});
