// Private image storage. In production this is Firebase Storage (a private
// Cloud Storage bucket, never publicly readable); images are only served
// through the authenticated API after an ownership check.
import fs from 'node:fs/promises';
import path from 'node:path';

export interface BlobStore {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

export class MemoryBlobStore implements BlobStore {
  private items = new Map<string, Buffer>();
  async put(key: string, data: Buffer) {
    this.items.set(key, data);
  }
  async get(key: string) {
    const v = this.items.get(key);
    if (!v) throw new Error('Image not found');
    return v;
  }
  async delete(key: string) {
    this.items.delete(key);
  }
}

export class LocalBlobStore implements BlobStore {
  constructor(private dir: string) {}
  private file(key: string) {
    const safe = key.replace(/[^a-zA-Z0-9/_.-]/g, '_').replace(/\.\./g, '_');
    return path.join(this.dir, safe);
  }
  async put(key: string, data: Buffer) {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data);
  }
  async get(key: string) {
    return fs.readFile(this.file(key));
  }
  async delete(key: string) {
    await fs.rm(this.file(key), { force: true });
  }
}

// Minimal shape of a Cloud Storage bucket, to avoid coupling to one SDK build's types.
interface BucketLike {
  file(name: string): {
    save(data: Buffer, opts: Record<string, unknown>): Promise<unknown>;
    download(): Promise<[Buffer]>;
    delete(opts: { ignoreNotFound: boolean }): Promise<unknown>;
  };
}

export class FirebaseBlobStore implements BlobStore {
  constructor(private bucket: BucketLike) {}
  async put(key: string, data: Buffer, contentType: string) {
    await this.bucket.file(key).save(data, {
      contentType,
      resumable: false,
      metadata: { cacheControl: 'private, max-age=0, no-store' },
    });
  }
  async get(key: string) {
    const [buf] = await this.bucket.file(key).download();
    return buf;
  }
  async delete(key: string) {
    await this.bucket.file(key).delete({ ignoreNotFound: true });
  }
}
