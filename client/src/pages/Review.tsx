import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, api, errMsg } from '../api';
import { useAuth } from '../auth';
import { ACTION_LABELS, Alert, AuthImage, Badge, Button, Card, Loading, Modal, PageHeader, fmt, fmtDate, useAsync } from '../ui';

export function ReviewPage() {
  const { id } = useParams();
  const { config } = useAuth();
  const { data, error, loading, reload, setData } = useAsync(() => api(`/api/review/${id}`), [id]);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'warn'; text: string; details?: string[] } | null>(null);
  const [reeval, setReeval] = useState<{ numbers: number[] | null } | null>(null);

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      const err = e as ApiError;
      setMsg({ kind: 'error', text: err.message, details: err.details });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Loading loading={loading} error={error} onRetry={reload}>
      {() => {
        const { submission: sub, exam, student, result } = data;
        const approved = result?.status === 'approved';
        const total = result ? result.questions.reduce((s: number, q: any) => s + (q.teacherMarks ?? (q.decision === 'rejected' ? 0 : q.ai.suggestedMarks ?? 0)), 0) : 0;
        const aiTotal = result ? result.questions.reduce((s: number, q: any) => s + (q.ai.suggestedMarks ?? 0), 0) : 0;
        const currentPage = sub.pages[Math.min(page, sub.pages.length - 1)];
        return (
          <>
            <PageHeader
              back={{ to: `/exams/${exam.id}`, label: exam.name }}
              title={<>Teacher review · {student?.name ?? 'Student'} <Badge status={approved ? 'approved' : sub.status} /></>}
              subtitle={`Roll ${student?.rollNumber ?? '—'} · ${exam.name} · ${exam.subject}`}
              actions={
                result && (
                  <>
                    {!approved && (
                      <Button variant="ghost" disabled={!!busy || !config?.geminiConfigured} onClick={() => setReeval({ numbers: null })}>
                        Re-evaluate all
                      </Button>
                    )}
                    {approved ? (
                      <>
                        <Button variant="ghost" busy={busy === 'reopen'} onClick={() => confirm('Reopen this review? The approved marks will be removed from reports and analytics until you approve again.') && act('reopen', async () => { await api(`/api/results/${sub.id}/reopen`, { body: {} }); await reload(true); })}>
                          Reopen review
                        </Button>
                        <Link className="btn btn-primary" to={`/reports/${sub.id}`}>Student report</Link>
                      </>
                    ) : (
                      <Button
                        busy={busy === 'approve'}
                        disabled={!!busy}
                        onClick={() =>
                          act('approve', async () => {
                            await api(`/api/results/${sub.id}/approve`, { body: {} });
                            await reload(true);
                            setMsg({ kind: 'success', text: 'Marks approved. They now count in the student report and class analytics.' });
                          })
                        }
                      >
                        Approve final marks ({fmt(total)} / {result.maxTotal})
                      </Button>
                    )}
                  </>
                )
              }
            />
            {msg && (
              <Alert kind={msg.kind} title={msg.text}>
                {msg.details && <ul>{msg.details.map((d) => <li key={d}>{d}</li>)}</ul>}
              </Alert>
            )}
            {!result && (
              <Alert kind="warn" title="Not evaluated yet">
                {sub.lastError ? `Last attempt failed: ${sub.lastError}` : 'Run the Gemini evaluation first.'} <Link to={`/upload?examId=${exam.id}&studentId=${sub.studentId}`}>Go to upload &amp; evaluate</Link>
              </Alert>
            )}
            {result?.demo && <Alert kind="warn" title="DEMO evaluation">These suggestions are simulated placeholders (no Gemini key configured). They do not reflect the student’s handwriting.</Alert>}
            {data.examChangedSinceEvaluation && !approved && <Alert kind="warn" title="The answer key changed after this evaluation">Re-evaluate so the suggestions match the current marking scheme.</Alert>}
            {sub.lastError && result && <Alert kind="error" title="The latest re-evaluation failed">{sub.lastError} Your earlier evaluation below is unchanged.</Alert>}
            {result && !approved && data.approvalProblems.length > 0 && (
              <Alert kind="info" title={`Before approving: ${data.approvalProblems.length} item(s) need your attention`}>
                <ul>{data.approvalProblems.slice(0, 8).map((p: string) => <li key={p}>{p}</li>)}</ul>
              </Alert>
            )}
            {result?.mappingNotes?.length > 0 && <Alert kind="warn" title="Question mapping">{result.mappingNotes.map((n: string) => <div key={n}>{n}</div>)}</Alert>}
            {result?.unmappedContent?.length > 0 && (
              <Alert kind="warn" title="Content Gemini could not assign to a question">
                {result.unmappedContent.map((u: any, i: number) => (
                  <div key={i} className="unmapped"><span className="muted small">Page {u.pageIndex || '?'}{u.possibleQuestionNumber ? ` · maybe Q${u.possibleQuestionNumber}` : ''}:</span> <span className="handwriting">{u.text}</span></div>
                ))}
                <div className="small muted">If this belongs to a question, paste it into that question’s transcription and re-evaluate the question.</div>
              </Alert>
            )}

            <div className="review-layout">
              <div className="review-images">
                <Card title={`Answer sheet · page ${Math.min(page, sub.pages.length - 1) + 1} of ${sub.pages.length}`} actions={<button className="btn btn-ghost btn-sm" onClick={() => setZoom(true)} disabled={!currentPage}>Enlarge</button>}>
                  {sub.pages.length === 0 ? (
                    <p className="muted">Images were removed by the retention policy. Marks and feedback are kept.</p>
                  ) : (
                    <>
                      <div className="page-tabs">
                        {sub.pages.map((p: any, i: number) => (
                          <button key={p.id} className={i === page ? 'active' : ''} onClick={() => setPage(i)}>
                            {i + 1}{p.quality.warnings.length > 0 && ' ⚠'}
                          </button>
                        ))}
                      </div>
                      <AuthImage submissionId={sub.id} pageId={currentPage.id} alt={`Answer sheet page ${page + 1}`} className="sheet-img" onClick={() => setZoom(true)} />
                      {currentPage.quality.warnings.length > 0 && (
                        <ul className="warn-list">{currentPage.quality.warnings.map((w: any, j: number) => <li key={j}>⚠ {w.message}</li>)}</ul>
                      )}
                    </>
                  )}
                </Card>
              </div>
              <div className="review-questions">
                {result && (
                  <div className="totals-bar">
                    <div><span className="muted small">AI suggested</span><strong>{fmt(aiTotal)} / {result.maxTotal}</strong></div>
                    <div><span className="muted small">{approved ? 'Approved' : 'Current total'}</span><strong>{fmt(approved ? result.totalApproved : total)} / {result.maxTotal}</strong></div>
                    <div><span className="muted small">Flagged</span><strong>{result.questions.filter((q: any) => q.ai.needsTeacherReview).length}</strong></div>
                  </div>
                )}
                {result?.questions.map((q: any) => (
                  <QuestionReview
                    key={q.number + q.evaluationId}
                    q={q}
                    examQ={exam.questions.find((x: any) => x.id === q.questionId)}
                    locked={approved}
                    subId={sub.id}
                    onPage={(p) => setPage(p - 1)}
                    onSaved={(nq) => setData({ ...data, result: { ...result, questions: result.questions.map((x: any) => (x.number === nq.number ? nq : x)) } })}
                    onChanged={() => reload(true)}
                    onReevaluate={() => setReeval({ numbers: [q.number] })}
                    canReevaluate={Boolean(config?.geminiConfigured)}
                  />
                ))}
                {result && (
                  <Card title="Overall feedback from Gemini">
                    <p>{result.overallFeedback || <span className="muted">None</span>}</p>
                  </Card>
                )}
              </div>
            </div>

            <div className="grid-2">
              <Card title="Evaluation history">
                {data.evaluations.length === 0 ? <p className="muted">No evaluations yet.</p> : (
                  <table className="table small">
                    <thead><tr><th>When</th><th>Scope</th><th>Result</th><th>Model</th></tr></thead>
                    <tbody>
                      {data.evaluations.map((e: any) => (
                        <tr key={e.id}>
                          <td>{fmtDate(e.createdAt)}</td>
                          <td>{e.scopeQuestionNumbers ? `Q${e.scopeQuestionNumbers.join(', Q')}` : 'All'}{e.teacherHint && <div className="muted">Hint: {e.teacherHint}</div>}</td>
                          <td>{e.status === 'succeeded' ? <>{e.suggested?.map((s: any) => `Q${s.q}: ${s.marks ?? '?'}`).join(' · ')}</> : <span className="text-red">{e.error}</span>}</td>
                          <td className="muted">{e.demo ? 'DEMO' : e.model}<div>{Math.round(e.durationMs / 100) / 10}s · {e.attempts} try</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
              <Card title="Audit history">
                <ul className="activity">
                  {data.audit.map((a: any) => (
                    <li key={a.id}>
                      <span className="dot" />
                      <div>
                        <strong>{ACTION_LABELS[a.action] ?? a.action}</strong>{a.questionNumber && ` · Q${a.questionNumber}`}
                        {a.note && <div className="small">{a.note}</div>}
                        {a.before && a.after && a.action !== 'result_approved' && (
                          <div className="small muted diff">
                            {Object.keys(a.after).map((k) => <div key={k}>{k}: <s>{short(a.before[k])}</s> → {short(a.after[k])}</div>)}
                          </div>
                        )}
                        <div className="muted small">{fmtDate(a.at)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>

            {zoom && currentPage && (
              <Modal title={`Page ${page + 1}`} onClose={() => setZoom(false)} wide>
                <AuthImage submissionId={sub.id} pageId={currentPage.id} alt={`Answer sheet page ${page + 1}`} className="sheet-img-full" />
              </Modal>
            )}
            {reeval && (
              <ReevaluateModal
                numbers={reeval.numbers}
                result={result}
                onClose={() => setReeval(null)}
                onRun={(hint, corrections) =>
                  act('reeval', async () => {
                    setReeval(null);
                    await api(`/api/submissions/${sub.id}/evaluate`, { body: { force: true, teacherHint: hint || undefined, questionNumbers: reeval.numbers ?? undefined, corrections } });
                    await reload(true);
                    setMsg({ kind: 'success', text: 'Re-evaluation finished. The previous AI suggestion is kept in the evaluation history.' });
                  })
                }
              />
            )}
            {busy === 'reeval' && <div className="overlay"><div className="overlay-box"><span className="spinner" /> Gemini is re-reading the sheet…</div></div>}
          </>
        );
      }}
    </Loading>
  );
}

const short = (v: unknown) => {
  const s = v === null || v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 80 ? s.slice(0, 80) + '…' : s;
};

function QuestionReview({ q, examQ, locked, subId, onSaved, onChanged, onReevaluate, onPage, canReevaluate }: {
  q: any; examQ: any; locked: boolean; subId: string; onSaved: (q: any) => void; onChanged: () => void; onReevaluate: () => void; onPage: (p: number) => void; canReevaluate: boolean;
}) {
  const [draft, setDraft] = useState({ extractedAnswer: q.extractedAnswer, marks: q.teacherMarks ?? '', feedback: q.feedback, teacherComment: q.teacherComment });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  useEffect(() => setDraft({ extractedAnswer: q.extractedAnswer, marks: q.teacherMarks ?? '', feedback: q.feedback, teacherComment: q.teacherComment }), [q]);
  const dirty = draft.extractedAnswer !== q.extractedAnswer || draft.feedback !== q.feedback || draft.teacherComment !== q.teacherComment || String(draft.marks) !== String(q.teacherMarks ?? '');

  async function patch(body: any) {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/api/results/${subId}/questions/${q.number}`, { method: 'PATCH', body });
      onSaved(r.question);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    patch({
      extractedAnswer: draft.extractedAnswer,
      feedback: draft.feedback,
      teacherComment: draft.teacherComment,
      ...(String(draft.marks) !== String(q.teacherMarks ?? '') ? { teacherMarks: draft.marks === '' ? null : Number(draft.marks) } : {}),
    });

  const effective = q.finalMarks ?? q.teacherMarks ?? (q.decision === 'rejected' ? null : q.ai.suggestedMarks);
  const ai = q.ai;
  return (
    <section className={`card q-review ${ai.needsTeacherReview && !locked ? 'flagged' : ''}`}>
      <div className="card-head">
        <h2>Q{q.number} <span className="muted small">· {q.maxMarks} marks</span></h2>
        <div className="row gap wrap">
          {q.mappingStatus !== 'confirmed' && <Badge status={q.mappingStatus} />}
          {ai.isUnreadable && <Badge tone="red">Unreadable</Badge>}
          {ai.isBlank && q.mappingStatus !== 'missing' && <Badge tone="grey">Blank</Badge>}
          {ai.usesAlternativeMethod && <Badge tone="blue">Alternative method</Badge>}
          {ai.answerLanguage !== 'english' && ai.answerLanguage !== 'none' && <Badge tone="blue">{ai.answerLanguage === 'hindi' ? 'Hindi' : 'Hindi + English'}</Badge>}
          <Badge status={q.decision} />
        </div>
      </div>
      <p className="q-text">{examQ?.text}</p>
      <button className="link small" onClick={() => setShowKey(!showKey)}>{showKey ? 'Hide' : 'Show'} expected answer &amp; rubric</button>
      {showKey && examQ && (
        <div className="key-box">
          <div className="small muted">Expected answer</div>
          <pre>{examQ.expectedAnswer || '—'}</pre>
          {examQ.rubric.length > 0 && (
            <table className="table small">
              <thead><tr><th>Rubric step</th><th>Max</th><th>AI awarded</th></tr></thead>
              <tbody>
                {examQ.rubric.map((r: any) => {
                  const s = ai.rubricScores.find((x: any) => x.criterion.trim().toLowerCase() === r.description.trim().toLowerCase());
                  return <tr key={r.id}><td>{r.description}{s?.note && <div className="muted">{s.note}</div>}</td><td>{r.marks}</td><td>{s ? s.awarded : '—'}</td></tr>;
                })}
              </tbody>
            </table>
          )}
          {examQ.alternativeMethods.length > 0 && <div className="small"><span className="muted">Accepted alternatives:</span> {examQ.alternativeMethods.join(' | ')}</div>}
        </div>
      )}

      {ai.reviewReasons.length > 0 && (
        <div className="flags">
          {ai.reviewReasons.map((r: string) => <div key={r}>⚑ {r}</div>)}
        </div>
      )}

      <div className="ai-box">
        <div className="row between">
          <span className="label">Gemini suggestion</span>
          <strong className="big">{ai.suggestedMarks === null ? 'No marks suggested' : `${fmt(ai.suggestedMarks)} / ${q.maxMarks}`}</strong>
        </div>
        <p className="small">{ai.evaluationExplanation}</p>
        <div className="grid-2 small">
          <div><div className="label ok">Correct steps</div><ul>{ai.correctSteps.length ? ai.correctSteps.map((s: string, i: number) => <li key={i}>{s}</li>) : <li className="muted">None</li>}</ul></div>
          <div><div className="label bad">Incorrect steps</div><ul>{ai.incorrectSteps.length ? ai.incorrectSteps.map((s: string, i: number) => <li key={i}>{s}</li>) : <li className="muted">None</li>}</ul></div>
        </div>
        {ai.sourcePages.length > 0 && <div className="small muted">Found on page {ai.sourcePages.map((p: number) => <button key={p} className="link" onClick={() => onPage(p)}>{p}</button>)}</div>}
      </div>

      {error && <Alert kind="error">{error}</Alert>}
      <div className="form">
        <label>
          Transcription {draft.extractedAnswer !== ai.extractedAnswer && <span className="badge badge-blue">edited</span>}
          <textarea rows={4} className="handwriting" disabled={locked} value={draft.extractedAnswer} onChange={(e) => setDraft({ ...draft, extractedAnswer: e.target.value })} />
          {draft.extractedAnswer !== ai.extractedAnswer && <span className="hint">Original AI reading is kept in the audit history.</span>}
        </label>
        <div className="grid-2">
          <label>
            Your marks (out of {q.maxMarks})
            <input type="number" min={0} max={q.maxMarks} step={0.5} disabled={locked} placeholder={ai.suggestedMarks === null ? 'Enter marks' : `AI: ${ai.suggestedMarks}`} value={draft.marks} onChange={(e) => setDraft({ ...draft, marks: e.target.value })} />
            <span className="hint">{locked ? `Final: ${fmt(q.finalMarks)}` : draft.marks === '' ? (q.decision === 'rejected' ? 'AI suggestion rejected: enter marks.' : 'Empty = use the AI suggestion on approval.') : ''}</span>
          </label>
          <div className="decision-col">
            <span className="small muted">Will count as: <strong>{effective === null || effective === undefined ? '—' : fmt(effective)}</strong></span>
            {!locked && (
              <div className="row gap wrap">
                {ai.suggestedMarks !== null && <Button variant="secondary" className="btn btn-secondary btn-sm" busy={busy} onClick={() => patch({ decision: 'accepted' })}>Accept AI</Button>}
                <Button variant="ghost" className="btn btn-ghost btn-sm text-red" busy={busy} onClick={() => patch({ decision: 'rejected', ...(draft.marks !== '' ? { teacherMarks: Number(draft.marks) } : {}) })}>Reject AI</Button>
                {q.mappingStatus !== 'confirmed' && <Button variant="ghost" className="btn btn-ghost btn-sm" busy={busy} onClick={() => patch({ confirmMapping: true })}>{q.mappingStatus === 'missing' ? 'Confirm not attempted' : 'Confirm mapping'}</Button>}
              </div>
            )}
          </div>
        </div>
        <label>
          Feedback for the student
          <textarea rows={2} disabled={locked} value={draft.feedback} onChange={(e) => setDraft({ ...draft, feedback: e.target.value })} />
        </label>
        <label>
          Teacher comment (private)
          <input disabled={locked} value={draft.teacherComment} onChange={(e) => setDraft({ ...draft, teacherComment: e.target.value })} />
        </label>
        {!locked && (
          <div className="row gap end">
            <Button variant="ghost" className="btn btn-ghost btn-sm" disabled={!canReevaluate || busy} onClick={onReevaluate}>Re-evaluate this question</Button>
            <Button className="btn btn-primary btn-sm" busy={busy} disabled={!dirty} onClick={save}>Save changes</Button>
          </div>
        )}
      </div>
    </section>
  );
}

function ReevaluateModal({ numbers, result, onClose, onRun }: { numbers: number[] | null; result: any; onClose: () => void; onRun: (hint: string, corrections: { questionNumber: number; correctedTranscription: string }[] | undefined) => void }) {
  const [hint, setHint] = useState('');
  const qs = (result?.questions ?? []).filter((q: any) => !numbers || numbers.includes(q.number));
  const corrected = qs.filter((q: any) => q.extractedAnswer !== q.ai.extractedAnswer);
  const [useCorrections, setUseCorrections] = useState(corrected.length > 0);
  return (
    <Modal
      title={numbers ? `Re-evaluate Q${numbers.join(', Q')}` : 'Re-evaluate all questions'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onRun(hint.trim(), useCorrections && corrected.length ? corrected.map((q: any) => ({ questionNumber: q.number, correctedTranscription: q.extractedAnswer })) : undefined)}>Run Gemini again</Button>
        </>
      }
    >
      <p className="muted">The current AI suggestion stays in the evaluation history. Your edits to these questions are replaced by the new suggestion; your private comments are kept.</p>
      <div className="form">
        <label>
          Hint for Gemini (optional)
          <textarea rows={3} value={hint} placeholder="e.g. The student used the elimination method, which is acceptable. Page 2 continues Q3." onChange={(e) => setHint(e.target.value)} />
        </label>
        {corrected.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={useCorrections} onChange={(e) => setUseCorrections(e.target.checked)} />
            Use my corrected transcription for Q{corrected.map((q: any) => q.number).join(', Q')}
          </label>
        )}
      </div>
    </Modal>
  );
}
