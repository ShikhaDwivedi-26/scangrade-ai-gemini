// Browser API client. Every call carries the signed-in teacher's ID token.

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: string[]) {
    super(message);
  }
}

let tokenGetter: () => Promise<string | null> = async () => null;
export function setTokenGetter(fn: () => Promise<string | null>) {
  tokenGetter = fn;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await tokenGetter();
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet connection and try again.');
  }
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.code, data.details);
  return data as T;
}

export async function downloadFile(path: string, filename: string) {
  const token = await tokenGetter();
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'Download failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Upload one page with progress (fetch has no upload progress, so XHR is used). */
export async function uploadPage(
  submissionId: string,
  file: File,
  query: Record<string, string>,
  onProgress: (pct: number) => void,
): Promise<any> {
  const token = await tokenGetter();
  const qs = new URLSearchParams(query).toString();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/submissions/${submissionId}/pages${qs ? '?' + qs : ''}`);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((100 * e.loaded) / e.total));
    xhr.onerror = () => reject(new ApiError(0, 'Upload failed. Check your connection and try again.'));
    xhr.onload = () => {
      let data: any = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error || `Upload failed (${xhr.status})`, data.code, data.details));
    };
    const form = new FormData();
    form.append('image', file);
    xhr.send(form);
  });
}

const imageCache = new Map<string, Promise<string>>();
/** Images are private; fetch with the token and show as a blob URL. */
export function imageUrl(submissionId: string, pageId: string): Promise<string> {
  const key = `${submissionId}/${pageId}`;
  if (!imageCache.has(key)) {
    imageCache.set(
      key,
      (async () => {
        const token = await tokenGetter();
        const res = await fetch(`/api/submissions/${submissionId}/pages/${pageId}/image`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!res.ok) {
          imageCache.delete(key);
          throw new ApiError(res.status, 'Image could not be loaded');
        }
        return URL.createObjectURL(await res.blob());
      })(),
    );
  }
  return imageCache.get(key)!;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
