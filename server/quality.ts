// Image preparation and heuristic quality checks for answer-sheet photos.
// These checks only WARN; they never reject an image, because the thresholds
// are heuristics that have not been validated as a quality score.
import crypto from 'node:crypto';
import sharp, { type Metadata } from 'sharp';
import type { QualityReport, QualityWarning } from './types.js';

export const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);

export interface PreparedImage {
  data: Buffer; // normalised JPEG: auto-rotated using EXIF, max 2400px on the long side
  contentType: 'image/jpeg';
  sha256: string; // hash of the ORIGINAL upload, used for duplicate detection
  width: number;
  height: number;
  quality: QualityReport;
}

export class InvalidImageError extends Error {}

export async function prepareImage(original: Buffer): Promise<PreparedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(original).metadata();
  } catch {
    throw new InvalidImageError('The file is not a readable image.');
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
    throw new InvalidImageError('Only JPG, JPEG, PNG and WebP images are supported.');
  }
  if (!meta.width || !meta.height) throw new InvalidImageError('The image has no dimensions.');

  const sha256 = crypto.createHash('sha256').update(original).digest('hex');
  const oriented = sharp(original, { failOn: 'error' }).rotate();
  const data = await oriented
    .clone()
    .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
  const outMeta = await sharp(data).metadata();
  const quality = await checkQuality(data, meta);
  return { data, contentType: 'image/jpeg', sha256, width: outMeta.width!, height: outMeta.height!, quality };
}

export async function checkQuality(jpeg: Buffer, originalMeta: Metadata): Promise<QualityReport> {
  const warnings: QualityWarning[] = [];
  const add = (code: QualityWarning['code'], message: string) => warnings.push({ code, message, source: 'image_check' });

  // Dimensions after EXIF rotation.
  const swap = (originalMeta.orientation ?? 1) >= 5;
  const width = swap ? originalMeta.height! : originalMeta.width!;
  const height = swap ? originalMeta.width! : originalMeta.height!;

  if (Math.min(width, height) < 800) {
    add('low_resolution', `Low resolution (${width}×${height}). Handwriting may be hard to read; retake closer or at a higher camera setting.`);
  }
  if (width > height * 1.15) {
    add('rotated', 'The page is landscape. If the sheet is portrait, it may be rotated; rotate it or retake the photo.');
  }

  // Work on a fixed-size grayscale copy for stable metrics.
  const small = sharp(jpeg).greyscale().resize({ width: 1000, withoutEnlargement: false });
  const { data: gray, info } = await small.clone().raw().toBuffer({ resolveWithObject: true });

  let sum = 0;
  for (let i = 0; i < gray.length; i++) sum += gray[i];
  const brightness = sum / gray.length;

  // Lighting unevenness: spread of mean brightness across a 4x4 grid.
  const gx = 4, gy = 4;
  const cellMeans: number[] = [];
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      let s = 0, n = 0;
      const x0 = Math.floor((cx * info.width) / gx), x1 = Math.floor(((cx + 1) * info.width) / gx);
      const y0 = Math.floor((cy * info.height) / gy), y1 = Math.floor(((cy + 1) * info.height) / gy);
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { s += gray[y * info.width + x]; n++; }
      cellMeans.push(s / Math.max(n, 1));
    }
  }
  const lightingUnevenness = Math.max(...cellMeans) - Math.min(...cellMeans);

  // Sharpness: variance of the Laplacian (a common blur heuristic).
  let lapSum = 0, lapSq = 0, lapN = 0;
  const w = info.width;
  for (let y = 1; y < info.height - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const v = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      lapSum += v; lapSq += v * v; lapN++;
    }
  }
  const lapMean = lapSum / lapN;
  const sharpness = lapSq / lapN - lapMean * lapMean;

  if (brightness < 100) add('too_dark', 'The photo looks dark. Retake it in better light for more reliable reading.');
  else if (brightness > 252) add('overexposed', 'The photo looks washed out. Avoid flash glare or direct sunlight.');
  if (lightingUnevenness > 90) add('uneven_lighting', 'Strong shadows or uneven lighting detected. Part of the page may be hard to read.');
  if (sharpness < 60) add('blurry', 'The photo may be blurry. Hold the phone steady and tap to focus before taking it.');

  return {
    warnings,
    metrics: {
      width,
      height,
      brightness: Math.round(brightness),
      sharpness: Math.round(sharpness),
      lightingUnevenness: Math.round(lightingUnevenness),
    },
  };
}
