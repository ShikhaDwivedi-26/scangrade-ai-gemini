import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { MemoryRepo } from '../server/db.js';
import { MemoryBlobStore } from '../server/blobs.js';
import { devVerifier } from '../server/auth.js';
import type { Evaluator } from '../server/gemini.js';

export function makeApp(evaluator: Evaluator | null) {
  const repo = new MemoryRepo();
  const blobs = new MemoryBlobStore();
  const app = createApp({
    repo,
    blobs,
    verify: devVerifier(),
    evaluator,
    publicConfig: { mode: 'test' },
    limits: { dailyEvaluationsPerTeacher: 50, maxUploadBytes: 10 * 1024 * 1024, maxPagesPerSubmission: 6, evaluationLockMs: 60_000 },
  });
  return { app, repo, blobs };
}

export function as(app: Parameters<typeof request>[0], email: string) {
  const auth = { Authorization: `Bearer dev:${email}` };
  return {
    get: (u: string) => request(app).get(u).set(auth),
    post: (u: string, body?: object) => request(app).post(u).set(auth).send(body ?? {}),
    put: (u: string, body?: object) => request(app).put(u).set(auth).send(body ?? {}),
    patch: (u: string, body?: object) => request(app).patch(u).set(auth).send(body ?? {}),
    del: (u: string, body?: object) => request(app).delete(u).set(auth).send(body ?? {}),
    upload: (u: string, buf: Buffer, name = 'page.jpg') => request(app).post(u).set(auth).attach('image', buf, { filename: name, contentType: 'image/jpeg' }),
  };
}

/** Synthetic "answer sheet": white page with dark handwriting-like lines. */
export async function sheet(opts: { width?: number; height?: number; dark?: boolean; blur?: boolean; seed?: number } = {}) {
  const w = opts.width ?? 1240, h = opts.height ?? 1754, seed = opts.seed ?? 1;
  const lines = Array.from({ length: 24 }, (_, i) => `<text x="80" y="${140 + i * 60}" font-size="34" font-family="sans-serif" fill="#111">Q${(i % 3) + 1}. 2x + 4 = 10 → 2x = 6 → x = ${3 + ((i + seed) % 2)}  (${seed})</text>`).join('');
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${opts.dark ? '#2a2a2a' : '#f7f7f2'}"/>${lines}</svg>`);
  let img = sharp(svg);
  if (opts.blur) img = img.blur(8);
  return img.jpeg({ quality: 90 }).toBuffer();
}
