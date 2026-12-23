import type { CSSProperties } from 'react'
import { BOARD, clock, LANES, PARTS_CHECK, TOMORROW, type Lane, type Visit } from '../job'
import { Avatar, Chip, Copy, d, Done, Drawing, Groups, Icon, Pill, Section } from '../parts'
import '../../styles/sections/dispatch.css'

// 8:05 am: the day board (DISP-001), Van 3's stock against the day's jobs as the technician's phone lists it
// (STOCK-001) and the office's check of tomorrow's visits (AGENT-002). Every visit sits at its true start and end on an even 8 am-2 pm grid, with the now line at 8:05
// and each technician's booked hours out of 8. At 900 px and under the board becomes one row per technician: Luis's
// open, the others folded.
const SPAN = BOARD.to - BOARD.from
const at = (hour: number) => `${((hour - BOARD.from) / SPAN) * 100}%`
const HOURS = Array.from({ length: SPAN + 1 }, (_, i) => BOARD.from + i)
const hourLabel = (h: number) => h === 8 ? '8 am' : h === 12 ? '12 pm' : String(((h + 11) % 12) + 1)
const load = (lane: Lane) => `${lane.hours.toFixed(1)} / 8 h`

/** A visit the 8:05 now line crosses: its text starts clear of the line (dispatch.css .dp-now). */
const under = (v: Visit) => v.start <= BOARD.now && BOARD.now < v.end
const visitLabel = (lane: Lane) => lane.visits.map(v => `${v.job}, ${v.name}, ${clock(v.start)} to ${clock(v.end)}`).join('; ')
const LABEL = `The board for ${BOARD.day} at 8:05 am: ${LANES.length} technicians, and ${BOARD.waiting} jobs waiting to book. ${LANES.map(l => `${l.tech} in ${l.van}, ${l.hours} of 8 hours booked: ${visitLabel(l)}`).join('. ')}. On Luis’s phone, 11:00 am, J-1041: all remaining parts on board. ${PARTS_CHECK.map(part => part.replace(' · ', ', ')).join('; ')}. In the office, Ready for Tomorrow: ${TOMORROW.join(', ')}.`

export function Dispatch() {
  return <Section id="dispatch" className="dispatch">
    <Copy id="dispatch" eyebrow="8:05 am · Dispatch" title="Checked before the van rolls.">See who is booked, who has room and what still waits. Keep your van stock in Glove: technicians see on their phone whether today’s parts are on board, and the day before, you see which visits are short on parts or not confirmed.</Copy>
    <Drawing className="dp-art" label={LABEL}>
      <div className="card dp-board">
        <p className="dp-day"><b>{BOARD.day}</b><span className="dp-count">{d(` · ${LANES.length} technicians`)}</span><span className="dp-waiting">Waiting to book <b>{BOARD.waiting}</b></span></p>
        <div className="dp-grid">
          <div className="dp-axis">{HOURS.map(h => <span key={h} style={{ left: at(h) }}>{hourLabel(h)}</span>)}</div>
          {LANES.map(lane => <div className="dp-lane" key={lane.tech}>
            <div className="dp-tech"><Avatar initials={lane.initials} tone={lane.tint} /><div><p>{d(`${lane.tech} · ${lane.van}`)}</p><p className="dp-load"><i style={{ '--load': lane.hours / 8 } as CSSProperties} />{load(lane)}</p></div></div>
            <div className="dp-track">{lane.visits.map(v => <p key={v.job} className={`dp-visit${v.ours ? ' dp-ours' : ''}${under(v) ? ' dp-now' : ''}`} style={{ left: at(v.start), width: `calc(${at(v.end)} - ${at(v.start)} - 4px)`, '--clear': under(v) ? (BOARD.now - v.start) / SPAN : undefined } as CSSProperties}>
              <span className="dp-job">{v.job}</span><span>{v.work}</span></p>)}</div>
          </div>)}
          <div className="dp-lines" aria-hidden="true">{HOURS.map(h => <i key={h} style={{ left: at(h) }} />)}{HOURS.slice(0, -1).map(h => <i key={`${h}h`} className="dp-half" style={{ left: at(h + .5) }} />)}<b style={{ left: at(BOARD.now) }} /></div>
        </div>
        <ul className="dp-list">{LANES.map((lane, i) => <li key={lane.tech}>
          <details open={i === 0}>
            <summary tabIndex={-1}><Avatar initials={lane.initials} tone={lane.tint} /><span className="dp-who"><b>{lane.tech}</b>{d(` · ${lane.van} · ${load(lane)}`)}</span><Icon name="chevron" className="dp-fold" /></summary>
            <ol>{lane.visits.map(v => <li key={v.job} className={v.ours ? 'dp-mine' : ''}><span className="dp-when">{clock(v.start)} – {clock(v.end)}</span><Groups parts={[<b>{v.name}</b>, v.work]} /></li>)}</ol>
            <p className="dp-more">{lane.later} more after 2 pm</p>
          </details>
        </li>)}</ul>
      </div>
      <div className="card dp-van">
        <div className="dp-van-head"><Chip name="box" tone="solid" size="lg" /><div><p className="dp-van-who">{d('On Luis’s phone · 11:00 am')}</p><p className="dp-van-title">J-1041, water heater</p></div><Pill>All parts on board</Pill></div>
        <ul className="dp-checks">{PARTS_CHECK.map(item => <li key={item}><Done /><span>{d(item)}</span></li>)}
          <li className="dp-tomorrow"><Chip name="calendar" tone="orange" size="sm" /><span><b>In the office: Ready for Tomorrow</b><Groups parts={TOMORROW} /></span></li></ul>
      </div>
    </Drawing>
  </Section>
}
