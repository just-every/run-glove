import { callingCode, fullNumber, mainNumber, plainNumber } from '../glove/voice/written'

/** A phone number as people read it: "+1 312 555 0201". Other countries' numbers keep the way they were written. */
export const shownNumber = (number: string) => number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1 $2 $3')
/** A sentence whose phone numbers stay on one line. */
export const unbroken = (sentence: string) => sentence.replace(/(\d) (?=\d)/g, '$1\u00a0')
/** The phone a person typed, as Glove saves it. One without a country code is in the same country as `near`; what cannot be read stays as typed, for the server to refuse. */
export function typedPhone(typed: string, near: string) {
  const whole = mainNumber(typed) === typed
  return whole && fullNumber(typed, callingCode(near)) || plainNumber(typed)
}
