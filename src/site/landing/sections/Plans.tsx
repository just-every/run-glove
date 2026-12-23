import type { CSSProperties } from 'react'
import { MONTHS, PLAN, PLAN_EVENTS } from '../job'
import { Avatar, Chip, Copy, d, Drawing, Groups, Section } from '../parts'
import '../../styles/sections/plans.css'

// Ellen's 12 months of Comfort Club (PLAN-002): what is left on the plan, and each included visit on the due list until
// a technician completes it (PLAN-004). A person books the visit or offers the times, and records the renewal; nothing
// is charged by itself. The strip is built from job.ts, with the plan's end past Sep. At 1290 px and under it is a list.
const LABEL = `Ellen’s 12 months: ${PLAN_EVENTS.map(e => `${e.date}, ${e.text}`).join('; ')}.`

export function Plans() {
  return <Section id="plans" className="plans">
    <div className="pl-top">
      <Copy id="plans" eyebrow="Next 12 months · Maintenance plans" title="No plan visit forgotten.">
        Each visit in a customer’s plan goes on a list when it is due, and stays there until it is done. Book it yourself or, once Glove is online, give the customer times to choose from.
      </Copy>
      <Drawing className="pl-plan-wrap" label={`${PLAN.name}, ${PLAN.price}: ${PLAN.visits.replace(/ · /g, ', ')}. ${PLAN.member}: ${PLAN.left.replace(' · ', ', ')}.`}>
        <div className="card pl-plan">
          <div className="pl-plan-head"><Chip name="calendar" tone="purple" size="lg" /><div><p className="card-title">{d(`${PLAN.name} · ${PLAN.price}`)}</p><p className="pl-soft"><Groups parts={PLAN.visits.split(' · ')} /></p></div></div>
          <p className="pl-member"><Avatar initials="EB" tone="sky" /><Groups parts={[<b>{PLAN.member}</b>, ...PLAN.left.split(' · ')]} /></p>
        </div>
      </Drawing>
    </div>
    <Drawing className="pl-strip-wrap" label={LABEL}>
      <div className="card pl-strip">
        <div className="pl-year">
          {PLAN_EVENTS.map(event => <div key={event.tag} className={`pl-callout${event.month === 12 ? ' pl-callout-end' : ''}`} style={{ '--m': event.month } as CSSProperties}>
            <p className={`pl-tag pl-${event.tone}`}>{d(event.tag)}</p>
            <i className={`pl-stem pl-${event.tone}`} />
          </div>)}
          <ol className="pl-axis">{MONTHS.map((month, i) => { const event = PLAN_EVENTS.find(e => e.month === i)
            return <li key={month} className={event ? `pl-${event.tone}` : ''}><i /><b>{month}</b></li> })}
            <li className="pl-end pl-purple"><i /><b>Oct</b></li></ol>
        </div>
        <ol className="pl-list">{PLAN_EVENTS.map(e => <li key={e.tag} className={`pl-${e.tone}`}><i /><b>{e.date}</b><span>{d(e.text)}</span></li>)}</ol>
      </div>
    </Drawing>
  </Section>
}
