import { CurrencyContext } from './controls'
import { TextInbox } from './sms-inbox'
import { WebsiteRequestNotices } from './website-requests'
import { useEffect, useState } from 'react'
import branding from '../branding.json'
import { PendingCommandContext, roleName, today, useGlove, type Glove } from './api'
import { Empty } from './controls'
import { Glyph, type GlyphName } from './glyphs'
import { Dispatch } from './dispatch'
import { Quotes } from './quotes'
import { Jobs } from './jobs'
import { Customers } from './customers'
import { Invoices } from './invoices'
import { MoveIn } from './movein'
import { Activity } from './activity'
import { Team } from './team'
import { Today } from './today'
import { Calls } from './calls/screen'
import { MissedCallNotice, MissedCallsPage } from './missed-calls'
import { can } from './roles'
import { Stock } from './stock'
import { Reports } from './reports'
import { forgetDay } from './offline-day'
import { forgetPush, OwnerPush } from './push'
import { Rules, RuleNotices } from './rules'
import { MarginWarnings } from './costing'
import { TechnicianApp, VisitsWaiting } from './technician'
import './style'

// The desk (owner, dispatcher, office, agent, viewer) and the technician's
// phone share one sign-in; the role decides which one opens. The desk is a
// white left rail (the glove lockup, the screens, the business and the person
// at its foot) beside the work; on a phone the rail folds into a menu.

const primary = [['today', 'Today', 'home'], ['dispatch', 'Dispatch', 'calendar'], ['quotes', 'Quotes', 'doc'], ['jobs', 'Jobs', 'clipboard'], ['invoices', 'Invoices', 'receipt'], ['customers', 'Customers', 'people'], ['inbox', 'Text inbox', 'doc']] as const
const more = [['reports', 'Reports', 'chart'], ['stock', 'Stock', 'box'], ['rules', 'Rules', 'bolt'], ['move-in', 'Move in', 'download'], ['activity', 'Activity', 'pulse'], ['calls', 'Calls', 'phone'], ['team', 'Team', 'gear']] as const
// An owner who also does the work, linked to a technician, opens the technician's own screen from the desk.
const myVisits = ['my-visits', 'My visits', 'clipboard'] as const
const views = [...primary, ...more, myVisits].map(([id]) => id as string)
const initials = (name: string) => name.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase()

