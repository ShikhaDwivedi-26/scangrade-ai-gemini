import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, Button, Card, Empty, Loading, Modal, PageHeader, fmt, fmtDay, useAsync } from '../ui';

export function ExamDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { config } = useAuth();
  const { data, error, loading, reload, setData } = useAsync(async () => {
    const [{ exam }, { students }, { submissions }] = await Promise.all([api(`/api/exams/${id}`), api('/api/students'), api(`/api/submissions?examId=${id}`)]);
    return { exam, students, submissions };
  }, [id]);
  const [rowState, setRowState] = useState<Record<string, { busy?: boolean; error?: string; note?: string }>>({});
  const [batchRun, setBatchRun] = useState<{ done: number; total: number } | null>(null);
  const [showStudents, setShowStudents] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function evaluate(subId: string) {
    setRowState((s) => ({ ...s, [subId]: { busy: true } }));
    try {
      const r = await api(`/api/submissions/${subId}/evaluate`, { body: {} });
      setRowState((s) => ({ ...s, [subId]: { note: r.reused ? 'Already evaluated' : 'Evaluated' } }));
    } catch (e) {
      setRowState((s) => ({ ...s, [subId]: { error: errMsg(e) } }));
    }
  }

  async function evaluateAll(ids: string[]) {
    setBatchRun({ done: 0, total: ids.length });
    // Two at a time keeps things quick without hitting rate limits.
    const queue = [...ids];
    let done = 0;
    await Promise.all(
      [0, 1].map(async () => {
        while (queue.length) {
          const sid = queue.shift()!;
          await evaluate(sid);
          done++;
          setBatchRun({ done, total: ids.length });
        }
      }),
    );
    setBatchRun(null);
    reload(true);
  }

  return (
    <Loading loading={loading} error={error} onRetry={reload}>
      {() => {
        const { exam, students, submissions } = data;
        const byStudent = new Map(submissions.map((s: any) => [s.studentId, s]));
        const assigned = students.filter((s: any) => exam.studentIds.includes(s.id));
        const maxTotal = exam.questions.reduce((s: number, q: any) => s + q.maxMarks, 0);
        const ready = submissions.filter((s: any) => s.pages.length > 0 && (s.status === 'draft' || s.status === 'failed')).map((s: any) => s.id);
        return (
          <>
            <PageHeader
              back={{ to: '/exams', label: 'Examinations' }}
              title={exam.name}
              subtitle={`${exam.subject} · ${exam.batch} · ${fmtDay(exam.date)} · ${exam.questions.length} questions · ${maxTotal} marks`}
              actions={
                <>
                  <Link className="btn btn-ghost" to={`/exams/${exam.id}/key`}>Answer key</Link>
                  <Link className="btn btn-ghost" to={`/analytics/${exam.id}`}>Class analytics</Link>
                  <Link className="btn btn-primary" to={`/upload?examId=${exam.id}`}>Upload sheets</Link>
                </>
              }
            />
            {!config?.geminiConfigured && <Alert kind="error" title="Gemini is not configured">Set GEMINI_API_KEY on the server to run evaluations. Uploads and reviews still work.</Alert>}
            {exam.questions.length === 0 && (
              <Alert kind="warn" title="No questions yet">
                Add questions and the marking scheme before evaluating. <Link to={`/exams/${exam.id}/key`}>Open the answer key</Link>
              </Alert>
            )}
            <Card
              title={`AI evaluation · ${assigned.length} students`}
              actions={
                <>
                  <Button variant="ghost" onClick={() => setShowStudents(true)}>Manage students</Button>
                  <Button disabled={!ready.length || !!batchRun || !config?.geminiConfigured || exam.questions.length === 0} busy={!!batchRun} onClick={() => evaluateAll(ready)}>
                    {batchRun ? `Evaluating ${batchRun.done}/${batchRun.total}…` : `Evaluate all ready (${ready.length})`}
                  </Button>
                </>
              }
            >
              {assigned.length === 0 ? (
                <Empty title="No students in this examination" action={<div className="row gap center"><Link className="btn btn-primary" to="/students">Add students</Link><Button variant="secondary" onClick={() => setShowStudents(true)}>Choose students</Button></div>}>
                  Students whose class/batch is “{exam.batch}” are added automatically.
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Roll</th><th>Student</th><th>Pages</th><th>Status</th><th>AI suggested</th><th>Approved</th><th /></tr>
                    </thead>
                    <tbody>
                      {assigned.map((st: any) => {
                        const sub: any = byStudent.get(st.id);
                        const rs = sub ? rowState[sub.id] : undefined;
                        const canEval = sub && sub.pages.length > 0 && sub.status !== 'approved' && sub.status !== 'evaluating';
                        return (
                          <tr key={st.id}>
                            <td>{st.rollNumber}</td>
                            <td><Link to={`/students/${st.id}`}>{st.name}</Link></td>
                            <td>{sub?.pages.length ?? 0}{sub?.pages.some((p: any) => p.quality.warnings.length) && <span className="badge badge-amber" title="Photo quality warnings">!</span>}</td>
                            <td>
                              <Badge status={sub ? (rs?.busy ? 'evaluating' : sub.status) : 'not_submitted'} />
                              {sub?.summary?.flagged > 0 && sub.status !== 'approved' && <span className="muted small"> {sub.summary.flagged} flagged</span>}
                              {sub?.summary?.demo && <span className="badge badge-amber">DEMO</span>}
                              {(rs?.error || (sub?.status === 'failed' && sub.lastError)) && <div className="text-red small">{rs?.error ?? sub.lastError}</div>}
                              {rs?.note && <div className="muted small">{rs.note}</div>}
                            </td>
                            <td>{sub?.summary ? `${fmt(sub.summary.aiTotal)} / ${maxTotal}` : '—'}</td>
                            <td>{sub?.summary?.approvedTotal != null ? <strong>{fmt(sub.summary.approvedTotal)} / {maxTotal}</strong> : '—'}</td>
                            <td className="row gap nowrap end">
                              <Link className="btn btn-ghost btn-sm" to={`/upload?examId=${exam.id}&studentId=${st.id}`}>{sub?.pages.length ? 'Pages' : 'Upload'}</Link>
                              {canEval && (
                                <Button variant={sub.summary ? 'ghost' : 'secondary'} className="btn btn-secondary btn-sm" busy={rs?.busy} disabled={!config?.geminiConfigured || exam.questions.length === 0} onClick={async () => { await evaluate(sub.id); reload(true); }}>
                                  {sub.summary ? 'Re-run' : 'Evaluate'}
                                </Button>
                              )}
                              {sub?.summary && <Link className="btn btn-primary btn-sm" to={`/review/${sub.id}`}>{sub.status === 'approved' ? 'View' : 'Review'}</Link>}
                              {sub?.status === 'approved' && <Link className="btn btn-ghost btn-sm" to={`/reports/${sub.id}`}>Report</Link>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <div className="row end">
              <Button
                variant="danger"
                busy={deleting}
                onClick={async () => {
                  if (!confirm(`Delete “${exam.name}” with all its answer sheets, AI evaluations and approved marks? This cannot be undone.`)) return;
                  setDeleting(true);
                  try {
                    await api(`/api/exams/${exam.id}`, { method: 'DELETE' });
                    nav('/exams');
                  } catch (e) {
                    alert(errMsg(e));
                    setDeleting(false);
                  }
                }}
              >
                Delete examination
              </Button>
            </div>
            {showStudents && (
              <StudentPicker
                exam={exam}
                students={students}
                onClose={() => setShowStudents(false)}
                onSaved={(ids) => {
                  setData({ ...data, exam: { ...exam, studentIds: ids } });
                  setShowStudents(false);
                }}
              />
            )}
          </>
        );
      }}
    </Loading>
  );
}

function StudentPicker({ exam, students, onClose, onSaved }: { exam: any; students: any[]; onClose: () => void; onSaved: (ids: string[]) => void }) {
  const [sel, setSel] = useState<Set<string>>(new Set(exam.studentIds));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const batches = [...new Set(students.map((s) => s.batch))];
  return (
    <Modal
      title="Students in this examination"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api(`/api/exams/${exam.id}/students`, { method: 'PUT', body: { studentIds: [...sel] } });
                onSaved(r.studentIds);
              } catch (e) {
                setError(errMsg(e));
                setBusy(false);
              }
            }}
          >
            Save ({sel.size})
          </Button>
        </>
      }
    >
      {error && <Alert kind="error">{error}</Alert>}
      {students.length === 0 && <p className="muted">No students yet. <Link to="/students">Add students</Link> first.</p>}
      {batches.map((b) => {
        const list = students.filter((s) => s.batch === b);
        const allOn = list.every((s) => sel.has(s.id));
        return (
          <div key={b} className="picker-group">
            <label className="check">
              <input type="checkbox" checked={allOn} onChange={() => { const n = new Set(sel); list.forEach((s) => (allOn ? n.delete(s.id) : n.add(s.id))); setSel(n); }} />
              <strong>{b}</strong> <span className="muted">({list.length})</span>
            </label>
            <div className="picker-list">
              {list.map((s) => (
                <label className="check" key={s.id}>
                  <input type="checkbox" checked={sel.has(s.id)} onChange={() => { const n = new Set(sel); n.has(s.id) ? n.delete(s.id) : n.add(s.id); setSel(n); }} />
                  {s.rollNumber}. {s.name}
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </Modal>
  );
}
