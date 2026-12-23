import { BLEED, Done, Groups, Painting } from '../parts'

// The painted plate, Van 3 stocked at Ellen's house with the new heater on a hand truck, and the van's stock line
// (STOCK-001) over it as HTML.
export function Interlude() {
  return <section className="interlude" aria-label="Van 3 at Ellen's house: all remaining parts on board">
    <Painting className="interlude-art" name="interlude" widths={BLEED} sizes="100vw" />
    <p className="interlude-badge" aria-hidden="true"><Done className="done-lg" /><Groups parts={['Van 3', 'All remaining parts on board']} /></p>
  </section>
}
