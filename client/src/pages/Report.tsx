import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert, Loading, PageHeader, fmt, fmtDate, fmtDay, useAsync } from '../ui';

export function ReportPage() {
  const { id } = useParams();
  const { data, error, loading, reload } = useAsync(() => api(`/api/reports/${id}`), [id]);
  return (
    <Loading loading={loading} error={error} onRetry={reload}>
      {() => (
        <>
          <div className="no-print">
            <PageHeader
              back={{ to: `/review/${id}`, label: 'Back to review' }}
              title="Student performance report"
              subtitle="Based only on marks you approved. Private to you: share the PDF directly with the student or parents."
              actions={<button className="btn btn-primary" onClick={() => window.print()}>Download / print PDF</button>}
            />
            <p className="muted small">Tip: in the print dialog choose “Save as PDF” as the destination.</p>
          </div>
          <article className="report">
            {data.demo && <Alert kind="warn" title="DEMO evaluation">This report is based on simulated AI suggestions.</Alert>}
            <header className="report-head">
              <div>
                <div className="brand"><span className="brand-mark">✓</span><span>ScanGrade AI</span></div>
                <div className="muted small">{data.teacher.school}</div>
              </div>
              <div className="report-score">
                <div className="big">{fmt(data.total)} <span>/ {data.maxTotal}</span></div>
                <div>{fmt(data.pct)}%</div>
              </div>
            </header>
            <table className="report-meta">
              <tbody>
                <tr><th>Student</th><td>{data.student?.name}</td><th>Roll number</th><td>{data.student?.rollNumber}</td></tr>
                <tr><th>Examination</th><td>{data.exam.name}</td><th>Subject</th><td>{data.exam.subject}</td></tr>
                <tr><th>Class / batch</th><td>{data.exam.batch}</td><th>Date</th><td>{fmtDay(data.exam.date)}</td></tr>
                <tr><th>Teacher</th><td>{data.teacher.name}</td><th>Approved on</th><td>{data.approvedAt ? fmtDate(data.approvedAt) : '—'}</td></tr>
              </tbody>
            </table>

            <h2>Question-wise marks</h2>
            <table className="table report-table">
              <thead><tr><th>Q</th><th>Question</th><th>Marks</th><th>Feedback</th></tr></thead>
              <tbody>
                {data.questions.map((q: any) => (
                  <tr key={q.number}>
                    <td>{q.number}</td>
                    <td>{q.text}{q.topics.length > 0 && <div className="muted small">{q.topics.join(', ')}</div>}</td>
                    <td className="nowrap"><strong>{fmt(q.marks)}</strong> / {q.maxMarks}</td>
                    <td>
                      {q.feedback}
                      {q.incorrectSteps.length > 0 && q.marks < q.maxMarks && <div className="small muted">Check: {q.incorrectSteps.join('; ')}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="grid-2">
              <section>
                <h2>Topic performance</h2>
                {data.topics.length === 0 ? <p className="muted">No topics tagged.</p> : (
                  <ul className="bar-list">
                    {data.topics.map((t: any) => (
                      <li key={t.topic}><span>{t.topic}</span><div className="bar"><div style={{ width: `${t.pct}%` }} /></div><span className="small">{fmt(t.pct)}%</span></li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h2>Strengths</h2>
                <p>{data.strengths.length ? `Full marks on questions about ${data.strengths.join(', ')}.` : 'Keep practising: no topic had full marks this time.'}</p>
                <h2>Topics to improve</h2>
                <p>{data.weakTopics.length ? data.weakTopics.join(', ') : 'No weak topics in this examination.'}</p>
              </section>
            </div>

            <h2>How to improve</h2>
            {data.suggestions.length ? <ul>{data.suggestions.map((s: string) => <li key={s}>{s}</li>)}</ul> : <p>Excellent work on every question.</p>}
            {data.overallFeedback && <p><strong>Overall:</strong> {data.overallFeedback}</p>}
            <footer className="report-foot muted small">
              Marks were suggested with AI assistance (Google Gemini) and reviewed and approved by the teacher. Confidential student report.
            </footer>
          </article>
          <div className="no-print row end"><Link className="btn btn-ghost" to={`/review/${id}`}>Back to review</Link></div>
        </>
      )}
    </Loading>
  );
}
