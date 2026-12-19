import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../api';
import { Alert, Button, Card, PageHeader, Spinner } from '../ui';

interface RubricRow { id?: string; description: string; marks: number }
interface QDraft {
  id?: string;
  number: number;
  text: string;
  expectedAnswer: string;
  maxMarks: number;
  rubric: RubricRow[];
  alternativeMethods: string[];
  topicsText: string;
}

export const SUBJECTS = ['Mathematics', 'Science', 'Physics', 'Chemistry', 'Biology', 'English', 'Hindi', 'Computer Science', 'Social Science'];

const blankQ = (number: number): QDraft => ({ number, text: '', expectedAnswer: '', maxMarks: 5, rubric: [], alternativeMethods: [], topicsText: '' });

const EXAMPLE: QDraft = {
  number: 1,
  text: 'Solve 2x + 4 = 10.',
  expectedAnswer: '2x + 4 = 10\n2x = 10 − 4 = 6\nx = 6 ÷ 2\nx = 3',
  maxMarks: 5,
  rubric: [
    { description: 'Correct equation setup', marks: 1 },
    { description: 'Correct subtraction (2x = 6)', marks: 1 },
    { description: 'Correct intermediate equation', marks: 1 },
    { description: 'Correct division', marks: 1 },
    { description: 'Correct final answer (x = 3)', marks: 1 },
  ],
  alternativeMethods: ['Divide every term by 2 first: x + 2 = 5, so x = 3.'],
  topicsText: 'Linear equations',
};

const today = () => new Date().toISOString().slice(0, 10);

