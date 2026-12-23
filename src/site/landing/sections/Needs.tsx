import type { ReactNode } from 'react'
import { links } from '../../shell/links'
import { Chip, Copy, Icon, type IconName, Section } from '../parts'
import '../../styles/sections/needs.css'

// What each part of the page needs before it works for a company that installs Glove: nothing but the computer (DATA-004),
// Glove online on the owner's own hosting (DATA-003), or an account the owner already has or opens. Then the one thing
// being worked on, marked "Next", and the limits, worded as the contract's Boundaries.
const Need = ({ icon, tone, title, children }: { icon: IconName; tone: 'green' | 'blue' | 'purple'; title: string; children: ReactNode }) =>
  <li className="card nd-card"><Chip name={icon} tone={tone} size="lg" /><h3>{title}</h3>{children}</li>

export function Needs() {
  return <Section id="needs" className="needs">
    <Copy id="needs" eyebrow="Before you start" title="What you need.">
      Glove is free and needs no account to try. Hosting, email, texts, calls and maps come from your own accounts, at their prices.
    </Copy>
    <ul className="nd-cards">
      <Need icon="check" tone="green" title="Just your computer">
        <p>The whole office side: customers, quotes, the day board, stock, jobs, invoices, plans and a morning list of what needs you. Your records stay on that one computer, and only it can open them. A second desk needs Glove online.</p>
      </Need>
      <Need icon="phone" tone="blue" title="Glove online">
        <p>Technicians’ phones, quote links and the booking page need Glove on the internet, in your own Cloudflare account. People sign in by email, so you also need an email service and your own web domain. It starts empty: what you typed in on your computer does not move over by itself. This part is new, and no company’s online Glove has passed our full check yet.</p>
        <a href={`${links.docs}/hosting`}>How to put it online</a>
      </Need>
      <Need icon="message" tone="purple" title="Your own accounts">
        <p>Email and texts work only once Glove is online. You can email quotes and approved invoices through your own email service. Texts need your own Twilio number, a US number, and each customer’s yes. Maps need a Google Maps key. Your own AI agent can help too; prices and payments wait for you.</p>
        <a href={`${links.docs}/agents`}>Use your own agent</a>
      </Need>
    </ul>
    <p className="card nd-next"><b className="pill pill-orange">Next</b><span>Card payments through your own Stripe account. Not ready yet: today only Stripe’s test mode works, so you cannot charge a real card.</span></p>
    <p className="card nd-limits"><span className="nd-limits-icon"><Icon name="wrench" /></span><span><b>What it doesn’t do:</b> answer your phone or your texts, keep your live QuickBooks up to date (you download a CSV), payroll, GPS hardware or marketing campaigns. Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST. It can’t bill in euros, pounds or any other currency, and has no VAT. <a href={`${links.docs}/limits`}>Read the limits</a></span></p>
  </Section>
}
