import { DELAY } from '../job'
import { Avatar, Chip, Copy, d, Done, Drawing, Groups, Pill, Section } from '../parts'
import '../../styles/sections/part-delay.css'

// 12:40 pm: the heater Ellen chose is on order (STOCK-002). Maya, the dispatcher, moves the install and must say why
// (GLOVE-07), calls Ellen and logs the call (COMM-007). A person does each step; the job keeps them in order.
const LABEL = `Job J-1042, a new 50-gal gas heater, marked “Part on order”. ${DELAY.problem.time}: ${DELAY.problem.text.join(', ')}. ${DELAY.steps.map(s => `${s.time}: ${s.text.join(', ')}`).join('. ')}. The call Maya logged: “${DELAY.note}”`

export function PartDelay() {
  return <Section id="part-delay" className="part-delay">
    <Copy id="part-delay" eyebrow="12:40 pm · A late part" title="Plans change. The job remembers.">
      The new heater has to be ordered. Maya moves the visit and says why. Who moved it, when and the reason stay on the job for the next person who opens it.
    </Copy>
    <Drawing className="pd-art" label={LABEL}>
      <div className="card pd-card">
        <div className="pd-head"><p className="pd-title"><Groups stack parts={['Job J-1042', 'New 50-gal gas heater']} /></p><Pill tone="orange">Part on order</Pill></div>
        <ol className="pd-log">
          <li className="pd-problem"><span className="pd-time">{DELAY.problem.time}</span><span className="pd-mark"><i className="pd-dot pd-red" /></span><span className="pd-text"><Groups parts={DELAY.problem.text} /></span></li>
          <li className="pd-moved"><ol>{DELAY.steps.map(step => <li key={step.text[0]}>
            <span className="pd-time">{step.time}</span><span className="pd-mark">{step.who ? <><Avatar initials={step.who} tone="sky" /><i className="pd-dot pd-green pd-phone-dot" /></> : <i className="pd-dot pd-green" />}</span>
            <span className="pd-text"><Groups parts={step.text} /></span>
            {step.done && <Done className="pd-done" />}
          </li>)}</ol></li>
        </ol>
      </div>
      <div className="pd-note"><Chip name="phone" tone="blue" size="md" /><p>{d(DELAY.note)}</p></div>
    </Drawing>
  </Section>
}
