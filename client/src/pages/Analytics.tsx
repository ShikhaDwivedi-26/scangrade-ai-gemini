import { Link, useNavigate, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Alert, Card, Empty, Loading, PageHeader, Stat, fmt, useAsync } from '../ui';

const TEAL = '#1b6f75';
const AMBER = '#d99a1e';
const RED = '#c2453a';
const GREEN = '#2f8a57';

export function AnalyticsPage() {
  const { examId } = useParams();
  const nav = useNavigate();
  const exams = useAsync(() => api('/api/exams'), []);
  const a = useAsync(async () => (examId ? api(`/api/analytics/${examId}`) : null), [examId]);

  return (
    <>
      <PageHeader
        title="Class analytics"
        subtitle="Calculated only from marks you have approved. Unapproved AI suggestions are never included."
        actions={
          exams.data && (
            <select aria-label="Choose examination" value={examId ?? ''} onChange={(e) => nav(e.target.value ? `/analytics/${e.target.value}` : '/analytics')}>
              <option value="">Choose an examination…</option>
              {exams.data.exams.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.batch})</option>)}
            </select>
          )
        }
      />
      {!examId && (
        <Loading loading={exams.loading} error={exams.error} onRetry={exams.reload}>
          {() =>
            exams.data.exams.length === 0 ? (
              <Card><Empty title="No examinations yet" action={<Link className="btn btn-primary" to="/exams/new">Create an examination</Link>} /></Card>
            ) : (
              <Card title="Choose an examination">
                <ul className="rank-list">
                  {exams.data.exams.map((e: any) => (
                    <li key={e.id}><Link to={`/analytics/${e.id}`}>{e.name}</Link><span className="muted small">{e.batch} · {e.stats.approved} approved</span></li>
                  ))}
                </ul>
              </Card>
            )
          }
        </Loading>
      )}
      {examId && (
        <Loading loading={a.loading} error={a.error} onRetry={a.reload}>
          {() => {
            const x = a.data.analytics;
            return (
              <>
                <h2 className="exam-title">{a.data.exam.name} <span className="muted">· {a.data.exam.batch}</span></h2>
                {a.data.includesDemo && <Alert kind="warn" title="Includes DEMO evaluations">Some approved results came from simulated demo evaluations.</Alert>}
                {x.approved === 0 ? (
                  <Card>
                    <Empty title="No approved marks yet" action={<Link className="btn btn-primary" to={`/exams/${examId}`}>Go to evaluation &amp; review</Link>}>
                      {x.submitted} of {x.assignedStudents} students have uploaded answer sheets; {x.pendingReview} are waiting for your review.
                    </Empty>
                  </Card>
                ) : (
                  <>
                    {x.lowData && (
                      <Alert kind="warn" title={`Only ${x.approved} student${x.approved === 1 ? '' : 's'} approved`}>
                        Treat these figures as early signals, not conclusions. Patterns become more reliable with 5 or more approved students.
                      </Alert>
                    )}
                    <div className="stats-grid">
                      <Stat label="Class average" value={`${fmt(x.classAverage.pct)}%`} hint={`${fmt(x.classAverage.marks)} / ${x.classAverage.maxTotal} marks · n = ${x.classAverage.n}`} tone="teal" />
                      <Stat label="Highest / lowest" value={`${fmt(x.highest)}% / ${fmt(x.lowest)}%`} hint={`n = ${x.approved}`} />
                      <Stat label="Approved" value={`${x.approved} / ${x.assignedStudents}`} hint="students included" tone="green" />
                      <Stat label="Awaiting review" value={x.pendingReview} hint="not included" tone={x.pendingReview ? 'amber' : undefined} />
                      <Stat label="Not submitted" value={x.notSubmitted.length} hint="not counted as zero" />
                    </div>
                    <div className="grid-2">
                      <Card title="Question-wise performance">
                        <div className="chart">
                          <ResponsiveContainer width="100%" height={260}>
                            <BarChart data={x.questions.map((q: any) => ({ name: `Q${q.number}`, Full: q.fullMarks, Partial: q.partial, Zero: q.zero }))}>
                              <CartesianGrid strokeDasharray="3 3" vertical={false} />
                              <XAxis dataKey="name" />
                              <YAxis allowDecimals={false} label={{ value: 'Students', angle: -90, position: 'insideLeft' }} />
                              <Tooltip />
                              <Legend />
                              <Bar isAnimationActive={false} dataKey="Full" stackId="a" fill={GREEN} name="Full marks" />
                              <Bar isAnimationActive={false} dataKey="Partial" stackId="a" fill={AMBER} name="Partial" />
                              <Bar isAnimationActive={false} dataKey="Zero" stackId="a" fill={RED} name="Zero" />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </Card>
                      <Card title="Topic-wise performance">
                        {x.topics.length === 0 ? <p className="muted">Tag questions with topics in the answer key to see this.</p> : (
                          <div className="chart">
                            <ResponsiveContainer width="100%" height={Math.max(160, x.topics.length * 40 + 40)}>
                              <BarChart layout="vertical" data={x.topics.map((t: any) => ({ name: t.topic, pct: t.avgPct, n: t.nStudents }))} margin={{ left: 20 }}>
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                                <XAxis type="number" domain={[0, 100]} unit="%" />
                                <YAxis type="category" dataKey="name" width={130} />
                                <Tooltip formatter={(v: any, _n: any, p: any) => [`${v}% (n = ${p.payload.n})`, 'Average']} />
                                <Bar isAnimationActive={false} dataKey="pct" fill={TEAL} name="Average %" />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                      </Card>
                    </div>
                    <div className="grid-2">
                      <Card title="Most frequently missed questions">
                        <ul className="rank-list">
                          {x.mostMissed.map((m: any) => {
                            const q = x.questions.find((qq: any) => qq.number === m.number);
                            return (
                              <li key={m.number}>
                                <span><strong>Q{m.number}</strong> {q.text}</span>
                                <span className="muted small">avg {fmt(m.avgPct)}% · {q.zero} zero, {q.partial} partial · n = {m.n}</span>
                                {q.commonMistakes.length > 0 && (
                                  <ul className="small">{q.commonMistakes.map((c: any) => <li key={c.text}>{c.text} <span className="muted">({c.count} student{c.count > 1 ? 's' : ''})</span></li>)}</ul>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </Card>
                      <Card title="Topics that need revision">
                        {x.weakTopics.length === 0 ? <p className="muted">No topic averages below 60%.</p> : (
                          <ul className="bar-list">
                            {x.weakTopics.map((t: any) => (
                              <li key={t.topic}><span>{t.topic}</span><div className="bar"><div style={{ width: `${t.avgPct}%` }} /></div><span className="small">{fmt(t.avgPct)}% <span className="muted">(n = {t.nStudents})</span></span></li>
                            ))}
                          </ul>
                        )}
                        <h3 className="mt">Score distribution <span className="muted small">(n = {x.approved})</span></h3>
                        <div className="chart">
                          <ResponsiveContainer width="100%" height={180}>
                            <BarChart data={x.distribution}>
                              <XAxis dataKey="band" />
                              <YAxis allowDecimals={false} />
                              <Tooltip />
                              <Bar isAnimationActive={false} dataKey="count" fill={TEAL} name="Students" />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </Card>
                    </div>
                    <Card title="AI marking quality for this examination">
                      <p className="muted small">Compares Gemini’s suggested marks with your final approved marks, question by question (n = {x.aiAgreement.questionsCompared} questions with an AI suggestion). Use it to judge how much to trust the suggestions; it is not a guarantee of accuracy.</p>
                      <div className="stats-grid">
                        <Stat label="Exact agreement" value={x.aiAgreement.exactAgreementPct === null ? '—' : `${fmt(x.aiAgreement.exactAgreementPct)}%`} hint="AI mark = your final mark" />
                        <Stat label="Average difference" value={x.aiAgreement.meanAbsDifference === null ? '—' : `${fmt(x.aiAgreement.meanAbsDifference, 2)} marks`} hint="per question" />
                        <Stat label="Teacher override rate" value={x.aiAgreement.overridePct === null ? '—' : `${fmt(x.aiAgreement.overridePct)}%`} />
                        <Stat label="Flagged for review" value={x.aiAgreement.flaggedForReviewPct === null ? '—' : `${fmt(x.aiAgreement.flaggedForReviewPct)}%`} hint={`${x.aiAgreement.noSuggestionCount} with no AI marks (unclear)`} />
                        <Stat label="Mapping issues / edited readings" value={`${x.aiAgreement.mappingCorrections} / ${x.aiAgreement.transcriptionsEdited}`} hint="question mappings checked · transcriptions corrected" />
                      </div>
                    </Card>
                    <div className="grid-2">
                      <Card title={`Students who may need extra support (${x.studentsNeedingSupport.length})`}>
                        {x.studentsNeedingSupport.length === 0 ? <p className="muted">No approved student is below the support threshold (Settings).</p> : (
                          <table className="table">
                            <thead><tr><th>Student</th><th>Score</th><th>Weak topics</th></tr></thead>
                            <tbody>
                              {x.studentsNeedingSupport.map((s: any) => (
                                <tr key={s.studentId}><td><Link to={`/reports/${s.submissionId}`}>{s.rollNumber}. {s.name}</Link></td><td>{fmt(s.pct)}%</td><td>{s.weakTopics.join(', ') || '—'}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </Card>
                      <Card title="All approved students">
                        <table className="table">
                          <thead><tr><th>Student</th><th>Marks</th><th>%</th></tr></thead>
                          <tbody>
                            {x.students.map((s: any) => (
                              <tr key={s.studentId}><td><Link to={`/reports/${s.submissionId}`}>{s.rollNumber}. {s.name}</Link></td><td>{fmt(s.marks)}</td><td>{fmt(s.pct)}%</td></tr>
                            ))}
                          </tbody>
                        </table>
                        {x.notSubmitted.length > 0 && <p className="small muted mt">Not submitted (excluded, not zero): {x.notSubmitted.map((s: any) => s.name).join(', ')}</p>}
                      </Card>
                    </div>
                  </>
                )}
              </>
            );
          }}
        </Loading>
      )}
    </>
  );
}
