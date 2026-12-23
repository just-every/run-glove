/** A phone number as people read it: "+1 312 555 0201". Other countries' numbers keep the way they were written. */
export const shownNumber = (number: string) => number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1 $2 $3')
/** A sentence whose phone numbers stay on one line. */
export const unbroken = (sentence: string) => sentence.replace(/(\d) (?=\d)/g, '$1\u00a0')
/** What a person typed, as Glove saves it. */
export { plainNumber } from '../glove/voice/written'
