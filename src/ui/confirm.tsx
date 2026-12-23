import { useState } from 'react'

/** An action that asks once more, in its own place, and says what follows from it. */
export function Confirm({ ask, question, yes, no = 'Keep it', danger, onYes }: { ask: string; question: string; yes: string; no?: string; danger?: boolean; onYes: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <button type="button" onClick={() => setAsking(true)}>{ask}</button>
  return <div className="confirm" role="group" aria-label={ask}>
    <p>{question}</p>
    <div className="actions"><button type="button" autoFocus className={danger ? 'danger' : 'primary'} onClick={() => { setAsking(false); onYes() }}>{yes}</button><button type="button" className="quiet" onClick={() => setAsking(false)}>{no}</button></div>
  </div>
}
