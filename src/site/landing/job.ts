// The one invented job the homepage follows end to end, with only what the tool does: Ellen Brooks's leaking 50-gal gas
// water heater at Oak Street Plumbing & Air in Austin, Texas. Tue, Oct 20, 2026: Ellen calls at 7:42 am and the office
// types the call in and books Luis in Van 3 for 11:00 am-12:30 pm (J-1041); Luis arrives at 10:52 am, with no signal in
// the garage, and the $412.00 repair is paid by check; Ellen signs the $1,850 heater from a quote link (J-1042). At
// 12:40 pm the heater is on order and Maya moves the install from Wed, Oct 21 to Thu, Oct 22 and says why. Thursday
// it is invoiced, and Ellen buys the Comfort Club, whose next visit is due Apr 22. Every figure on the page is here.

/** The 8 am-2 pm board for Tue, Oct 20 at 8:05 am: 6 technicians, 31 visits (the closing's "31 jobs completed"). */
export const BOARD = { day: 'Tue, Oct 20', from: 8, to: 14, now: 8 + 5 / 60, waiting: 2 }
export type Visit = { start: number; end: number; job: string; name: string; work: string; ours?: boolean }
export type Lane = { initials: string; tint: 'peach' | 'sky' | 'mint' | 'lilac' | 'cream'; tech: string; van: string; visits: Visit[]; later: number; hours: number }
/** `later` is the visits after 2 pm; `hours` is everything booked for the day, out of 8. */
export const LANES: Lane[] = [
  { initials: 'LR', tint: 'peach', tech: 'Luis', van: 'Van 3', later: 3, hours: 7, visits: [
    { start: 8.5, end: 10, job: 'J-1024', name: 'Ortiz', work: 'Drain clearing' },
    { start: 11, end: 12.5, job: 'J-1041', name: 'Brooks', work: 'Water heater', ours: true }] },
  { initials: 'PS', tint: 'sky', tech: 'Priya', van: 'Van 2', later: 2, hours: 6.5, visits: [
    { start: 8, end: 9.5, job: 'J-1025', name: 'Chen', work: 'AC tune-up' },
    { start: 10.5, end: 11.5, job: 'J-1026', name: 'Patel', work: 'Faucet' },
    { start: 12.5, end: 13.5, job: 'J-1027', name: 'Nguyen', work: 'Furnace' }] },
  { initials: 'MO', tint: 'mint', tech: 'Marcus', van: 'Van 1', later: 3, hours: 6, visits: [
    { start: 9, end: 10.5, job: 'J-1028', name: 'Kim', work: 'AC repair' },
    { start: 11.5, end: 13, job: 'J-1029', name: 'Lopez', work: 'Sewer camera' }] },
  { initials: 'DW', tint: 'lilac', tech: 'Dana', van: 'Van 4', later: 3, hours: 7.5, visits: [
    { start: 8, end: 9, job: 'J-1030', name: 'Reed', work: 'Disposal' },
    { start: 9.5, end: 11, job: 'J-1031', name: 'Shah', work: 'Thermostat' },
    { start: 12, end: 13.5, job: 'J-1032', name: 'Grant', work: 'AC tune-up' }] },
  { initials: 'TJ', tint: 'cream', tech: 'Tom', van: 'Van 5', later: 2, hours: 6, visits: [
    { start: 8.5, end: 10.5, job: 'J-1033', name: 'Moore', work: 'Repipe' },
    { start: 11, end: 12, job: 'J-1034', name: 'Ali', work: 'Toilet' },
    { start: 12.5, end: 13.5, job: 'J-1035', name: 'Fox', work: 'Softener' }] },
  { initials: 'AB', tint: 'peach', tech: 'Ana', van: 'Van 6', later: 2, hours: 5.5, visits: [
    { start: 9, end: 10, job: 'J-1036', name: 'Ruiz', work: 'Sump pump' },
    { start: 10.5, end: 12, job: 'J-1037', name: 'Bell', work: 'Duct repair' },
    { start: 12.5, end: 13.5, job: 'J-1038', name: 'West', work: 'AC tune-up' }] },
]

