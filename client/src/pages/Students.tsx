import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../api';
import { Alert, Badge, Button, Card, Empty, Loading, Modal, PageHeader, fmt, fmtDay, useAsync } from '../ui';

function StudentForm({ initial, onSubmit, submitLabel }: { initial?: { name: string; rollNumber: string; batch: string }; onSubmit: (v: { name: string; rollNumber: string; batch: string }) => Promise<void>; submitLabel: string }) {
  const [v, setV] = useState(initial ?? { name: '', rollNumber: '', batch: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ name: v.name.trim(), rollNumber: v.rollNumber.trim(), batch: v.batch.trim() });
      if (!initial) setV({ name: '', rollNumber: '', batch: v.batch });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="form grid-4 align-end" onSubmit={submit}>
      {error && <div className="span-4"><Alert kind="error">{error}</Alert></div>}
      <label className="span-2">Student name<input required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
      <label>Roll number / ID<input required value={v.rollNumber} onChange={(e) => setV({ ...v, rollNumber: e.target.value })} /></label>
      <label>Class / batch<input required value={v.batch} placeholder="e.g. 8-A" onChange={(e) => setV({ ...v, batch: e.target.value })} /></label>
      <div className="span-4 row end"><Button type="submit" busy={busy}>{submitLabel}</Button></div>
    </form>
  );
}

