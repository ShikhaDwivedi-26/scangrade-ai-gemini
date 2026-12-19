import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, errMsg, uploadPage } from '../api';
import { useAuth } from '../auth';
import { Alert, AuthImage, Badge, Button, Card, Empty, Loading, Modal, PageHeader, useAsync } from '../ui';

interface Pending { key: string; file: File; preview: string; progress: number; error?: string; replacePageId?: string }

const ACCEPT = 'image/jpeg,image/png,image/webp';

export function UploadPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { config } = useAuth();
  const examId = params.get('examId') ?? '';
  const studentId = params.get('studentId') ?? '';
  const base = useAsync(async () => {
    const [{ exams }, { students }] = await Promise.all([api('/api/exams'), api('/api/students')]);
    return { exams, students };
  }, []);
  const [sub, setSub] = useState<any>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [existing, setExisting] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [uploading, setUploading] = useState(false);
  const [confirmBox, setConfirmBox] = useState<{ message: string; resolve: (ok: boolean) => void } | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);

  const loadSub = useCallback(async () => {
    setSub(null);
    setSubError(null);
    setNotice(null);
    if (!examId || !studentId) return;
    try {
      const r = await api('/api/submissions', { body: { examId, studentId } });
      setSub(r.submission);
      setExisting(r.existing && r.submission.pages.length > 0);
    } catch (e) {
      setSubError(errMsg(e));
    }
  }, [examId, studentId]);
  useEffect(() => void loadSub(), [loadSub]);

  const refreshSub = async () => setSub((await api(`/api/submissions/${sub.id}`)).submission);

  const ask = (message: string) => new Promise<boolean>((resolve) => setConfirmBox({ message, resolve }));

  function addFiles(files: FileList | null, replacePageId?: string) {
    if (!files?.length) return;
    const maxBytes = (config?.maxUploadMb ?? 10) * 1024 * 1024;
    const next: Pending[] = [];
    for (const f of Array.from(files)) {
      const key = `${f.name}-${f.size}-${Math.random()}`;
      const err = !/^image\/(jpe?g|png|webp)$/i.test(f.type) ? 'Not a JPG, PNG or WebP image.' : f.size > maxBytes ? `Larger than ${config?.maxUploadMb ?? 10} MB.` : undefined;
      next.push({ key, file: f, preview: URL.createObjectURL(f), progress: 0, error: err, replacePageId });
    }
    setPending((p) => [...p, ...next]);
    void runUploads([...next]);
  }

  async function runUploads(items: Pending[]) {
    setUploading(true);
    for (const item of items) {
      if (item.error) continue;
      const query: Record<string, string> = {};
      if (item.replacePageId) query.replacePageId = item.replacePageId;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await uploadPage(sub.id, item.file, query, (pct) => setPending((p) => p.map((x) => (x.key === item.key ? { ...x, progress: pct } : x))));
          setPending((p) => p.filter((x) => x.key !== item.key));
          URL.revokeObjectURL(item.preview);
          break;
        } catch (e) {
          const err = e as ApiError;
          if (err.code === 'duplicate_elsewhere' && (await ask(err.message))) { query.allowDuplicate = '1'; continue; }
          if (err.code === 'approved_confirm' && (await ask(err.message))) { query.confirm = '1'; continue; }
          setPending((p) => p.map((x) => (x.key === item.key ? { ...x, error: err.message } : x)));
          break;
        }
      }
      await refreshSub();
    }
    setUploading(false);
  }

  async function pageAction(fn: (q: string) => Promise<unknown>) {
    try {
      await fn('');
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'approved_confirm' && (await ask(err.message))) await fn('?confirm=1');
      else setNotice(errMsg(e));
    }
    await refreshSub();
  }

  const move = (i: number, d: number) => {
    const ids = sub.pages.map((p: any) => p.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void pageAction((q) => api(`/api/submissions/${sub.id}/pages/order${q}`, { method: 'PUT', body: { pageIds: ids } }));
  };

  return (
    <>
      <PageHeader title="Upload answer sheets" subtitle="Photograph each page of a student’s answer sheet. Several pages per student are fine; put them in order." />
      <Loading loading={base.loading} error={base.error} onRetry={base.reload}>
        {() => {
          const exam = base.data!.exams.find((e: any) => e.id === examId);
          const assigned = exam ? base.data!.students.filter((s: any) => exam.studentIds.includes(s.id)) : [];
          const student = base.data!.students.find((s: any) => s.id === studentId);
          const idx = assigned.findIndex((s: any) => s.id === studentId);
          const nextStudent = idx >= 0 ? assigned[idx + 1] : undefined;
          if (!base.data!.exams.length) return <Card><Empty title="Create an examination first" action={<Link className="btn btn-primary" to="/exams/new">New examination</Link>} /></Card>;
          return (
            <>
              <Card>
                <div className="form grid-2">
                  <label>
                    Examination
                    <select value={examId} onChange={(e) => setParams(e.target.value ? { examId: e.target.value } : {})}>
                      <option value="">Choose an examination…</option>
                      {base.data!.exams.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.batch})</option>)}
                    </select>
                  </label>
                  <label>
                    Student
                    <select value={studentId} disabled={!exam} onChange={(e) => setParams(e.target.value ? { examId, studentId: e.target.value } : { examId })}>
                      <option value="">{exam ? (assigned.length ? 'Choose a student…' : 'No students in this exam') : 'Choose an examination first'}</option>
                      {assigned.map((s: any) => <option key={s.id} value={s.id}>{s.rollNumber}. {s.name}</option>)}
                    </select>
                    {exam && assigned.length === 0 && <span className="hint"><Link to={`/exams/${exam.id}`}>Add students to this examination</Link></span>}
                  </label>
                </div>
              </Card>

              {subError && <Alert kind="error">{subError}</Alert>}
              {notice && <Alert kind="error">{notice}</Alert>}

              {sub && student && (
                <Card
                  title={<>{student.name} <span className="muted">· Roll {student.rollNumber}</span> <Badge status={sub.status} /></>}
                  actions={
                    <>
                      {nextStudent && <Link className="btn btn-ghost" to={`/upload?examId=${examId}&studentId=${nextStudent.id}`}>Next student →</Link>}
                      <Button
                        disabled={!sub.pages.length || uploading || sub.status === 'approved' || !config?.geminiConfigured}
                        busy={evaluating}
                        onClick={async () => {
                          setEvaluating(true);
                          setNotice(null);
                          try {
                            await api(`/api/submissions/${sub.id}/evaluate`, { body: {} });
                            nav(`/review/${sub.id}`);
                          } catch (e) {
                            setNotice(errMsg(e));
                            setEvaluating(false);
                            await refreshSub();
                          }
                        }}
                      >
                        {evaluating ? 'Gemini is reading the sheet…' : 'Evaluate with Gemini'}
                      </Button>
                    </>
                  }
                >
                  {existing && (
                    <Alert kind="warn" title="This student already has an answer sheet for this exam">
                      New photos are added as extra pages. To swap a page, use “Replace” on it. {sub.status === 'approved' && 'Marks are approved; changing pages reopens the review.'}
                    </Alert>
                  )}
                  {evaluating && <Alert kind="info">Reading {sub.pages.length} page(s) and marking against your rubric. This usually takes 20–60 seconds; please keep this page open.</Alert>}
                  <div
                    className="dropzone"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
                  >
                    <p><strong>Drop page photos here</strong> or</p>
                    <div className="row gap center">
                      <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={uploading && false}>Choose images</Button>
                      <label className="btn btn-ghost">
                        Take photo
                        <input type="file" accept={ACCEPT} capture="environment" hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                      </label>
                    </div>
                    <p className="muted small">JPG, PNG or WebP · up to {config?.maxUploadMb ?? 10} MB each · up to {config?.maxPages ?? 12} pages · flat page, good light, whole page in frame</p>
                    <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                    <input ref={replaceInput} type="file" accept={ACCEPT} hidden onChange={(e) => { addFiles(e.target.files, replaceTarget.current ?? undefined); e.target.value = ''; }} />
                  </div>

                  {pending.length > 0 && (
                    <div className="pending-list">
                      {pending.map((p) => (
                        <div key={p.key} className="pending-item">
                          <img src={p.preview} alt="" />
                          <div className="grow">
                            <div className="small">{p.file.name}{p.replacePageId && ' (replacement)'}</div>
                            {p.error ? <div className="text-red small">{p.error}</div> : <div className="progress"><div style={{ width: `${p.progress}%` }} /></div>}
                          </div>
                          {p.error && <button className="icon-btn" aria-label="Dismiss" onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}>×</button>}
                        </div>
                      ))}
                    </div>
                  )}

                  {sub.pages.length > 0 && (
                    <div className="page-grid">
                      {sub.pages.map((p: any, i: number) => (
                        <figure key={p.id} className="page-card">
                          <AuthImage submissionId={sub.id} pageId={p.id} alt={`Page ${i + 1}`} className="page-thumb" />
                          <figcaption>
                            <div className="row between"><strong>Page {i + 1}</strong><span className="muted small">{p.width}×{p.height}</span></div>
                            {p.quality.warnings.length === 0 ? (
                              <span className="badge badge-green">Photo looks usable</span>
                            ) : (
                              <ul className="warn-list">
                                {p.quality.warnings.map((w: any, j: number) => <li key={j}>⚠ {w.message}{w.source === 'gemini' && <span className="muted"> (Gemini)</span>}</li>)}
                              </ul>
                            )}
                            <div className="row gap wrap">
                              <button className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move earlier">←</button>
                              <button className="btn btn-ghost btn-sm" disabled={i === sub.pages.length - 1} onClick={() => move(i, 1)} aria-label="Move later">→</button>
                              <button className="btn btn-ghost btn-sm" onClick={() => { replaceTarget.current = p.id; replaceInput.current?.click(); }}>Replace</button>
                              <button className="btn btn-ghost btn-sm text-red" onClick={() => confirm(`Remove page ${i + 1}?`) && pageAction((q) => api(`/api/submissions/${sub.id}/pages/${p.id}${q}`, { method: 'DELETE' }))}>Remove</button>
                            </div>
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                  {sub.pages.some((p: any) => p.quality.warnings.length) && (
                    <p className="muted small">Warnings are advice, not rejections: you can still evaluate. Retaking unclear photos gives Gemini a better chance of reading the handwriting.</p>
                  )}
                </Card>
              )}
              {confirmBox && (
                <Modal
                  title="Please confirm"
                  onClose={() => { confirmBox.resolve(false); setConfirmBox(null); }}
                  footer={
                    <>
                      <Button variant="ghost" onClick={() => { confirmBox.resolve(false); setConfirmBox(null); }}>Cancel</Button>
                      <Button onClick={() => { confirmBox.resolve(true); setConfirmBox(null); }}>Continue</Button>
                    </>
                  }
                >
                  <p>{confirmBox.message}</p>
                </Modal>
              )}
            </>
          );
        }}
      </Loading>
    </>
  );
}
