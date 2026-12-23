import { SiteFooter } from '../shell/SiteFooter'
import { SiteHeader } from '../shell/SiteHeader'
import { Hero } from './Hero'
import { Closing } from './sections/Closing'
import { Dispatch } from './sections/Dispatch'
import { FrontOffice } from './sections/FrontOffice'
import { Interlude } from './sections/Interlude'
import { MoveIn } from './sections/MoveIn'
import { Needs } from './sections/Needs'
import { PartDelay } from './sections/PartDelay'
import { Payments } from './sections/Payments'
import { Plans } from './sections/Plans'
import { TechApp } from './sections/TechApp'
import '../styles/site.css'
import '../styles/hero.css'
import '../styles/landing.css'
import '../styles/cards.css'

/**
 * run-glove.com's homepage: one invented job, Ellen Brooks's water heater, from the call to a year of Comfort Club
 * (job.ts), told only with what the tool does. The hero; the call at 7:42 am; dispatch at 8:05; the technician's phone
 * at 10:52; the late part at 12:40 pm; the Van 3 interlude; the invoice on Thursday; the maintenance plan's year;
 * moving in; what each part needs, what is next and the limits; the closing with the footer. A drawing may be tidier
 * than the real screen, but shows no function, field or result the tool does not have; CONTRACT.md's "Homepage claims"
 * names the clauses behind each one. Painted art appears only in the hero, the interlude, the closing and the
 * technician's photos; every other drawing is HTML, CSS and inline SVG.
 */
export function Landing() {
  return <>
    <SiteHeader overArt />
    <main id="main">
      <Hero />
      <FrontOffice />
      <Dispatch />
      <TechApp />
      <PartDelay />
      <Interlude />
      <Payments />
      <Plans />
      <MoveIn />
      <Needs />
      <Closing />
    </main>
    <SiteFooter />
  </>
}