export function StudentsPage() {
  const { data, error, loading, reload } = useAsync(() => api('/api/students'), []);
  const [filter, setFilter] = useState('');
  const [bulk, setBulk] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Students" subtitle="Class lists, roll numbers and each student’s history." actions={<Button variant="secondary" onClick={() => setBulk(true)}>Add a class list</Button>} />
      {notice && <Alert kind="success">{notice}</Alert>}
      <Card title="Add a student">
        <StudentForm submitLabel="Add student" onSubmit={async (v) => { await api('/api/students', { body: v }); setNotice(`${v.name} added to ${v.batch}.`); reload(true); }} />
      </Card>
      <Loading loading={loading} error={error} onRetry={reload}>
        {() => {
          const batches = [...new Set<string>(data.students.map((s: any) => s.batch))];
          const list = data.students.filter((s: any) => !filter || s.batch === filter);
          return (
            <Card
              title={`All students (${data.students.length})`}
              actions={
                batches.length > 1 && (
                  <select aria-label="Filter by batch" value={filter} onChange={(e) => setFilter(e.target.value)}>
                    <option value="">All batches</option>
                    {batches.map((b) => <option key={b}>{b}</option>)}
                  </select>
                )
              }
            >
              {data.students.length === 0 ? (
                <Empty title="No students yet">Add students one by one above, or paste a whole class list.</Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Roll</th><th>Name</th><th>Batch</th><th /></tr></thead>
                    <tbody>
                      {list.map((s: any) => (
                        <tr key={s.id}>
                          <td>{s.rollNumber}</td>
                          <td><Link to={`/students/${s.id}`}>{s.name}</Link></td>
                          <td>{s.batch}</td>
                          <td className="row gap end nowrap">
                            <Link className="btn btn-ghost btn-sm" to={`/students/${s.id}`}>History</Link>
                            <Button variant="ghost" className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>Edit</Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          );
        }}
      </Loading>
      {editing && (
        <Modal title={`Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <StudentForm initial={editing} submitLabel="Save changes" onSubmit={async (v) => { await api(`/api/students/${editing.id}`, { method: 'PUT', body: v }); setEditing(null); reload(true); }} />
        </Modal>
      )}
      {bulk && <BulkAdd onClose={() => setBulk(false)} onDone={(msg) => { setBulk(false); setNotice(msg); reload(true); }} />}
    </>
  );
}

function BulkAdd({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [batch, setBatch] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.split(/[,\t]/).map((p) => p.trim());
      return parts.length >= 2 ? { rollNumber: parts[0], name: parts.slice(1).join(' ') } : { rollNumber: '', name: l };
    });
  const invalid = rows.filter((r) => !r.rollNumber || !r.name);
  return (
    <Modal
      title="Add a class list"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            busy={busy}
            disabled={!batch.trim() || rows.length === 0 || invalid.length > 0}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api('/api/students/bulk', { body: { students: rows.map((x) => ({ ...x, batch: batch.trim() })) } });
                onDone(`${r.created.length} students added to ${batch}.${r.skipped.length ? ` ${r.skipped.length} skipped: ${r.skipped.map((s: any) => s.reason).join(' ')}` : ''}`);
              } catch (e) {
                setError(errMsg(e));
                setBusy(false);
              }
            }}
          >
            Add {rows.length} students
          </Button>
        </>
      }
    >
      {error && <Alert kind="error">{error}</Alert>}
      <div className="form">
        <label>Class / batch<input value={batch} placeholder="e.g. 8-A" onChange={(e) => setBatch(e.target.value)} /></label>
        <label>
          One student per line: roll number, name
          <textarea rows={8} className="mono" placeholder={'1, Aarav Sharma\n2, Diya Patel\n3, कबीर सिंह'} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {invalid.length > 0 && <Alert kind="warn">{invalid.length} line(s) need both a roll number and a name, separated by a comma.</Alert>}
      </div>
    </Modal>
  );
}

export function StudentDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error, loading, reload } = useAsync(() => api(`/api/students/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  return (
    <Loading loading={loading} error={error} onRetry={reload}>
      {() => (
        <>
          <PageHeader
            back={{ to: '/students', label: 'Students' }}
            title={data.student.name}
            subtitle={`Roll ${data.student.rollNumber} · ${data.student.batch}`}
            actions={
              <>
                <Button variant="ghost" onClick={() => setEditing(true)}>Edit details</Button>
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (!confirm(`Delete ${data.student.name}, their uploaded answer sheets, evaluations and marks? This cannot be undone.`)) return;
                    try {
                      await api(`/api/students/${id}`, { method: 'DELETE' });
                      nav('/students');
                    } catch (e) {
                      alert(errMsg(e));
                    }
                  }}
                >
                  Delete student
                </Button>
              </>
            }
          />
          <Card title="Examination history">
            {data.history.length === 0 ? (
              <Empty title="No examinations yet">This student is not part of any examination.</Empty>
            ) : (
              <table className="table">
                <thead><tr><th>Examination</th><th>Date</th><th>Status</th><th>Approved marks</th><th /></tr></thead>
                <tbody>
                  {data.history.map((h: any) => (
                    <tr key={h.examId}>
                      <td><Link to={`/exams/${h.examId}`}>{h.examName}</Link><div className="muted small">{h.subject}</div></td>
                      <td>{fmtDay(h.date)}</td>
                      <td><Badge status={h.status} /></td>
                      <td>{h.approvedMarks !== null ? `${fmt(h.approvedMarks)} / ${h.maxTotal} (${fmt((100 * h.approvedMarks) / (h.maxTotal || 1))}%)` : '—'}</td>
                      <td className="row gap end nowrap">
                        {!h.submissionId && <Link className="btn btn-ghost btn-sm" to={`/upload?examId=${h.examId}&studentId=${data.student.id}`}>Upload</Link>}
                        {h.submissionId && h.status !== 'draft' && <Link className="btn btn-secondary btn-sm" to={`/review/${h.submissionId}`}>Review</Link>}
                        {h.status === 'approved' && <Link className="btn btn-ghost btn-sm" to={`/reports/${h.submissionId}`}>Report</Link>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {editing && (
            <Modal title="Edit student" onClose={() => setEditing(false)}>
              <StudentForm initial={data.student} submitLabel="Save changes" onSubmit={async (v) => { await api(`/api/students/${id}`, { method: 'PUT', body: v }); setEditing(false); reload(true); }} />
            </Modal>
          )}
        </>
      )}
    </Loading>
  );
}
