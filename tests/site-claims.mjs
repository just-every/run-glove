// What the homepage may say. A visitor who follows the README must find every promise in the tool, so the page names
// what the tool does not do and what a part needs, and no text, label or picture description promises more.
import assert from 'node:assert/strict'

/** Claims the tool does not keep today, wherever they stand on the page: copy, drawings' labels or search words. */
const UNTRUE = [
  [/glove answers (your|the|every)/i, 'Glove answers a call or text'],
  [/automated assistant|first ring|around the clock|24\/7/i, 'an assistant answers the phone'],
  [/tap to pay|card reader|paid on site|payment on site|financing/i, 'card payments on site'],
  [/customer texted|confirmation text|on-my-way text/i, 'texts that send themselves'],
  [/lands in quickbooks|quickbooks online/i, 'live bookkeeping sync'],
  [/\bETA\b|live location|route map/i, 'a live position or arrival time'],
  [/billed monthly|\/mo\b|renews itself|books itself/i, 'plans that bill, renew or book themselves'],
]

/** What an owner must read before they start. */
const SAID = [
  [/You answer the phone and type what the customer says/, 'a person answers the phone'],
  [/What it doesn’t do:<\/b> answer your phone or your texts, payroll, GPS hardware or marketing campaigns/, 'the limits, the phone first'],
  [/Phones and customer links work once Glove is online/, 'phones and links need Glove online'],
  [/in your own Cloudflare account/, 'online means the owner’s own account'],
  [/Texts need your own Twilio number/, 'texts need the owner’s own number'],
  [/Tested so far with made-up files only/, 'move-in is not proven on a real export'],
  [/test mode only, so no real card is charged/, 'cards are test mode only'],
]

export function honestHomepage(html) {
  // React puts comments between text pieces; they are not words a visitor reads.
  const page = html.replace(/<!--.*?-->/g, '').replace(/&#x27;/g, '’')
  assert.match(page, /<title>Glove — First call to final invoice<\/title>/, 'the title names what the page shows')
  for (const [claim, what] of UNTRUE) assert.doesNotMatch(page, claim, `the homepage does not promise ${what}`)
  for (const [words, what] of SAID) assert.match(page, words, `the homepage says that ${what}`)
  assert.equal(page.match(/>Next<\//g)?.length, 1, 'one line, marked Next, holds what is not finished')
}
