import type { CSSProperties, ReactNode } from 'react'
import { Avatar, Chevron, Chip, DayTile, Icon, Pill, Sparks } from './parts'

// The day's jobs held up in the glove, each at its place on the 1536 x 1024 canvas (centre, size, tilt). Tue, Oct 20:
// Ellen Brooks's leaking water heater is booked for 11:00 with Luis in Van 3, who arrives at 10:52; Ellen accepts the
// $1,850 quote; the heater is on order and the visit is moved to Thursday; the repair's $412.00 check is recorded; the
// Comfort Club plan has one visit left. The sections below follow the same job (job.ts).
const Card = ({ x, y, w, h, a, tone = '', children }: { x: number; y: number; w: number; h: number; a: number; tone?: string; children: ReactNode }) =>
  <div className={`hc ${tone}`.trim()} style={{ '--x': x, '--y': y, '--w': w, '--h': h, '--a': `${a}deg` } as CSSProperties}>{children}</div>

export function HeroCards() {
  return <div className="hero-cards" role="img" aria-label="Work in Glove:a service call about a leaking water heater, booked for 11:00 am; Luis in Van 3 arrived at 10:52 am; a $1,850 quote accepted; a part on order and the visit moved to Thursday, Oct 22, because the part is late; a $412.00 check recorded for the repair, nothing due; and a maintenance plan with one visit left, next on Apr 22">
    <div aria-hidden="true">
      <Sparks className="sparks-a" /><Sparks className="sparks-b" /><Sparks className="sparks-c" />
      <Card x={1018.5} y={217.4} w={301} h={131} a={-10.2}>
        <Chip name="phone" tone="solid" size="lg" />
        <div className="hc-text"><p className="hc-title">New service call</p><p className="hc-sub">Leaking water heater</p><Pill>Booked 11:00 am</Pill></div>
      </Card>
      <Card x={1212} y={355} w={382} h={111} a={4.4}>
        <Avatar initials="LR" tone="peach" />
        <div className="hc-text"><p className="hc-title">Luis <span className="dot">·</span> Van 3</p><p className="hc-sub">Arrived 10:52 am</p></div>
        <DayTile className="hc-day" />
      </Card>
      <Card x={968.6} y={470.8} w={308} h={115} a={-6.1}>
        <Chip name="doc" tone="blue" size="lg" />
        <div className="hc-text"><p className="hc-title">Quote $1,850</p><Pill>Accepted</Pill></div>
      </Card>
      <Card x={1350} y={543} w={306} h={114} a={5.4} tone="hc-blush">
        <Chip name="box" tone="orange" size="lg" />
        <div className="hc-text"><p className="hc-title">Part on order</p><p className="hc-sub">Moved to Thu, Oct 22</p><p className="hc-sub">Why: part is late</p></div>
        <Chevron />
      </Card>
      <Card x={1053} y={612} w={344} h={95} a={4.7}>
        <Chip name="file" tone="green" size="lg" />
        <div className="hc-text"><p className="hc-title">Check recorded</p><p className="hc-sub">Repair $412.00 <span className="dot">·</span> $0 due</p></div>
        <span className="hc-ok"><Icon name="check" /></span>
      </Card>
      <Card x={1154.7} y={743.2} w={348} h={103} a={6.1}>
        <Chip name="calendar" tone="purple" size="lg" />
        <div className="hc-text"><p className="hc-title">Maintenance plan</p><p className="hc-sub">1 visit left <span className="dot">·</span> next Apr 22</p></div>
        <Chevron />
      </Card>
    </div>
  </div>
}
