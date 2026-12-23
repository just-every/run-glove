import { OPTIONS } from '../job'
import { Chip, Copy, d, Done, Drawing, glue, Icon, Note, Section } from '../parts'
import { SIGNATURE } from '../signature'
import '../../styles/sections/tech-app.css'

// 10:52 am: Luis at the tank with no signal in the garage (FIELD-001). The arrival, photos, checklist, parts used and
// the customer's signature wait on the phone and send later (FIELD-002, GLOVE-06, GLOVE-08). The options are not on
// this phone: Ellen picks and signs them on the quote link the office makes (QUOTE-001, QUOTE-002), on the card
// beside it. The photos are painted; the plate's lettering is HTML.
const Photo = ({ name }: { name: string }) => <picture>
  <source type="image/avif" srcSet={`/site/photo-${name}-106.avif 1x, /site/photo-${name}-212.avif 2x`} />
  <img src={`/site/photo-${name}-106.webp`} srcSet={`/site/photo-${name}-106.webp 1x, /site/photo-${name}-212.webp 2x`} alt="" width="106" height="119" loading="lazy" decoding="async" />
</picture>
/** What the phone says beside work it still holds. */
const Waiting = () => <span className="ta-waiting">Waiting to send</span>

const PHONE = 'Job J-1041 on Luis’s phone, with no signal: “Offline, 8 items waiting to send”. Arrival recorded on this phone, waiting to send. 3 photos: the tank’s rusted base, the drain valve and the data plate. Checklist: gas off and leak stopped, both waiting to send. Materials used: drain valve, 1; anode rod, 1. Customer signature: Ellen Brooks.'
const QUOTE = `The quote link Ellen opens at home: ${OPTIONS.map(o => `${o.tier}, ${o.what}, ${o.price}`).join('; ')}. Ellen chooses Better and signs. The office sees: Quote $1,850, accepted.`

export function TechApp() {
  return <Section id="tech-app" className="tech-app">
    <Copy id="tech-app" eyebrow="10:52 am · On site" title={<>No signal?<br /> Keep working.</>}
      note={<Note icon="phone">Phones and customer links work once Glove is online. A quote needs a signal, and you write what customers agree to when they sign one.</Note>}>
      Open the visit before you drive in. Arrival, photos, checklist, parts and the customer’s signature stay on the phone and send when it reconnects.
    </Copy>
    <Drawing className="ta-phone-wrap" label={PHONE}>
      <div className="ta-phone">
        <div className="ta-screen">
          <div className="ta-status"><span>11:41</span><i className="ta-island" /><span className="ta-icons"><span className="ta-none">No signal</span><b /></span></div>
          <div className="ta-head"><Icon name="chevron" className="ta-back" /><p>J-1041</p><span className="ta-offline">Offline — 8 items waiting to send.</span></div>
          <div className="ta-body">
            <div className="ta-card ta-arrived"><Done /><p>Arrival recorded on this phone</p><Waiting /></div>
            <div className="ta-card"><p className="ta-h">3 photos</p><div className="ta-photos"><Photo name="tank" /><Photo name="valve" /><span className="ta-plate"><Photo name="plate" /><span className="ta-plate-text">MFG 2014<br />50 GAL<br />NAT GAS</span></span></div></div>
            <div className="ta-card"><p className="ta-h">Checklist</p><ul className="ta-checks"><li><Done />Gas is off<Waiting /></li><li><Done />Leak stopped<Waiting /></li></ul></div>
            <div className="ta-card"><p className="ta-h">Materials used</p><ul className="ta-checks"><li>{d('Drain valve × 1')}</li><li>{d('Anode rod × 1')}</li></ul></div>
            <div className="ta-card"><p className="ta-h">Customer signature</p><div className="ta-sign"><svg viewBox="0 0 260 80"><path d={SIGNATURE} /></svg></div><p className="ta-signed">Ellen Brooks</p></div>
          </div>
        </div>
      </div>
    </Drawing>
    <Drawing className="ta-side" label={QUOTE}>
      <div className="card ta-quote">
        <div className="ta-quote-head"><Chip name="doc" tone="blue" size="lg" /><div><p className="ta-note-title">New water heater</p><p className="ta-note-sub">Ellen’s quote link</p></div></div>
        <ul className="ta-options">{OPTIONS.map(o => <li key={o.tier} className={o.picked ? 'ta-picked' : ''}><i className="ta-radio" /><span>{d(`${o.tier} · ${glue(o.what)}`)}</span><b>{o.price}</b></li>)}</ul>
        <p className="drawn-button drawn-main">Sign and approve selected work</p>
      </div>
      <div className="card ta-note"><Chip name="doc" tone="green" size="lg" /><div><p className="ta-note-title">{d('Quote · $1,850')}</p><p className="ta-note-sub">Accepted by Ellen Brooks</p></div><span className="ta-ok"><Icon name="check" /></span></div>
    </Drawing>
  </Section>
}
