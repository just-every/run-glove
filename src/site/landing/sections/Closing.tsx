import { Actions } from '../../shell/Actions'
import { BLEED, d, Icon, Painting } from '../parts'

// The promise again over the shop at dusk with the fleet home, and two figures from the Today screen in the sky: the
// day's completed jobs and what customers still owe on approved invoices (REPORT-001).
export function Closing() {
  return <section className="closing" aria-labelledby="closing-title">
    <div className="site-wrap closing-copy">
      <h2 id="closing-title">Know what’s done<br /> and what’s owed.</h2>
      <p className="closing-sub">Open source field service software for plumbing, HVAC, electrical and home service pros.</p>
      <Actions demo={false} />
      <p className="closing-licence">Free and open source, MIT licensed.</p>
    </div>
    <div className="closing-scene">
      <Painting className="closing-art" name="closing" widths={BLEED} sizes="100vw" phone={{ name: 'closing-phone', widths: [420, 840], media: '(max-width: 900px)' }} />
      <div className="closing-cards" role="img" aria-label="Tuesday's close on the Today screen: 31 jobs completed, receivables $14,820">
        <p className="cc cc-jobs" aria-hidden="true"><span className="chip chip-green chip-md"><Icon name="check" /></span>31 completed</p>
        <p className="cc cc-owed" aria-hidden="true"><span className="chip chip-blue chip-md"><Icon name="doc" /></span><span>{d('Receivables · $14,820')}</span></p>
      </div>
    </div>
  </section>
}
