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
  [/furnace tune-up/i, 'two kinds of visit in one plan'],
]

/** What an owner must read before they start. */
const SAID = [
  [/You answer the phone and type what the customer says/, 'a person answers the phone'],
  [/What it doesn’t do:<\/b> answer your phone or your texts, keep your live QuickBooks up to date \(you download a CSV\), payroll, GPS hardware or marketing campaigns/, 'the limits, the phone first'],
  [/Phones and customer links work once Glove is online/, 'phones and links need Glove online'],
  [/A second desk needs Glove online/, 'only one computer opens a local Glove'],
  [/in your own Cloudflare account/, 'online means the owner’s own account'],
  [/an email service and your own web domain/, 'online needs mail and a domain'],
  [/no company’s online Glove has passed our full check yet/, 'online is not proven'],
  [/Online, with your own Twilio number, Glove also rings the phones you choose for every caller/, 'calls need Glove online and the owner’s own number'],
  [/the call waits on your desk until someone calls back\. No assistant answers\./, 'a person calls back and nothing answers for them'],
  [/Tested only with a stand-in for Twilio, never with a real provider or a real call/, 'calls are not proven with a real provider'],
  [/Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST\. It can’t bill in euros, pounds or any other currency, and has no VAT\./, 'other currencies and VAT are missing'],
  [/you can email the approved invoice from Glove/, 'an approved invoice can be emailed'],
  [/Glove sends them no message, so you confirm it/, 'a booking on the page sends no confirmation'],
  [/technicians see on their phone whether today’s parts are on board/, 'where the parts list is'],
  [/Until you do, a US invoice shows no tax/, 'tax rates are the owner’s to enter'],
  [/Email and texts work only once Glove is online/, 'a local Glove sends nothing'],
  [/Texts need your own Twilio number/, 'texts need the owner’s own number'],
  [/Tested so far with made-up files only/, 'move-in is not proven on a real export'],
  [/today only Stripe’s test mode works, so you cannot charge a real card/, 'cards are test mode only'],
]

export function honestHomepage(html) {
  // React puts comments between text pieces; they are not words a visitor reads.
  const page = html.replace(/<!--.*?-->/g, '').replace(/&#x27;/g, '’')
  assert.match(page, /<title>Glove — First call to final invoice<\/title>/, 'the title names what the page shows')
  for (const [claim, what] of UNTRUE) assert.doesNotMatch(page, claim, `the homepage does not promise ${what}`)
  for (const [words, what] of SAID) assert.match(page, words, `the homepage says that ${what}`)
  assert.equal(page.match(/>Next<\//g)?.length, 1, 'one line, marked Next, holds what is not finished')
}

/** The Run page starts Glove on one computer, where no mail or text leaves it, with or without a provider. */
export function honestRunPage(html) {
  assert.match(html, /it sends no email or texts\. Those need Glove online\./, 'the Run page says a local Glove sends nothing')
  assert.doesNotMatch(html, /until you set up a mail provider/, 'the Run page does not promise mail from a local Glove')
}
