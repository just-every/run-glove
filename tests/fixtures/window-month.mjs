// One month of an invented New Zealand window cleaner: its bills, the bank's exports, and the
// ledger worked out by hand. Nothing here is computed from Glove.
export const month = { from: '2036-11-01', to: '2036-11-30' }

/** Each bill as [key, customer, price before 15% GST, day approved]. */
export const BILLS = [
  ['A', 'Mere Tapsell', '100.00', '02'], ['B', 'Kowhai Lane Cafe', '200.00', '02'], ['C', 'Harbourside Dental Ltd', '400.00', '03'], ['D', 'Rata Books', '160.00', '03'],
  ['E', 'Rata Bakery', '160.00', '04'], ['F', 'Tui Motel', '300.00', '04'], ['G', 'Harbourside Dental Ltd', '400.00', '08'],
]

const HEAD = ['Created date / time : 16 November 2036 / 09:12:44', 'Bank 12; Branch 3000; Account 0000000-00 (Business)', '', 'Date,Unique Id,Tran Type,Cheque Number,Payee,Memo,Amount']
const KOWHAI = '2036/11/05,2036110501,CREDIT,,KOWHAI LANE CAFE,windows,230.00'
const MERE = '2036/11/06,2036110601,CREDIT,,M TAPSELL,thanks,115.00'
const DENTAL = '2036/11/09,2036110901,CREDIT,,HARBOURSIDE DENTAL,INV {C},460.00'
const RATA = '2036/11/11,2036111101,CREDIT,,RATA,WINDOWS,184.00'
const MOTEL = '2036/11/12,2036111201,CREDIT,,TUI MOTEL,part,200.00'
const FUEL = '2036/11/12,2036111202,DEBIT,,Z ENERGY TARANAKI ST,fuel,-86.40'
const MOTEL_REST = '2036/11/16,2036111601,CREDIT,,TUI MOTEL,rest,145.00'
/** `{C}` in a line stands for that bill's number. */
export const exportsOf = number => {
  const csv = rows => [...HEAD, ...rows].join('\r\n').replace(/\{(\w)\}/g, (_, key) => number(key))
  return {
    first: csv([KOWHAI, MERE, DENTAL, RATA, MOTEL, FUEL]),
    // The next download overlaps the first by some days.
    second: csv([DENTAL, RATA, MOTEL, FUEL, MOTEL_REST]),
    // The same money as another program words it, under another account name.
    reworded: csv([KOWHAI, '2036/11/09,77001,CREDIT,,HARBOURSIDE DENTAL,windows,460.00', RATA, MOTEL, MOTEL_REST]),
  }
}

/** The month's ledger by hand: [kind, day, cents, customer, bills]. */
export const SENT = [
  ['invoice', '02', 11500, 'Mere Tapsell', 'A'], ['invoice', '02', 23000, 'Kowhai Lane Cafe', 'B'], ['invoice', '03', 46000, 'Harbourside Dental Ltd', 'C'], ['invoice', '03', 18400, 'Rata Books', 'D'],
  ['invoice', '04', 18400, 'Rata Bakery', 'E'], ['invoice', '04', 34500, 'Tui Motel', 'F'], ['invoice', '08', 46000, 'Harbourside Dental Ltd', 'G'],
  ['payment', '05', 23000, 'Kowhai Lane Cafe', 'B'], ['payment', '06', 11500, 'Mere Tapsell', 'A'], ['payment', '09', 46000, 'Harbourside Dental Ltd', 'C'],
  ['payment', '11', 18400, 'Rata Books', 'D'], ['payment', '12', 20000, 'Tui Motel', 'F'], ['payment', '16', 14500, 'Tui Motel', 'F'],
]
/** The move on the 23rd adds two entries and changes none. */
export const MOVE = [['refund', '23', 18400, 'Rata Books', 'D'], ['payment', '23', 18400, 'Rata Bakery', 'E']]
