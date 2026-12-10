/**
 * Questions a bot wrote in its answer, shown at the foot of the task to answer one by one (Owner, 9 Dec 2026:
 * "i want these questions to also show up for me to answer and deal with, it shouldn't be silent").
 * One question at a time with "2/4" (KHA-88): its choices ("beaches or city sightseeing") as buttons and a box to
 * type in; Next moves on, the last one sends what was filled in as one reply. Questions left blank are left out.
 */
import { useEffect, useState, type KeyboardEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { useGroove } from '../lib/store'
import { replyToQuestions, type TextQuestion } from '../lib/tasks'

export function QuestionsCard({ chatKey, name, questions }: { chatKey: string; name: string; questions: TextQuestion[] }) {
  const send = useGroove((s) => s.send)
  const [answers, setAnswers] = useState<string[]>([])
  const [folded, setFolded] = useState(false)
  const [error, setError] = useState('')
  const [at, setIndex] = useState(0)
  const key = questions.map((q) => q.text).join('\n')
  useEffect(() => { setAnswers([]); setError(''); setIndex(0) }, [key])
  if (!questions.length) return null

  const setAnswerAt = (i: number, value: string) => setAnswers((list) => questions.map((_, j) => (j === i ? value : list[j] ?? '')))
  const reply = replyToQuestions(questions, answers)
  const submit = () => {
    if (!reply) return
    send(chatKey, reply).then(() => setAnswers([])).catch((e: Error) => setError(`Not sent: ${e.message}`))
  }
  const last = at >= questions.length - 1
  const next = () => (last ? submit() : setIndex(at + 1))
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); next() }
  }
  const q = questions[Math.min(at, questions.length - 1)]
  const i = Math.min(at, questions.length - 1)

  return (
    <section className="needs-card" aria-label={`${name} asks`}>
      <button type="button" className="needs-head" onClick={() => setFolded(!folded)} aria-expanded={!folded}>
        <span className="needs-dot" aria-hidden="true" />
        <span>{name} asks {questions.length === 1 ? 'a question' : `${questions.length} questions`}</span>
        <ChevronDown size={15} className="needs-chev" style={{ transform: folded ? 'rotate(180deg)' : undefined }} />
      </button>
      {!folded && (
        <div className="needs-body">
          <div className="needs-item text-question" key={q.text}>
            {questions.length > 1 && <div className="needs-step">{i + 1}/{questions.length}</div>}
            <label className="needs-title selectable" htmlFor={`tq-${i}`}>{q.text}</label>
            {q.choices.length > 0 && (
              <div className="text-question-choices">
                {q.choices.map((c) => (
                  <button key={c} type="button" className={`text-question-choice${answers[i] === c ? ' picked' : ''}`}
                    aria-pressed={answers[i] === c} onClick={() => setAnswerAt(i, answers[i] === c ? '' : c)}>{c}</button>
                ))}
              </div>
            )}
            <input id={`tq-${i}`} className="text-question-input" value={answers[i] ?? ''} placeholder="Type your answer" autoFocus
              onChange={(e) => setAnswerAt(i, e.target.value)} onKeyDown={onKey} />
          </div>
          {error && <div className="needs-detail">{error}</div>}
          <div className="needs-foot">
            {i > 0 && <button type="button" className="needs-skip" onClick={() => setIndex(i - 1)}>Back</button>}
            {!last && <button type="button" className="needs-skip" onClick={() => setIndex(i + 1)}>Skip</button>}
            <button type="button" className="needs-done" disabled={last && !reply} onClick={next}>{last ? 'Send answers' : 'Next'}</button>
          </div>
        </div>
      )}
    </section>
  )
}