export function ExamEditorPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [loading, setLoading] = useState(Boolean(id));
  const [details, setDetails] = useState({ name: '', subject: 'Mathematics', batch: '', date: today(), instructions: '' });
  const [questions, setQuestions] = useState<QDraft[]>([blankQ(1)]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    api(`/api/exams/${id}`)
      .then(({ exam }) => {
        setDetails({ name: exam.name, subject: exam.subject, batch: exam.batch, date: exam.date, instructions: exam.instructions ?? '' });
        setQuestions(exam.questions.length ? exam.questions.map((q: any) => ({ ...q, topicsText: q.topics.join(', ') })) : [blankQ(1)]);
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [id]);

  const updateQ = (i: number, patch: Partial<QDraft>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const nextNumber = () => Math.max(0, ...questions.map((q) => q.number)) + 1;

  async function save() {
    setError(null);
    setSaved(null);
    const problems: string[] = [];
    questions.forEach((q) => {
      if (!q.text.trim()) problems.push(`Q${q.number}: enter the question text.`);
      const sum = q.rubric.reduce((s, r) => s + (Number(r.marks) || 0), 0);
      if (q.rubric.length && Math.abs(sum - q.maxMarks) > 1e-6) problems.push(`Q${q.number}: rubric steps add up to ${sum}, but maximum marks is ${q.maxMarks}.`);
    });
    if (new Set(questions.map((q) => q.number)).size !== questions.length) problems.push('Each question needs a different number.');
    if (problems.length) return setError(problems.join(' '));
    const body = {
      ...details,
      questions: questions.map((q) => ({
        id: q.id,
        number: Number(q.number),
        text: q.text,
        expectedAnswer: q.expectedAnswer,
        maxMarks: Number(q.maxMarks),
        rubric: q.rubric.filter((r) => r.description.trim()).map((r) => ({ id: r.id, description: r.description, marks: Number(r.marks) })),
        alternativeMethods: q.alternativeMethods.filter((m) => m.trim()),
        topics: q.topicsText.split(',').map((t) => t.trim()).filter(Boolean),
      })),
    };
    setBusy(true);
    try {
      if (id) {
        const r = await api(`/api/exams/${id}`, { method: 'PUT', body });
        setQuestions(r.exam.questions.map((q: any) => ({ ...q, topicsText: q.topics.join(', ') })));
        setSaved(r.keyChanged ? 'Saved. The answer key changed: re-evaluate answer sheets that were evaluated with the old key.' : 'Saved.');
      } else {
        const r = await api('/api/exams', { body });
        nav(`/exams/${r.exam.id}`, { replace: true });
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Spinner label="Loading examination…" />;
  const total = questions.reduce((s, q) => s + (Number(q.maxMarks) || 0), 0);

  return (
    <>
      <PageHeader
        back={id ? { to: `/exams/${id}`, label: 'Back to examination' } : { to: '/exams', label: 'Examinations' }}
        title={id ? 'Answer key & marking scheme' : 'Create examination'}
        subtitle="Define each question, its expected answer, step-wise marks and any alternative methods you accept."
        actions={<Button busy={busy} onClick={save}>{id ? 'Save changes' : 'Create examination'}</Button>}
      />
      {error && <Alert kind="error">{error}</Alert>}
      {saved && <Alert kind="success">{saved}</Alert>}
      <Card title="Examination details">
        <div className="form grid-3">
          <label className="span-2">
            Examination name
            <input required value={details.name} placeholder="e.g. Unit Test 2 — Linear Equations" onChange={(e) => setDetails({ ...details, name: e.target.value })} />
          </label>
          <label>
            Subject
            <select value={details.subject} onChange={(e) => setDetails({ ...details, subject: e.target.value })}>
              {SUBJECTS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label>
            Class or batch
            <input required value={details.batch} placeholder="e.g. 8-A" onChange={(e) => setDetails({ ...details, batch: e.target.value })} />
            <span className="hint">Students in this batch are added to the exam automatically.</span>
          </label>
          <label>
            Examination date
            <input type="date" required value={details.date} onChange={(e) => setDetails({ ...details, date: e.target.value })} />
          </label>
          <label className="span-3">
            Instructions for evaluation (optional)
            <textarea rows={2} value={details.instructions} placeholder="e.g. Accept answers in Hindi or English. Units are required in final answers." onChange={(e) => setDetails({ ...details, instructions: e.target.value })} />
          </label>
        </div>
      </Card>

      <div className="section-head">
        <h2>Questions <span className="muted">({questions.length} questions · {total} marks)</span></h2>
        <div className="row gap">
          {questions.length === 1 && !questions[0].text && (
            <Button variant="ghost" onClick={() => setQuestions([{ ...EXAMPLE }])}>Use worked example</Button>
          )}
          <Button variant="secondary" onClick={() => setQuestions([...questions, blankQ(nextNumber())])}>+ Add question</Button>
        </div>
      </div>

      {questions.map((q, i) => {
        const rubricSum = q.rubric.reduce((s, r) => s + (Number(r.marks) || 0), 0);
        const mismatch = q.rubric.length > 0 && Math.abs(rubricSum - q.maxMarks) > 1e-6;
        return (
          <Card
            key={q.id ?? `new-${i}`}
            className="question-card"
            title={<span>Question {q.number}</span>}
            actions={
              questions.length > 1 && (
                <button className="btn btn-ghost btn-sm" onClick={() => confirm(`Remove question ${q.number}?`) && setQuestions(questions.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )
            }
          >
            <div className="form grid-4">
              <label>
                Number
                <input type="number" min={1} value={q.number} onChange={(e) => updateQ(i, { number: Number(e.target.value) })} />
              </label>
              <label>
                Maximum marks
                <input type="number" min={0.5} step={0.5} value={q.maxMarks} onChange={(e) => updateQ(i, { maxMarks: Number(e.target.value) })} />
              </label>
              <label className="span-2">
                Topic tags (comma separated)
                <input value={q.topicsText} placeholder="e.g. Linear equations, Algebra" onChange={(e) => updateQ(i, { topicsText: e.target.value })} />
              </label>
              <label className="span-4">
                Question
                <textarea rows={2} value={q.text} onChange={(e) => updateQ(i, { text: e.target.value })} />
              </label>
              <label className="span-4">
                Expected answer / model solution
                <textarea rows={4} className="mono" value={q.expectedAnswer} onChange={(e) => updateQ(i, { expectedAnswer: e.target.value })} />
              </label>
            </div>
            <div className="subsection">
              <div className="row between">
                <h3>Marking rubric (step marks)</h3>
                <span className={mismatch ? 'text-red small' : 'muted small'}>
                  {q.rubric.length ? `Steps total ${rubricSum} / ${q.maxMarks}` : 'No steps: Gemini will judge against the expected answer.'}
                </span>
              </div>
              {q.rubric.map((r, j) => (
                <div className="rubric-row" key={j}>
                  <input aria-label="Step description" placeholder="e.g. Correct formula" value={r.description} onChange={(e) => updateQ(i, { rubric: q.rubric.map((x, k) => (k === j ? { ...x, description: e.target.value } : x)) })} />
                  <input aria-label="Marks" type="number" min={0} step={0.5} value={r.marks} onChange={(e) => updateQ(i, { rubric: q.rubric.map((x, k) => (k === j ? { ...x, marks: Number(e.target.value) } : x)) })} />
                  <button className="icon-btn" aria-label="Remove step" onClick={() => updateQ(i, { rubric: q.rubric.filter((_, k) => k !== j) })}>×</button>
                </div>
              ))}
              <button className="link" onClick={() => updateQ(i, { rubric: [...q.rubric, { description: '', marks: 1 }] })}>+ Add step</button>
            </div>
            <div className="subsection">
              <h3>Accepted alternative methods</h3>
              {q.alternativeMethods.map((m, j) => (
                <div className="rubric-row" key={j}>
                  <textarea rows={2} aria-label="Alternative method" value={m} onChange={(e) => updateQ(i, { alternativeMethods: q.alternativeMethods.map((x, k) => (k === j ? e.target.value : x)) })} />
                  <button className="icon-btn" aria-label="Remove method" onClick={() => updateQ(i, { alternativeMethods: q.alternativeMethods.filter((_, k) => k !== j) })}>×</button>
                </div>
              ))}
              <button className="link" onClick={() => updateQ(i, { alternativeMethods: [...q.alternativeMethods, ''] })}>+ Add alternative method</button>
            </div>
          </Card>
        );
      })}
      <div className="row end gap">
        <Button variant="secondary" onClick={() => setQuestions([...questions, blankQ(nextNumber())])}>+ Add question</Button>
        <Button busy={busy} onClick={save}>{id ? 'Save changes' : 'Create examination'}</Button>
      </div>
    </>
  );
}
