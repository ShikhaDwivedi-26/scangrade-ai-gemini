import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { ZodError } from 'zod';
import type { Repo } from './db.js';
import type { BlobStore } from './blobs.js';
import type { Evaluator } from './gemini.js';
import { requireAuth, type TokenVerifier } from './auth.js';
import { HttpError } from './errors.js';
export { HttpError };
import { registerCoreRoutes } from './routes/core.js';
import { registerSubmissionRoutes } from './routes/submissions.js';
import { registerReviewRoutes } from './routes/review.js';

export interface AppDeps {
  repo: Repo;
  blobs: BlobStore;
  verify: TokenVerifier;
  evaluator: Evaluator | null; // null = Gemini not configured
  publicConfig: Record<string, unknown>;
  staticDir?: string;
  limits: {
    dailyEvaluationsPerTeacher: number;
    maxUploadBytes: number;
    maxPagesPerSubmission: number;
    evaluationLockMs: number;
  };
}


export function createApp(deps: AppDeps) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      // Firebase Auth uses popups/iframes on firebaseapp.com and Google domains.
      contentSecurityPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/config', (_req, res) => res.json(deps.publicConfig));

  const userKey = (req: Request) => req.user?.uid ?? ipKeyGenerator(req.ip ?? '');
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use('/api', requireAuth(deps.verify));
  app.use('/api/submissions/:id/evaluate', rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: userKey, message: { error: 'Too many evaluation requests. Please wait a minute.' } }));
  app.use('/api/submissions/:id/pages', rateLimit({ windowMs: 60_000, limit: 120, keyGenerator: userKey, message: { error: 'Too many uploads. Please wait a minute.' } }));

  registerCoreRoutes(app, deps);
  registerSubmissionRoutes(app, deps);
  registerReviewRoutes(app, deps);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  if (deps.staticDir) {
    app.use(express.static(deps.staticDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile('index.html', { root: deps.staticDir, headers: { 'Cache-Control': 'no-cache' } }));
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return res.status(400).json({ error: first ? `${first.path.join('.') ? first.path.join('.') + ': ' : ''}${first.message}` : 'Invalid input', issues: err.issues });
    }
    const e = err as { type?: string; code?: string; message?: string };
    if (e?.type === 'entity.too.large' || e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is too large.' });
    if (e?.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Unexpected file field.' });
    // Log ids only, never student data.
    console.error(`[error] ${req.method} ${req.path} user=${req.user?.uid ?? '-'}:`, e?.message ?? err);
    res.status(500).json({ error: 'Something went wrong on the server. Your saved work is safe; please try again.' });
  });

  return app;
}
