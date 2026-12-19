import { useState } from 'react';
import { api, downloadFile, errMsg } from '../api';
import { useAuth } from '../auth';
import { Alert, Button, Card, Loading, Modal, PageHeader, Stat, useAsync } from '../ui';

export function SettingsPage() {
  const { profile, refreshProfile, signOut, config } = useAuth();
  const me = useAsync(() => api('/api/me'), []);
  const usage = useAsync(() => api('/api/usage'), []);
  const [form, setForm] = useState({
    name: profile?.name ?? '',
    school: profile?.school ?? '',
    retentionDays: profile?.settings.retentionDays ?? 365,
    supportThresholdPct: profile?.settings.supportThresholdPct ?? 40,
  });
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typed, setTyped] = useState('');

  async function run(name: string, fn: () => Promise<string | void>) {
    setBusy(name);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ kind: 'success', text });
    } catch (e) {
      setMsg({ kind: 'error', text: errMsg(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Settings & data management" subtitle="Your profile, privacy controls, usage and data export." />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid-2">
        <Card title="Profile & preferences">
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              run('save', async () => {
                await api('/api/me/settings', { method: 'PUT', body: { ...form, retentionDays: Number(form.retentionDays), supportThresholdPct: Number(form.supportThresholdPct) } });
                await refreshProfile();
                return 'Settings saved.';
              });
            }}
          >
            <label>Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>School or institute<input value={form.school} onChange={(e) => setForm({ ...form, school: e.target.value })} /></label>
            <label>
              Keep answer-sheet images for (days)
              <input type="number" min={7} max={3650} value={form.retentionDays} onChange={(e) => setForm({ ...form, retentionDays: Number(e.target.value) })} />
              <span className="hint">After this, “Apply retention now” deletes the photos. Approved marks and feedback are kept.</span>
            </label>
            <label>
              Flag students needing support below (%)
              <input type="number" min={0} max={100} value={form.supportThresholdPct} onChange={(e) => setForm({ ...form, supportThresholdPct: Number(e.target.value) })} />
            </label>
            <div className="row end"><Button type="submit" busy={busy === 'save'}>Save settings</Button></div>
          </form>
        </Card>
        <Card title="Gemini usage">
          <Loading loading={me.loading} error={me.error} onRetry={me.reload}>
            {() => (
              <>
                <div className="stats-grid stats-2">
                  <Stat label="Evaluations today" value={`${me.data.usage.evaluations} / ${me.data.limits.dailyEvaluations}`} hint="daily limit protects your API budget" />
                  <Stat label="Tokens today" value={(me.data.usage.inputTokens + me.data.usage.outputTokens).toLocaleString('en-IN')} hint={`${me.data.usage.failedEvaluations} failed attempts`} />
                </div>
                <p className="small muted">
                  Model: <strong>{me.data.evaluatorModel ?? 'not configured'}</strong>{me.data.demoEvaluator && ' (simulated demo)'}. Answer-sheet images are sent to Gemini from the server only, with request logging turned off (store=false). The API key never reaches the browser.
                </p>
              </>
            )}
          </Loading>
          <Loading loading={usage.loading} error={usage.error}>
            {() =>
              usage.data.days.length > 0 && (
                <table className="table small">
                  <thead><tr><th>Date (UTC)</th><th>Evaluations</th><th>Failed</th><th>Input tokens</th><th>Output tokens</th></tr></thead>
                  <tbody>
                    {usage.data.days.map((d: any) => <tr key={d.id}><td>{d.date}</td><td>{d.evaluations}</td><td>{d.failedEvaluations}</td><td>{d.inputTokens.toLocaleString('en-IN')}</td><td>{d.outputTokens.toLocaleString('en-IN')}</td></tr>)}
                  </tbody>
                </table>
              )
            }
          </Loading>
        </Card>
      </div>
      <Card title="Your data">
        <div className="data-actions">
          <div>
            <h3>Export</h3>
            <p className="muted small">Download all your examinations, students, AI evaluations, approved marks and audit history as JSON (images not included).</p>
            <Button variant="secondary" busy={busy === 'export'} onClick={() => run('export', async () => { await downloadFile('/api/export', `scangrade-export-${new Date().toISOString().slice(0, 10)}.json`); return 'Export downloaded.'; })}>Export my data</Button>
          </div>
          <div>
            <h3>Apply retention</h3>
            <p className="muted small">Delete answer-sheet photos older than {profile?.settings.retentionDays ?? 365} days. Marks, feedback and reports stay.</p>
            <Button variant="secondary" busy={busy === 'retention'} onClick={() => confirm('Delete old answer-sheet images now?') && run('retention', async () => { const r = await api('/api/retention/apply', { body: {} }); return `${r.imagesDeleted} image(s) deleted.`; })}>Apply retention now</Button>
          </div>
          <div>
            <h3>Delete everything</h3>
            <p className="muted small">Permanently delete your examinations, students, images, evaluations and marks{config?.mode === 'firebase' ? '. Your sign-in account itself remains' : ''}.</p>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete all my data</Button>
          </div>
        </div>
      </Card>
      <Card title="Account">
        <div className="row between">
          <span className="muted">Signed in as {profile?.email}</span>
          <Button variant="ghost" onClick={() => signOut()}>Sign out</Button>
        </div>
      </Card>
      {confirmDelete && (
        <Modal
          title="Delete all your data?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button
                variant="danger"
                disabled={typed !== 'DELETE'}
                busy={busy === 'delete'}
                onClick={() =>
                  run('delete', async () => {
                    await api('/api/me/data', { method: 'DELETE', body: { confirm: 'DELETE' } });
                    await signOut();
                  })
                }
              >
                Permanently delete
              </Button>
            </>
          }
        >
          <p>This permanently deletes every examination, student, answer-sheet image, AI evaluation, approved mark and audit entry in your account. It cannot be undone. Consider exporting first.</p>
          <label className="form">Type DELETE to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        </Modal>
      )}
    </>
  );
}
