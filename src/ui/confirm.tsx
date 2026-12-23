import { useState } from 'react'

/** An action that asks once more, in its own place, and says what follows from it. The way out has the focus first. */
export function Confirm({ ask, question, yes, no = 'Keep it', danger, onYes }: { ask: string; question: string; yes: string; no?: string; danger?: boolean; onYes: () => void }) {
  const [step, setStep] = useState<'closed' | 'asking' | 'answered'>('closed')
  if (step !== 'asking') return <button type="button" autoFocus={step === 'answered'} onClick={() => setStep('asking')}>{ask}</button>
  return <div className="confirm" role="group" aria-label={ask}>
    <p>{question}</p>
    <div className="actions"><button type="button" className={danger ? 'danger' : 'primary'} onClick={() => { setStep('answered'); onYes() }}>{yes}</button><button type="button" autoFocus className="quiet" onClick={() => setStep('answered')}>{no}</button></div>
  </div>
}
