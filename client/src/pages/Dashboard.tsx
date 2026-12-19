import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { ACTION_LABELS, Card, Empty, Loading, PageHeader, Stat, fmt, fmtDate, fmtDay, useAsync } from '../ui';

export function DashboardPage() {
  const { profile } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api('/api/dashboard'), []);
  return (
    <>
      <PageHeader
        title={`Namaste, ${profile?.name?.split(' ')[0] ?? 'teacher'}`}
        subtitle="Your examinations, pending reviews and class insights at a glance."
        actions={
          <>
            <Link className="btn btn-secondary" to="/upload">Upload answer sheets</Link>
            <Link className="btn btn-primary" to="/exams/new">New examination</Link>
          </>
        }
      />
      <Loading loading={loading} error={error} onRetry={reload}>
        {() => {
          const t = data.totals;
          if (t.exams === 0 && t.students === 0)
            return (
              <Card>
                <Empty title="Let’s set up your first examination" action={
                  <div className="row gap center">
                    <Link className="btn btn-primary" to="/exams/new">1. Create an examination</Link>
                    <Link className="btn btn-secondary" to="/students">2. Add students</Link>
                    <Link className="btn btn-secondary" to="/upload">3. Upload sheets</Link>
                  </div>
                }>
                  No records yet. The figures here come from your own data, so they stay empty until you add an exam, students and answer sheets.
                </Empty>
              </Card>
            );
          return (
            <>
              <div className="stats-grid">
                <Stat label="Examinations" value={t.exams} />
                <Stat label="Students evaluated" value={t.studentsEvaluated} hint={`of ${t.students} students`} />
                <Stat label="Answer sheets uploaded" value={t.answerSheets} hint={`${t.pagesUploaded} pages`} />
                <Stat label="Average approved score" value={t.averageApprovedPct === null ? '—' : `${fmt(t.averageApprovedPct)}%`} hint={t.approvedCount ? `n = ${t.approvedCount} approved` : 'No approved marks yet'} tone="teal" />
                <Stat label="Pending teacher reviews" value={t.pendingReviews} tone={t.pendingReviews ? 'amber' : undefined} hint={<Link to="/evaluate">Open review queue</Link>} />
                <Stat label="Awaiting evaluation" value={t.awaitingEvaluation} />
                <Stat label="Completed evaluations" value={t.completed} tone="green" />
              </div>
              <div className="grid-2">
                <Card title="Frequently incorrect questions">
                  {data.frequentlyIncorrect.length === 0 ? (
                    <p className="muted">Appears once you approve marks where the class average on a question is below 60%.</p>
                  ) : (
                    <ul className="rank-list">
                      {data.frequentlyIncorrect.map((q: any) => (
                        <li key={q.examId + q.number}>
                          <Link to={`/analytics/${q.examId}`}>
                            <strong>Q{q.number}</strong> {q.text}
                          </Link>
                          <span className="muted small">{q.examName} · avg {fmt(q.avgPct)}% · n = {q.n}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card title="Weak topics">
                  {data.weakTopics.length === 0 ? (
                    <p className="muted">Tag questions with topics in the answer key. Topics averaging below 60% in approved marks show here.</p>
                  ) : (
                    <ul className="bar-list">
                      {data.weakTopics.map((w: any) => (
                        <li key={w.topic}>
                          <span>{w.topic}</span>
                          <div className="bar"><div style={{ width: `${w.avgPct}%` }} /></div>
                          <span className="small">{fmt(w.avgPct)}% <span className="muted">(n = {w.nStudents})</span></span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
              <div className="grid-2">
                <Card title="Recent examinations" actions={<Link to="/exams">All examinations</Link>}>
                  {data.recentExams.length === 0 ? (
                    <p className="muted">No examinations yet.</p>
                  ) : (
                    <table className="table">
                      <thead><tr><th>Examination</th><th>Date</th><th>Submitted</th><th>Approved</th></tr></thead>
                      <tbody>
                        {data.recentExams.map((e: any) => (
                          <tr key={e.id}>
                            <td><Link to={`/exams/${e.id}`}>{e.name}</Link><div className="muted small">{e.batch}</div></td>
                            <td>{fmtDay(e.date)}</td>
                            <td>{e.submitted}/{e.students}</td>
                            <td>{e.approved}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
                <Card title="Recent activity">
                  {data.recentActivity.length === 0 ? (
                    <p className="muted">No activity yet.</p>
                  ) : (
                    <ul className="activity">
                      {data.recentActivity.map((a: any) => (
                        <li key={a.id}>
                          <span className="dot" />
                          <div>
                            <strong>{ACTION_LABELS[a.action] ?? a.action}</strong>
                            {a.studentName && <> · {a.submissionId ? <Link to={`/review/${a.submissionId}`}>{a.studentName}</Link> : a.studentName}</>}
                            {a.examName && <span className="muted"> · {a.examName}</span>}
                            {a.questionNumber && <span className="muted"> · Q{a.questionNumber}</span>}
                            <div className="muted small">{fmtDate(a.at)}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            </>
          );
        }}
      </Loading>
    </>
  );
}
