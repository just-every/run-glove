import { pantryEdge } from './fixtures/pantry.mjs'

/** The provider edge for the agent journey: one synthetic US company in Pantry. */
const pantry = pantryEdge({ currency: 'USD', booksStart: '2020-01-01', taxCodes: [] })
export default { async fetch(request) { return await pantry.answer(request) ?? new Response(null, { status: 502 }) } }
