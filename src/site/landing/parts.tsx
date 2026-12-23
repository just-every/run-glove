// The pieces every section is made of. Text in the drawings is real text; the drawings are HTML, CSS and inline
// SVG (styles/cards.css and styles/sections), never screenshots. Sample data is one US business (Austin, Texas) and
// one job, Ellen Brooks's water heater, from Tue, Oct 20, 2026 (job.ts).
import type { ReactNode } from 'react'

/** A section of the homepage: its own band of paper with the faint orange and blue corner glows the desk draws. */
export const Section = ({ id, className, children }: { id: string; className: string; children: ReactNode }) =>
  <section id={id} className={`band ${className}`} aria-labelledby={`${id}-title`}><div className="site-wrap">{children}</div></section>

/** A section's words: the eyebrow (clock time, then the product area), the one-size heading, the subhead and, where the
 * section needs something first, a Note saying what. */
export const Copy = ({ id, eyebrow, title, children, note }: { id: string; eyebrow: string; title: ReactNode; children: ReactNode; note?: ReactNode }) =>
  <div className="copy"><p className="eyebrow">{d(eyebrow)}</p><h2 id={`${id}-title`}>{title}</h2><p className="lede">{children}</p>{note}</div>

/** What a section needs before it works, or what has not been tried yet, under its subhead. */
export const Note = ({ icon, children }: { icon: IconName; children: ReactNode }) => <p className="note"><Icon name={icon} /><span>{children}</span></p>

/** A drawing of the product: its text is real, and a screen reader hears it once, through the label. */
export const Drawing = ({ label, className, children }: { label: string; className: string; children: ReactNode }) =>
  <div className={className} role="img" aria-label={label}><div aria-hidden="true" className="drawing">{children}</div></div>

/** A painted plate: AVIF, then WebP, at the widths public/site holds; `phone` swaps in a crop on narrow screens. */
export function Painting({ name, widths, sizes, className, phone, eager = false }: { name: string; widths: number[]; sizes: string; className?: string; phone?: { name: string; widths: number[]; media: string }; eager?: boolean }) {
  const set = (n: string, ws: number[], ext: string) => ws.map(w => `/site/${n}-${w}.${ext} ${w}w`).join(', ')
  return <picture className={className}>
    {phone && <source media={phone.media} type="image/avif" srcSet={set(phone.name, phone.widths, 'avif')} sizes="100vw" />}
    {phone && <source media={phone.media} type="image/webp" srcSet={set(phone.name, phone.widths, 'webp')} sizes="100vw" />}
    <source type="image/avif" srcSet={set(name, widths, 'avif')} sizes={sizes} />
    <img src={`/site/${name}-1536.webp`} srcSet={set(name, widths, 'webp')} sizes={sizes} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" fetchPriority={eager ? 'high' : undefined} />
  </picture>
}

/** The widths every full-bleed plate ships at, up to 3072 for 1920 and 2560 screens at 1.2-2x. */
export const BLEED = [768, 1152, 1536, 2304, 3072]

const PATHS = {
  phone: <path d="M6.6 3.5h2.6l1.4 3.8-1.9 1.3a10.6 10.6 0 0 0 6.7 6.7l1.3-1.9 3.8 1.4v2.6a2 2 0 0 1-2.1 2A15.4 15.4 0 0 1 4.6 5.6a2 2 0 0 1 2-2.1z" />,
  doc: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M8.5 14h.01M12 14h.01M15.5 14h.01M8.5 17h.01M12 17h.01" /></>,
  wrench: <path d="M14.6 6.1a4.2 4.2 0 0 0-5.3 5.4L4 16.8 7.2 20l5.3-5.3a4.2 4.2 0 0 0 5.4-5.3l-2.6 2.6-2.5-.6-.6-2.5z" />,
  card: <><rect x="3" y="5.5" width="18" height="13" rx="2.2" /><path d="M3 10h18M6.5 14.5h4" /></>,
  box: <><path d="m12 3 8 4.4v9.2L12 21l-8-4.4V7.4z" /><path d="m4 7.4 8 4.4 8-4.4M12 11.8V21M8 5.2l8 4.4" /></>,
  bars: <path d="M6.5 19v-5M12 19V9.5M17.5 19V5.5" />,
  clipboard: <><path d="M9 3.5h6v3H9z" /><path d="M7.4 5H5.5v15.5h13V5h-1.9" /><path d="M9 11h6M9 14.5h6M9 18h3.5" /></>,
  user: <><circle cx="12" cy="8.3" r="3.6" /><path d="M5 20a7 7 0 0 1 14 0z" /></>,
  message: <><path d="M4 5.5h16v11H9.5L5.5 20v-3.5H4z" /><path d="M8 9.5h8M8 12.8h5" /></>,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 6.5 8 6.2 8-6.2" /></>,
  file: <><path d="M6 3.5h8.8l3.2 3.2v13.8H6z" /><path d="M9.2 10h5.6M9.2 13.5h5.6M9.2 17h3.6" /></>,
  check: <path d="m5.5 12.6 4.2 4.2 8.8-9.3" />,
  chevron: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
} satisfies Record<string, ReactNode>
export type IconName = keyof typeof PATHS

