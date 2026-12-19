import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setTokenGetter } from './api';
import type { Auth, User } from 'firebase/auth';

export interface PublicConfig {
  mode: 'firebase' | 'local-demo';
  firebase: { apiKey: string; authDomain: string; projectId: string; appId: string } | null;
  geminiConfigured: boolean;
  demoEvaluator: boolean;
  model: string | null;
  maxUploadMb: number;
  maxPages: number;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  school: string;
  settings: { retentionDays: number; supportThresholdPct: number };
}

interface AuthCtx {
  config: PublicConfig | null;
  configError: string | null;
  user: { uid: string; email: string; name: string } | null;
  profile: Profile | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  signInWithGoogle(): Promise<void>;
  register(name: string, school: string, email: string, password: string): Promise<void>;
  completeProfile(name: string, school: string): Promise<void>;
  resetPassword(email: string): Promise<void>;
  signOut(): Promise<void>;
  refreshProfile(): Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);
export const useAuth = () => useContext(Ctx)!;

const DEMO_KEY = 'scangrade_demo_email';

function friendlyFirebaseError(e: unknown): Error {
  const code = (e as { code?: string })?.code ?? '';
  const map: Record<string, string> = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/user-not-found': 'No account found with this email. Register first.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Please wait a few minutes and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed before finishing.',
    'auth/unauthorized-domain': 'This web address is not authorised for sign-in. Add it in Firebase Console → Authentication → Settings → Authorised domains.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase Console → Authentication → Sign-in method.',
    'auth/network-request-failed': 'Network error. Check your connection.',
  };
  return new Error(map[code] ?? (e as Error)?.message ?? 'Sign-in failed');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [fbAuth, setFbAuth] = useState<Auth | null>(null);
  const [user, setUser] = useState<AuthCtx['user']>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    const me = await api<{ profile: Profile | null }>('/api/me');
    setProfile(me.profile);
  }, []);

  // Load runtime config, then initialise Firebase Auth (or local demo sign-in).
  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      try {
        const res = await fetch('/api/config');
        if (!res.ok) throw new Error('Server is not responding');
        const cfg: PublicConfig = await res.json();
        setConfig(cfg);
        if (cfg.mode === 'local-demo') {
          setTokenGetter(async () => {
            const email = localStorage.getItem(DEMO_KEY);
            return email ? `dev:${email}` : null;
          });
          const email = localStorage.getItem(DEMO_KEY);
          if (email) {
            setUser({ uid: email, email, name: email.split('@')[0] });
            await refreshProfile().catch(() => undefined);
          }
          setLoading(false);
          return;
        }
        if (!cfg.firebase?.apiKey) throw new Error('Firebase is not configured on the server (FIREBASE_WEB_API_KEY is missing).');
        const { initializeApp } = await import('firebase/app');
        const { getAuth, onIdTokenChanged } = await import('firebase/auth');
        const app = initializeApp(cfg.firebase);
        const auth = getAuth(app);
        setFbAuth(auth);
        setTokenGetter(async () => (auth.currentUser ? auth.currentUser.getIdToken() : null));
        unsub = onIdTokenChanged(auth, async (u: User | null) => {
          if (u) {
            setUser({ uid: u.uid, email: u.email ?? '', name: u.displayName ?? '' });
            await refreshProfile().catch(() => setProfile(null));
          } else {
            setUser(null);
            setProfile(null);
          }
          setLoading(false);
        });
      } catch (e) {
        setConfigError((e as Error).message);
        setLoading(false);
      }
    })();
    return () => unsub?.();
  }, [refreshProfile]);

  const value = useMemo<AuthCtx>(
    () => ({
      config,
      configError,
      user,
      profile,
      loading,
      refreshProfile,
      async signIn(email, password) {
        if (config?.mode === 'local-demo') {
          localStorage.setItem(DEMO_KEY, email.trim().toLowerCase());
          setUser({ uid: email, email, name: email.split('@')[0] });
          await refreshProfile();
          return;
        }
        const { signInWithEmailAndPassword } = await import('firebase/auth');
        try {
          await signInWithEmailAndPassword(fbAuth!, email.trim(), password);
        } catch (e) {
          throw friendlyFirebaseError(e);
        }
      },
      async signInWithGoogle() {
        const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
        try {
          await signInWithPopup(fbAuth!, new GoogleAuthProvider());
        } catch (e) {
          throw friendlyFirebaseError(e);
        }
      },
      async register(name, school, email, password) {
        if (config?.mode === 'local-demo') {
          localStorage.setItem(DEMO_KEY, email.trim().toLowerCase());
          setUser({ uid: email, email, name });
          await api('/api/me', { body: { name, school } });
          await refreshProfile();
          return;
        }
        const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth');
        try {
          const cred = await createUserWithEmailAndPassword(fbAuth!, email.trim(), password);
          await updateProfile(cred.user, { displayName: name });
          await cred.user.getIdToken(true);
        } catch (e) {
          throw friendlyFirebaseError(e);
        }
        await api('/api/me', { body: { name, school } });
        await refreshProfile();
      },
      async completeProfile(name, school) {
        await api('/api/me', { body: { name, school } });
        await refreshProfile();
      },
      async resetPassword(email) {
        const { sendPasswordResetEmail } = await import('firebase/auth');
        try {
          await sendPasswordResetEmail(fbAuth!, email.trim());
        } catch (e) {
          throw friendlyFirebaseError(e);
        }
      },
      async signOut() {
        if (config?.mode === 'local-demo') localStorage.removeItem(DEMO_KEY);
        else if (fbAuth) await (await import('firebase/auth')).signOut(fbAuth);
        setUser(null);
        setProfile(null);
      },
    }),
    [config, configError, user, profile, loading, fbAuth, refreshProfile],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
