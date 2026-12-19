import { Link } from 'react-router-dom';
import { api } from '../api';
import { Card, Empty, Loading, PageHeader, fmtDay, useAsync } from '../ui';

export function ExamsPage() {
  const { data, error, loading, reload } = useAsync(() => api('/api/exams'), []);
  return (
    <>
      <PageHeader title="Examinations" subtitle="Answer keys, marking schemes and the students in each examination." actions={<Link className="btn btn-primary" to="/exams/new">New examination</Link>} />
      <Loading loading={loading} error={error} onRetry={reload}>
        {() =>
          data.exams.length === 0 ? (
            <Card>
              <Empty title="No examinations yet" action={<Link className="btn btn-primary" to="/exams/new">Create your first examination</Link>}>
                Create an examination, add questions with expected answers and step marks, then upload answer sheets.
              </Empty>
            </Card>
          ) : (
            <Card>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Examination</th>
                      <th>Subject</th>
                      <th>Date</th>
                      <th>Questions</th>
                      <th>Students</th>
                      <th>Submitted</th>
                      <th>Needs review</th>
                      <th>Approved</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.exams.map((e: any) => (
                      <tr key={e.id}>
                        <td>
                          <Link to={`/exams/${e.id}`}><strong>{e.name}</strong></Link>
                          <div className="muted small">{e.batch}</div>
                        </td>
                        <td>{e.subject}</td>
                        <td>{fmtDay(e.date)}</td>
                        <td>{e.stats.questions} <span className="muted small">({e.stats.maxTotal} marks)</span></td>
                        <td>{e.stats.students}</td>
                        <td>{e.stats.submitted}</td>
                        <td>{e.stats.needsReview ? <span className="badge badge-amber">{e.stats.needsReview}</span> : 0}</td>
                        <td>{e.stats.approved}</td>
                        <td className="row gap nowrap">
                          <Link className="btn btn-ghost btn-sm" to={`/exams/${e.id}/key`}>Answer key</Link>
                          <Link className="btn btn-secondary btn-sm" to={`/exams/${e.id}`}>Open</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )
        }
      </Loading>
    </>
  );
}