/** A stroke icon, 24 by 24. */
export const Icon = ({ name, className = '' }: { name: IconName; className?: string }) => <svg className={`icon ${className}`.trim()} viewBox="0 0 24 24">{PATHS[name]}</svg>

/** An icon in a tinted round chip: `tone` picks the tint and the ink. */
export const Chip = ({ name, tone, size = 'md' }: { name: IconName; tone: 'orange' | 'green' | 'blue' | 'purple' | 'red' | 'solid'; size?: 'sm' | 'md' | 'lg' }) => <span className={`chip chip-${tone} chip-${size}`}><Icon name={name} /></span>

/** The green check in its pale round, used for done steps. */
export const Done = ({ className = '' }: { className?: string }) => <span className={`done ${className}`.trim()}><Icon name="check" /></span>

/** A person, by initials, on their tint. */
export const Avatar = ({ initials, tone }: { initials: string; tone: 'peach' | 'mint' | 'sky' | 'lilac' | 'cream' | 'grey' }) => <span className={`avatar avatar-${tone}`}>{initials}</span>

/** Keeps what reads as one thing on one line: a hyphenated or ranged word ("tune-up", "555-0186", "8–10"), a number
 * and its unit ("10:05 am", "12 months", "50-gal gas"), a weekday, month or van and what follows it ("Thu, Oct 22",
 * "Oct 22", "Van 3"), an arrow with the word before it, a part and its count ("× 1"), and the names in TOGETHER. */
const TOGETHER = /\b(water heater|on board|visit left|visits left)\b/g
export const keep = (text: string) => text
  .replace(/(\w)([-–])(\w)/g, '$1$2\u2060$3')
  .replace(/(\d) (am|pm|h|visits|months|technicians|minutes)\b/g, '$1\u00a0$2')
  .replace(/ × (\d)/g, '\u00a0×\u00a0$1')
  .replace(/\bgal (gas)\b/g, 'gal\u00a0$1')
  .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(,?) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, '$1$2\u00a0$3')
  .replace(/\b(Van|check|Oct|Nov|Dec|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep) (\d)/g, '$1\u00a0$2')
  .replace(/ →/g, '\u00a0→')
  .replace(TOGETHER, phrase => phrase.replace(/ /g, '\u00a0'))

/** A phrase that never breaks inside, such as a card's subject ("New 50-gal gas heater"). */
export const glue = (text: string) => text.replace(/ /g, '\u00a0')

/** Text with its " · " separators set as spaced, softer middots, as the desk draws them. A separator stays at the end
 * of its line: the space before it does not break. For text that may wrap at a separator, use Groups. */
export const d = (text: string): ReactNode => text.includes(' · ') ? keep(text).split(' · ').flatMap((part, i) => i ? ['\u00a0', <span className="dot" key={i}>·</span>, ' ', part] : [part]) : keep(text)

/** Parts of a line with a " · " between them where they fit side by side. Where they do not, the next part starts its
 * own line and its separator falls in the clipped margin (cards.css .grp), so no line ever ends or starts on a "·".
 * `stack` sets the parts as a designed stack at phone widths: the first, the number or label, as a small meta line
 * over the subject. */
export const Groups = ({ parts, stack = false }: { parts: ReactNode[]; stack?: boolean }) =>
  <span className={stack ? 'grp grp-stack' : 'grp'}><span className="grp-in">{parts.map((part, i) =>
    <span key={i} className="grp-part"><span className="grp-dot">·</span><span className="grp-text">{typeof part === 'string' ? d(part) : part}</span></span>)}</span></span>

export const Pill = ({ children, tone = 'green' }: { children: ReactNode; tone?: 'green' | 'orange' | 'red' }) => <span className={`pill pill-${tone}`}>{children}</span>
export const Chevron = () => <Icon name="chevron" className="chevron" />

/** The hand-drawn orange accent strokes the desk puts beside the headline and the hero cards. */
export const Sparks = ({ className }: { className: string }) => <svg className={`sparks ${className}`} viewBox="0 0 60 60" aria-hidden="true"><path d="M8 34 34 12M18 44 50 34M14 54l30 2" /></svg>

/** The brush underline under a word. */
export const Brush = () => <svg className="brush" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d="M3 9.5C46 6.8 118 5 197 6.5" /></svg>

/** The hero's small tile of the day board: three technicians' rows, Ellen's visit in orange and the now line. */
export const DayTile = ({ className }: { className: string }) => <svg className={`day-tile ${className}`} viewBox="0 0 96 81">
  <rect width="96" height="81" className="day-ground" />
  <path className="day-hour" d="M24 0v81M48 0v81M72 0v81" />
  <rect className="day-visit" x="6" y="11" width="22" height="15" rx="3.5" /><rect className="day-ours" x="40" y="11" width="34" height="15" rx="3.5" />
  <rect className="day-visit" x="14" y="33" width="28" height="15" rx="3.5" /><rect className="day-visit" x="54" y="33" width="30" height="15" rx="3.5" />
  <rect className="day-visit" x="6" y="55" width="38" height="15" rx="3.5" /><rect className="day-visit" x="62" y="55" width="26" height="15" rx="3.5" />
  <path className="day-now" d="M35 4v73" />
</svg>
