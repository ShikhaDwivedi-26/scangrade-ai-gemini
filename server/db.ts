// Small repository layer over Cloud Firestore. A memory/JSON implementation
// with the same interface is used for local demo mode and automated tests.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

export type Where = Record<string, string | number | boolean>;

export interface Repo {
  get<T>(collection: string, id: string): Promise<T | null>;
  set<T extends { id: string }>(collection: string, doc: T): Promise<T>;
  update(collection: string, id: string, patch: Record<string, unknown>): Promise<void>;
  delete(collection: string, id: string): Promise<void>;
  query<T>(collection: string, where: Where): Promise<T[]>;
  /** Atomically read-modify-write one document. Return undefined to leave it unchanged. */
  transact<T>(collection: string, id: string, fn: (current: T | null) => T | undefined): Promise<T | null>;
}

export const newId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 20);

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export class MemoryRepo implements Repo {
  private data: Record<string, Record<string, unknown>> = {};
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private file?: string) {
    if (file && fs.existsSync(file)) {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  }

  private col(name: string) {
    return (this.data[name] ??= {});
  }

  private persist() {
    if (!this.file) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(this.file!), { recursive: true });
      fs.writeFileSync(this.file!, JSON.stringify(this.data));
    }, 50);
  }

  async get<T>(collection: string, id: string) {
    const v = this.col(collection)[id];
    return v ? (clone(v) as T) : null;
  }

  async set<T extends { id: string }>(collection: string, doc: T) {
    this.col(collection)[doc.id] = clone(doc);
    this.persist();
    return doc;
  }

  async update(collection: string, id: string, patch: Record<string, unknown>) {
    const cur = this.col(collection)[id] as Record<string, unknown> | undefined;
    if (!cur) throw new Error(`Document ${collection}/${id} not found`);
    this.col(collection)[id] = { ...cur, ...clone(patch) };
    this.persist();
  }

  async delete(collection: string, id: string) {
    delete this.col(collection)[id];
    this.persist();
  }

  async query<T>(collection: string, where: Where) {
    return Object.values(this.col(collection))
      .filter((d) => Object.entries(where).every(([k, v]) => (d as Record<string, unknown>)[k] === v))
      .map((d) => clone(d) as T);
  }

  async transact<T>(collection: string, id: string, fn: (current: T | null) => T | undefined) {
    const current = await this.get<T>(collection, id);
    const next = fn(current);
    if (next === undefined) return current;
    this.col(collection)[id] = clone(next);
    this.persist();
    return next;
  }
}

/** Firestore rejects `undefined`; strip it so partial objects save cleanly. */
function stripUndefined<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export class FirestoreRepo implements Repo {
  constructor(private db: Firestore) {}

  async get<T>(collection: string, id: string) {
    const snap = await this.db.collection(collection).doc(id).get();
    return snap.exists ? (snap.data() as T) : null;
  }

  async set<T extends { id: string }>(collection: string, doc: T) {
    await this.db.collection(collection).doc(doc.id).set(stripUndefined(doc));
    return doc;
  }

  async update(collection: string, id: string, patch: Record<string, unknown>) {
    await this.db.collection(collection).doc(id).update(stripUndefined(patch));
  }

  async delete(collection: string, id: string) {
    await this.db.collection(collection).doc(id).delete();
  }

  async query<T>(collection: string, where: Where) {
    // Equality filters only, so no composite indexes are needed; sorting is done in memory.
    let q: FirebaseFirestore.Query = this.db.collection(collection);
    for (const [k, v] of Object.entries(where)) q = q.where(k, '==', v);
    const snap = await q.get();
    return snap.docs.map((d) => d.data() as T);
  }

  async transact<T>(collection: string, id: string, fn: (current: T | null) => T | undefined) {
    const ref = this.db.collection(collection).doc(id);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? (snap.data() as T) : null;
      const next = fn(current);
      if (next === undefined) return current;
      tx.set(ref, stripUndefined(next) as FirebaseFirestore.DocumentData);
      return next;
    });
  }
}
