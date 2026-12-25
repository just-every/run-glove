import { callingCode, fullNumber, mainNumber, plainNumber } from '../glove/voice/written'

/** A phone number as people read it: "+1 312 555 0201". Other countries' numbers keep the way they were written. */
export const shownNumber = (number: string) => number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1 $2 $3')
/** Who rang, as far as the call says. */
export const callerName = ({ caller, passedOn }: { caller: string | null; passedOn?: boolean }) => caller ? shownNumber(caller) : passedOn ? 'Came through your main number' : 'Number withheld'
/** A customer whose number a caller's may be, with the contact it is saved for. */
export const reachedAs = ({ name, contact }: { name: string; contact?: string }) => contact ? `${name} (${contact})` : name
/** A sentence whose phone numbers stay on one line. */
export const unbroken = (sentence: string) => sentence.replace(/(\d) (?=\d)/g, '$1\u00a0')
/** The phone a person typed, as Glove saves it. One without a country code is in the same country as `near`. A short number, an extension or anything else that cannot be read stays as typed, for the server to refuse. */
export function typedPhone(typed: string, near: string) {
  const plain = plainNumber(typed), whole = plain.replace(/\D/g, '').length >= 9 && mainNumber(typed) === typed
  return whole && fullNumber(typed, callingCode(near)) || plain
}