async function signOut(actor: Glove['actor']) {
  forgetDay()
  await forgetPush(actor)
  await fetch('/auth/signout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {})
  window.location.href = '/signin'
}

export function GloveApp() {
  const { state: s, loadError, busy, notice, setNotice, run, refresh, unconfirmed, retry, keptAt } = useGlove()
  const [hashView, setView] = useState(''), [focus, setFocus] = useState('')
  const [picked, setPicked] = useState({ date: '', on: '' }), [menu, setMenu] = useState(false)
  useEffect(() => {
    const read = () => { const [name, id = ''] = window.location.hash.slice(1).split('/'); setView(views.includes(name) ? name : ''); setFocus(id) }
    read(); window.addEventListener('hashchange', read); return () => window.removeEventListener('hashchange', read)
  }, [])
  // The saved toast leaves after a few seconds.
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 4000); return () => window.clearTimeout(timer) }, [notice])
  // The day chosen on Dispatch holds for the day it was chosen: a page left open overnight opens on the new day.
  const dayNow = today(s?.business[0]?.timezone ?? 'America/Chicago'), date = picked.on === dayNow ? picked.date : dayNow
  if (!s) return <main className="glove-app loading" aria-busy="true"><p role="status">{loadError || 'Loading your work…'}</p>{loadError && <button onClick={() => void refresh()}>Try again</button>}</main>
  if (s.actor.role === 'technician' || s.actor.role === 'subcontractor') return <CurrencyContext.Provider value={s.business[0]?.currency}><TechnicianApp s={s} refresh={refresh} keptAt={keptAt} signOut={() => void signOut(s.actor)} /></CurrencyContext.Provider>
  const onSite = s.actor.role === 'owner' && s.technicians.some(t => t.active && t.operatorId === s.actor.id)
  if (onSite && hashView === 'my-visits') return <CurrencyContext.Provider value={s.business[0]?.currency}><TechnicianApp s={s} refresh={refresh} keptAt={keptAt} signOut={() => void signOut(s.actor)} desk /></CurrencyContext.Provider>
  const setup = !s.business.length, reports = s.actor.reads.includes('reports')
  // Before the business exists, /app opens on Team, where setup starts; after it, the owner's home is Today (REPORT-001).
  const view = hashView || (s.actor.role === 'owner' ? (setup ? 'team' : 'today') : 'dispatch')
  const shown = primary.filter(([id]) => id !== 'today' || ((reports || s.missedCalls) && !setup))
  const link = ([id, label, glyph]: readonly [string, string, GlyphName]) => <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined} onClick={() => setMenu(false)}><Glyph name={glyph} /><span>{label}</span></a>
  const here = [...primary, ...more].find(([id]) => id === view)?.[1] ?? 'Menu'
  return <CurrencyContext.Provider value={s.business[0]?.currency}><PendingCommandContext.Provider value={unconfirmed}><div className={`glove-app${menu ? ' menu-open' : ''}`} aria-busy={busy}>
    <aside className="rail">
      <a className="brand" href="#dispatch"><img className="brand-mark" src="/brand/mark.svg" alt="" width="30" height="30" /><span data-rer-name>{branding.name}</span></a>
      <button className="menu-toggle" aria-expanded={menu} aria-controls="main-nav" onClick={() => setMenu(!menu)}><Glyph name={menu ? 'close' : 'menu'} /><span>{here}</span></button>
      <nav className="nav" id="main-nav" aria-label="Main">
        <div className="nav-group">{[...shown, ...(onSite ? [myVisits] : [])].map(link)}</div>
        <details className="nav-more" key={view} open={more.some(([id]) => id === view)}>
          <summary>Manage</summary>
          <div className="nav-group">{more.filter(([id]) => id !== 'calls' || can(s.actor, 'voice.configure')).map(link)}</div>
        </details>
      </nav>
      <div className="account">
        {s.business[0]?.name && <p className="business-name">{s.business[0].name}</p>}
        <div className="who"><span className="avatar" aria-hidden="true">{initials(s.actor.name)}</span><span><strong>{s.actor.name}</strong><span className="muted">{s.actor.roleName ?? roleName(s.actor.role)}</span></span></div>
        <button className="quiet" onClick={() => void signOut(s.actor)}>Sign out</button>
      </div>
    </aside>
    <main className="workspace">
      {unconfirmed && <div className="problem" role="alert"><strong>The last action's result did not come back.</strong><p>Retry sends exactly the same action; if it already happened, you get its recorded result instead of a second one.</p><button onClick={() => void retry()}>Retry</button></div>}
      {notice && <p className="notice-line" role="status">{notice}</p>}
      {onSite && <VisitsWaiting actorId={s.actor.id} refresh={refresh} />}
      <MarginWarnings s={s} />
      <RuleNotices s={s} />
      <WebsiteRequestNotices s={s} />
      {view !== 'today' && <MissedCallNotice s={s} />}
      {setup && <section className="first-run" aria-labelledby="first-run-title"><h2 id="first-run-title">Set up {branding.name}</h2><ol>
        <li><span>{s.actor.role === 'owner' ? <a href="#team">Add your business name and booking timezone</a> : 'The owner adds the business name and booking timezone'}</span></li>
        <li><span><a href="#team">Add your price book and technicians, and invite your team</a></span></li>
        <li><span><a href="#customers">Add a customer and site</a>, or <a href="#move-in">move in from your old system</a></span></li>
        <li><span>{s.actor.role === 'owner' ? <><a href="#team">Say how customers pay you</a>: a bank account or payment link on your invoices, and in how many days</> : 'The owner says how customers pay: a bank account or payment link on the invoices'}</span></li>
      </ol></section>}
      {view === 'dispatch' && (s.technicians.length || !setup ? <Dispatch s={s} run={run} date={date} setDate={day => setPicked({ date: day, on: dayNow })} /> : <div className="page"><section className="titlebar"><div><h1>Dispatch</h1></div></section><Empty title="No technicians yet" glyph="calendar"><a href="#team">Add them in Team</a>, then book their visits here.</Empty></div>)}
      {view === 'today' && (reports && !setup ? <Today s={s} run={run} /> : setup ? <Empty title="Nothing to show yet">Today fills in once the business is set up.</Empty> : s.missedCalls ? <MissedCallsPage s={s} run={run} /> : <Empty title="Today is the owner's dashboard">Your role does not read the business's figures.</Empty>)}
      {view === 'quotes' && <Quotes s={s} run={run} />}
      {view === 'jobs' && <Jobs key={focus} s={s} run={run} focus={focus} />}
      {view === 'invoices' && <Invoices key={focus} s={s} run={run} focus={focus} />}
      {view === 'inbox' && <TextInbox s={s} run={run} />}
      {view === 'customers' && <Customers key={focus} s={s} run={run} focus={focus} />}
      {view === 'reports' && <Reports s={s} run={run} />}
      {view === 'rules' && <Rules s={s} run={run} />}
      {view === 'stock' && <Stock s={s} run={run} />}
      {view === 'move-in' && <MoveIn s={s} run={run} />}
      {view === 'activity' && <Activity s={s} />}
      {view === 'calls' && (setup ? <div className="page"><section className="titlebar"><div><h1>Calls</h1></div></section><Empty title="Set up the business first" glyph="phone">Calls ring in your business’s name and hours. Save the business in Team, then come back here.</Empty></div> : <Calls s={s} run={run} focus={focus} />)}
      {view === 'team' && <Team s={s} run={run} refresh={refresh} />}
    </main>
  </div></PendingCommandContext.Provider></CurrencyContext.Provider>
}