/** 12-hour clock for a decimal hour: 8.5 -> "8:30". */
export function clock(hour: number) {
  const h = Math.floor(hour), m = Math.round((hour - h) * 60)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`
}

/** What the office logs on Ellen's record before it makes the job from the call. */
export const CALL: [string, string][] = [
  ['Log', 'Call · customer called us'],
  ['Outcome', 'Answered · 4 minutes'],
  ['What was said', 'Water heater is leaking all over the garage. Gas, about 12 years old. The valve is turned off.'],
]

/** Van 3's stock against J-1041's materials, as Luis's phone lists it, and the office's check of tomorrow's visits. */
export const PARTS_CHECK = ['Drain valve × 1 · on board', 'Anode rod × 1 · on board']
export const TOMORROW = ['27 of 29 visits ready', '1 short on parts', '1 not confirmed']

/** The options on Ellen's quote link; Ellen signs Better, the hero's "Quote $1,850 · Accepted". */
export const OPTIONS = [
  { tier: 'Good', what: '40-gal gas', price: '$1,450' },
  { tier: 'Better', what: '50-gal gas', price: '$1,850', picked: true },
  { tier: 'Best', what: 'Tankless', price: '$4,200' },
]

/** 12:40 pm: the heater is on order, and Maya, the dispatcher, moves the install by hand. The job keeps every step. */
export const DELAY = {
  problem: { time: '12:40 pm', text: ['The heater is not in stock', 'Maya orders it: PO-0012'] },
  steps: [
    { time: '12:44 pm', text: ['Install moved', 'Wed, Oct 21 → Thu, Oct 22', '8–10 am'], who: 'MK' },
    { time: '12:44 pm', text: ['Reason: the heater arrives Thursday morning'] },
    { time: '12:46 pm', text: ['Maya called Ellen', 'Call logged on the job'], done: true },
  ] as { time: string; text: string[]; who?: string; done?: boolean }[],
  note: 'Called Ellen. Thursday 8 to 10 works. The side gate will be open.',
}

/** Thursday: the install's invoice, paid by a check the office records, and the job's costs. Labor is 3.5 h at a $90
 * loaded cost: estimated ($1,850 - $1,130) / $1,850 = 38.9%, actual ($1,850 - $315 - $884) / $1,850 = 35.2%. */
export const INVOICE = {
  number: 'INV-0041', line: ['50-gal gas water heater, installed', '$1,850.00'], total: '$1,850.00',
  paid: '$1,850.00', how: 'check 2046', due: '$0.00',
}
export const COSTING: [string, string][] = [['Revenue before tax', '$1,850.00'], ['Labor', '$315.00'], ['Materials at cost', '$884.00'], ['Estimated margin', '38.9%'], ['Actual margin', '35.2%']]

/** Comfort Club over Ellen's 12 months. A plan includes one kind of visit, evenly spaced from the day it is sold (Oct 22
 * and Apr 22), and ends the day before its anniversary. The first is done; the second stays listed until it is. */
export const PLAN = { name: 'Comfort Club', price: '$228', visits: '12 months · 2 AC tune-ups · 15% off repairs', member: 'Ellen Brooks', left: '1 of 2 visits left · next Apr 22' }
export const MONTHS = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep']
export type PlanEvent = { month: number; date: string; text: string; tag: string; tone: 'purple' | 'green' | 'orange' }
export const PLAN_EVENTS: PlanEvent[] = [
  { month: 0, date: 'Oct 22', text: 'Plan sold to Ellen', tag: 'Oct 22 · Plan sold', tone: 'purple' },
  { month: 1, date: 'Nov 12', text: 'First tune-up done', tag: 'Nov 12 · First tune-up done', tone: 'green' },
  { month: 6, date: 'Apr 22', text: 'Second tune-up due, on the list until it is done', tag: 'Apr 22 · Second tune-up due, listed until done', tone: 'orange' },
  { month: 12, date: 'Oct 21', text: 'Plan ends: ask Ellen, then record the renewal', tag: 'Plan ends Oct 21', tone: 'purple' },
]

/** What the preview of a Jobber export counts before anything is written. */
export const IMPORTED: [string, string][] = [['Customers', '412'], ['Properties', '437'], ['Rejected', '0']]
/** Columns Glove has no field for: the preview names them, and they stay in the original file. */
export const KEPT_IN_FILE = 'Tags, last service date'
/** Where the start line goes, the one start line every Run Edit Run page shows, and the alternative with Node. */
export const WHERE = 'Start Glove: paste this into Terminal on a Mac or Linux computer. On Windows, use WSL2, Microsoft’s free Linux add-on.'
export const START = 'curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-glove'
export const ALTERNATIVE = 'npx -y @runeditrun/rer dev just-every/run-glove'
