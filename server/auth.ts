import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Auth } from 'firebase-admin/auth';

export interface AuthUser {
  uid: string;
  email: string;
  name: string;
}

export type TokenVerifier = (token: string) => Promise<AuthUser>;

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function firebaseVerifier(auth: Auth): TokenVerifier {
  return async (token) => {
    const decoded = await auth.verifyIdToken(token, true);
    return { uid: decoded.uid, email: decoded.email ?? '', name: (decoded.name as string | undefined) ?? '' };
  };
}

/** Local demo mode only: token is "dev:<email>". Never enabled on Cloud Run (see config.ts). */
export function devVerifier(): TokenVerifier {
  return async (token) => {
    if (!token.startsWith('dev:')) throw new Error('Invalid demo token');
    const email = token.slice(4).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error('Invalid demo token');
    const uid = 'dev_' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 24);
    return { uid, email, name: email.split('@')[0] };
  };
}

export function requireAuth(verify: TokenVerifier) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
    try {
      req.user = await verify(token);
      next();
    } catch {
      res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    }
  };
}
