import { useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { Alert, Spinner } from './ui';
import { LoginPage, RegisterPage, CompleteProfilePage } from './pages/Auth';
import { DashboardPage } from './pages/Dashboard';
import { ExamsPage } from './pages/Exams';
import { ExamEditorPage } from './pages/ExamEditor';
import { ExamDetailPage } from './pages/ExamDetail';
import { EvaluatePage } from './pages/Evaluate';
import { StudentsPage, StudentDetailPage } from './pages/Students';
import { UploadPage } from './pages/Upload';
import { ReviewPage } from './pages/Review';
import { ReportPage } from './pages/Report';
import { AnalyticsPage } from './pages/Analytics';
import { SettingsPage } from './pages/Settings';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '◧', end: true },
  { to: '/exams', label: 'Examinations', icon: '▤' },
  { to: '/students', label: 'Students', icon: '◉' },
  { to: '/upload', label: 'Upload sheets', icon: '⇪' },
  { to: '/evaluate', label: 'AI evaluation', icon: '✦' },
  { to: '/analytics', label: 'Class analytics', icon: '▥' },
  { to: '/settings', label: 'Settings & data', icon: '⚙' },
];

function Shell({ children }: { children: ReactNode }) {
  const { profile, user, signOut, config } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">✓</span>
          <span>ScanGrade AI</span>
        </div>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span className="nav-icon" aria-hidden>
                {n.icon}
              </span>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <strong>{profile?.name || user?.name}</strong>
            <span>{profile?.school || user?.email}</span>
          </div>
          <button className="btn btn-ghost btn-block" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </aside>
      <div className="main-col">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen(!open)}>
            ☰
          </button>
          <span className="topbar-title">ScanGrade AI</span>
          {config?.demoEvaluator && <span className="badge badge-amber">Demo mode: evaluations are simulated</span>}
          {config && !config.geminiConfigured && <span className="badge badge-red">Gemini not configured</span>}
        </header>
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <main id="main">{children}</main>
      </div>
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { user, profile, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner label="Starting ScanGrade AI…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (!profile) return <Navigate to="/complete-profile" replace />;
  return <Shell>{children}</Shell>;
}

function Gate() {
  const { configError, loading } = useAuth();
  if (loading) return <div className="center-screen"><Spinner label="Starting ScanGrade AI…" /></div>;
  if (configError)
    return (
      <div className="center-screen">
        <Alert kind="error" title="ScanGrade AI is not configured yet">
          {configError} See README → “Configure Firebase”.
        </Alert>
      </div>
    );
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/complete-profile" element={<CompleteProfilePage />} />
      <Route path="/" element={<Protected><DashboardPage /></Protected>} />
      <Route path="/exams" element={<Protected><ExamsPage /></Protected>} />
      <Route path="/exams/new" element={<Protected><ExamEditorPage /></Protected>} />
      <Route path="/exams/:id" element={<Protected><ExamDetailPage /></Protected>} />
      <Route path="/exams/:id/key" element={<Protected><ExamEditorPage /></Protected>} />
      <Route path="/students" element={<Protected><StudentsPage /></Protected>} />
      <Route path="/students/:id" element={<Protected><StudentDetailPage /></Protected>} />
      <Route path="/upload" element={<Protected><UploadPage /></Protected>} />
      <Route path="/evaluate" element={<Protected><EvaluatePage /></Protected>} />
      <Route path="/review/:id" element={<Protected><ReviewPage /></Protected>} />
      <Route path="/reports/:id" element={<Protected><ReportPage /></Protected>} />
      <Route path="/analytics" element={<Protected><AnalyticsPage /></Protected>} />
      <Route path="/analytics/:examId" element={<Protected><AnalyticsPage /></Protected>} />
      <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Gate />
      </BrowserRouter>
    </AuthProvider>
  );
}
