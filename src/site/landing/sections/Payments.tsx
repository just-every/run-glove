import { COSTING, INVOICE } from '../job'
import { Chip, Copy, d, Done, Drawing, Groups, Note, Section } from '../parts'
import '../../styles/sections/payments.css'

// Thursday 10:05 am: the install's invoice prepared from the job and approved (GLOVE-09), the check the office records
// against it (PAY-004), the job's costs against its estimate (COST-004) and the CSV for the books (GLOVE-09). A person can
// email the approved invoice (COMM-001). No card is charged here: live card payments are the page's one "Next" line (sections/Needs.tsx).
const LABEL = `Invoice ${INVOICE.number} for Ellen Brooks, approved: ${INVOICE.line.join(' ')}; total ${INVOICE.total}; payment recorded, ${INVOICE.paid}, ${INVOICE.how}; amount due ${INVOICE.due}. Job J-1042, estimate and actual: ${COSTING.map(([row, value]) => `${row} ${value}`).join('; ')}. Export approved invoices: download CSV.`

export function Payments() {
  return <Section id="payments" className="payments">
    <Copy id="payments" eyebrow="Thursday 10:05 am · Invoices" title={<>Billed from<br /> the job.</>}
      note={<>
        <Note icon="mail">Once Glove is online and your email service is connected, you can email the approved invoice from Glove.</Note>
        <Note icon="doc">Enter your sales tax rates first. Until you do, a US invoice shows no tax.</Note>
      </>}>
      The invoice starts from the accepted quote and the work done. Approve it, print it or save it as a PDF, then record the check, cash or transfer. You always see who still owes you.
    </Copy>
    <Drawing className="pay-art" label={LABEL}>
      <div className="card pay-invoice">
        <div className="pay-head"><Chip name="doc" tone="orange" size="lg" /><p className="card-title"><Groups stack parts={[INVOICE.number, 'Ellen Brooks']} /></p></div>
        <dl className="pay-lines"><div><dt>{d(INVOICE.line[0])}</dt><dd>{INVOICE.line[1]}</dd></div><div className="pay-balance"><dt>Total</dt><dd>{INVOICE.total}</dd></div></dl>
        <p className="pay-paid"><Done className="pay-paid-ok" /><Groups parts={[<b>Payment recorded</b>, `${INVOICE.paid} by ${INVOICE.how}`]} /></p>
        <p className="pay-due"><span>Amount due</span><b>{INVOICE.due}</b></p>
      </div>
      <div className="card pay-costing">
        <div className="pay-head"><Chip name="bars" tone="blue" size="lg" /><p className="card-title"><Groups parts={['Estimate and actual', 'J-1042']} /></p></div>
        <table><tbody>{COSTING.map(([row, value]) => <tr key={row}><th>{row}</th><td>{value}</td></tr>)}</tbody></table>
      </div>
      <div className="card pay-export"><Chip name="file" tone="green" size="lg" /><p><Groups parts={[<b>For your books</b>, 'Download CSV']} /></p></div>
    </Drawing>
  </Section>
}
