import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { errMsg } from '../api';
import { Alert, Button } from '../ui';

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <section className="auth-hero">
        <div className="brand brand-light">
          <span className="brand-mark">✓</span>
          <span>ScanGrade AI</span>
        </div>
        <p className="eyebrow">Built for Indian schools &amp; coaching institutes</p>
        <h1>Snap the copies. Get step-wise marks and feedback in minutes.</h1>
        <p className="hero-sub">
          Gemini reads handwritten Hindi and English answer sheets, suggests partial marks against your own rubric, and flags anything unclear. You review and approve every mark.
        </p>
        <ol className="hero-steps">
          <li><strong>Answer key</strong> Questions, expected answers and step marks.</li>
          <li><strong>Snap the copies</strong> Several pages per student, with photo-quality warnings.</li>
          <li><strong>Gemini suggests</strong> Partial credit, reasons and feedback per question.</li>
          <li><strong>You approve</strong> Edit anything; only approved marks count.</li>
        </ol>
      </section>
      <section className="auth-panel">{children}</section>
    </div>
  );
}

function GoogleButton({ onError }: { onError: (m: string) => void }) {
  const { signInWithGoogle, config } = useAuth();
  const [busy, setBusy] = useState(false);
  if (config?.mode !== 'firebase') return null;
  return (
    <>
      <div className="divider"><span>or</span></div>
      <Button
        type="button"
        variant="secondary"
        busy={busy}
        className="btn btn-secondary btn-block"
        onClick={async () => {
          setBusy(true);
          try {
            await signInWithGoogle();
          } catch (e) {
            onError(errMsg(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <span className="g-logo" aria-hidden>G</span> Continue with Google
      </Button>
    </>
  );
}

function AuthTabs({ active }: { active: 'login' | 'register' }) {
  return (
    <div className="tabs" role="tablist">
      <Link role="tab" aria-selected={active === 'login'} className={active === 'login' ? 'active' : ''} to="/login">
        Teacher sign in
      </Link>
      <Link role="tab" aria-selected={active === 'register'} className={active === 'register' ? 'active' : ''} to="/register">
        New teacher registration
      </Link>
    </div>
  );
}

export function LoginPage() {
  const { user, profile, signIn, resetPassword, config } = useAuth();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user && profile) return <Navigate to={loc.state?.from ?? '/'} replace />;
  if (user && !profile) return <Navigate to="/complete-profile" replace />;
  const demo = config?.mode === 'local-demo';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="auth-card">
        <AuthTabs active="login" />
        <h2>Welcome back, teacher</h2>
        <p className="muted">Sign in to your answer keys, pending reviews and class analytics.</p>
        {demo && <Alert kind="warn" title="Local demo mode">No real accounts here: any email signs you in, and the password is ignored.</Alert>}
        {error && <Alert kind="error">{error}</Alert>}
        {info && <Alert kind="success">{info}</Alert>}
        <form onSubmit={submit} className="form">
          <label>
            Email
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {!demo && (
            <label>
              Password
              <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          <Button type="submit" busy={busy} className="btn btn-primary btn-block">
            Sign in
          </Button>
        </form>
        {!demo && (
          <button
            className="link small"
            onClick={async () => {
              setError(null);
              if (!email) return setError('Enter your email above, then click “Forgot password”.');
              try {
                await resetPassword(email);
                setInfo('Password reset email sent. Check your inbox.');
              } catch (e) {
                setError(errMsg(e));
              }
            }}
          >
            Forgot password?
          </button>
        )}
        <GoogleButton onError={setError} />
        <p className="fine-print">Each teacher sees only their own examinations, students and answer sheets. Only marks you approve become final.</p>
      </div>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { user, profile, register, config } = useAuth();
  const [form, setForm] = useState({ name: '', school: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user && profile) return <Navigate to="/" replace />;
  const demo = config?.mode === 'local-demo';
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!demo && form.password.length < 8) return setError('Use a password of at least 8 characters.');
    if (!demo && form.password !== form.confirm) return setError('Passwords do not match.');
    setBusy(true);
    try {
      await register(form.name.trim(), form.school.trim(), form.email, form.password);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="auth-card">
        <AuthTabs active="register" />
        <h2>Create your teacher account</h2>
        {error && <Alert kind="error">{error}</Alert>}
        <form onSubmit={submit} className="form">
          <label>
            Full name
            <input required autoComplete="name" value={form.name} onChange={set('name')} />
          </label>
          <label>
            School or institute
            <input autoComplete="organization" value={form.school} onChange={set('school')} />
          </label>
          <label>
            Email
            <input type="email" required autoComplete="email" value={form.email} onChange={set('email')} />
          </label>
          {!demo && (
            <div className="grid-2">
              <label>
                Password
                <input type="password" required autoComplete="new-password" value={form.password} onChange={set('password')} />
              </label>
              <label>
                Confirm password
                <input type="password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
              </label>
            </div>
          )}
          <Button type="submit" busy={busy} className="btn btn-primary btn-block">
            Create account
          </Button>
        </form>
        <GoogleButton onError={setError} />
      </div>
    </AuthLayout>
  );
}

export function CompleteProfilePage() {
  const { user, profile, completeProfile, signOut } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState(user?.name ?? '');
  const [school, setSchool] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return <Navigate to="/login" replace />;
  if (profile) return <Navigate to="/" replace />;
  return (
    <AuthLayout>
      <div className="auth-card">
        <h2>One more step</h2>
        <p className="muted">Tell us your name and school to finish setting up your account ({user.email}).</p>
        {error && <Alert kind="error">{error}</Alert>}
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await completeProfile(name.trim(), school.trim());
              nav('/');
            } catch (err) {
              setError(errMsg(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Full name
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            School or institute
            <input value={school} onChange={(e) => setSchool(e.target.value)} />
          </label>
          <Button type="submit" busy={busy} className="btn btn-primary btn-block">
            Continue
          </Button>
        </form>
        <button className="link small" onClick={() => signOut()}>
          Use a different account
        </button>
      </div>
    </AuthLayout>
  );
}
