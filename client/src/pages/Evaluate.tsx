import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, Card, Empty, Loading, PageHeader, fmtDate, useAsync } from '../ui';

/** AI evaluation hub: what needs evaluating and what needs review, across all exams. */
export function EvaluatePage() {
  const { config } = useAuth();
  const { data, error, loading, reload } = useAsync(async () => {
    const [{ exams }, { submissions }, { students }] = await Promise.all([api('/api/exams'), api('/api/submissions'), api('/api/students')]);
    return { exams, submissions, students };
  }, []);
  return (
    <>
      <PageHeader title="AI evaluation" subtitle="Run Gemini on uploaded answer sheets, then review every suggestion before approving." />
      {config?.demoEvaluator && <Alert kind="warn" title="Demo mode">Evaluations here are simulated placeholders, labelled DEMO. Set GEMINI_API_KEY for real handwriting reading.</Alert>}
      {config && !config.geminiConfigured && <Alert kind="error" title="Gemini is not configured">An administrator must set GEMINI_API_KEY on the server.</Alert>}
      <Loading loading={loading} error={error} onRetry={reload}>
        {() => {
          const name = new Map(data.students.map((s: any) => [s.id, s]));
          const examName = new Map(data.exams.map((e: any) => [e.id, e.name]));
          const review = data.submissions.filter((s: any) => s.status === 'needs_review');
          const failed = data.submissions.filter((s: any) => s.status === 'failed');
          if (!data.exams.length) return <Card><Empty title="No examinations yet" action={<Link className="btn btn-primary" to="/exams/new">Create an examination</Link>} /></Card>;
          return (
            <>
              <Card title="By examination">
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Examination</th><th>Uploaded</th><th>Awaiting evaluation</th><th>Needs review</th><th>Approved</th><th /></tr></thead>
                    <tbody>
                      {data.exams.map((e: any) => {
                        const subs = data.submissions.filter((s: any) => s.examId === e.id && s.pages.length);
                        const waiting = subs.filter((s: any) => s.status === 'draft' || s.status === 'failed').length;
                        return (
                          <tr key={e.id}>
                            <td><Link to={`/exams/${e.id}`}>{e.name}</Link><div className="muted small">{e.batch}</div></td>
                            <td>{subs.length}/{e.stats.students}</td>
                            <td>{waiting ? <span className="badge badge-blue">{waiting}</span> : 0}</td>
                            <td>{e.stats.needsReview ? <span className="badge badge-amber">{e.stats.needsReview}</span> : 0}</td>
                            <td>{e.stats.approved}</td>
                            <td className="end"><Link className="btn btn-secondary btn-sm" to={`/exams/${e.id}`}>Open</Link></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card title={`Teacher review queue (${review.length})`}>
                {review.length === 0 ? (
                  <p className="muted">Nothing waiting for review.</p>
                ) : (
                  <table className="table">
                    <thead><tr><th>Student</th><th>Examination</th><th>Flags</th><th>Updated</th><th /></tr></thead>
                    <tbody>
                      {review.map((s: any) => (
                        <tr key={s.id}>
                          <td>{(name.get(s.studentId) as any)?.name ?? '—'}</td>
                          <td>{examName.get(s.examId) as string}</td>
                          <td>{s.summary?.flagged ? <Badge tone="amber">{s.summary.flagged} flagged</Badge> : <Badge tone="green">No flags</Badge>} {s.summary?.demo && <Badge tone="amber">DEMO</Badge>}</td>
                          <td className="muted small">{fmtDate(s.updatedAt)}</td>
                          <td className="end"><Link className="btn btn-primary btn-sm" to={`/review/${s.id}`}>Review</Link></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
              {failed.length > 0 && (
                <Card title={`Failed evaluations (${failed.length})`}>
                  <ul className="rank-list">
                    {failed.map((s: any) => (
                      <li key={s.id}>
                        <Link to={`/exams/${s.examId}`}>{(name.get(s.studentId) as any)?.name} · {examName.get(s.examId) as string}</Link>
                        <span className="text-red small">{s.lastError}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </>
          );
        }}
      </Loading>
    </>
  );
}
