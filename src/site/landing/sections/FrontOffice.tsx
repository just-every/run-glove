import { CALL } from '../job'
import { Chip, Copy, d, Drawing, Groups, Note, Pill, Section } from '../parts'
import '../../styles/sections/front-office.css'

// 7:42 am: a person in the office takes Ellen's call and types it in on Ellen's record (COMM-007), makes job J-1041
// from the call (BOOK-005) and books Luis (GLOVE-05). Ringing the owner's phones for every caller is COMM-009, tried
// with a stand-in for Twilio only. The booking page for customers is BOOK-002.
const LABEL = `The office logs Ellen Brooks’s call at 7:42 am. ${CALL.map(([field, value]) => `${field}: ${value.replace(' · ', ', ')}`).join('. ')} Then “Create job from call”. The job it makes, J-1041, is booked: Ellen Brooks, 418 Cedar Hollow Dr; leaking water heater; Tue, Oct 20, 11:00 am to 12:30 pm with Luis in Van 3; the original call is kept with the job.`

export function FrontOffice() {
  return <Section id="front-office" className="front-office">
    <Copy id="front-office" eyebrow="7:42 am · Front office" title={<>Take the call.<br /> Book the visit.</>}
      note={<>
        <Note icon="phone">Online, with your own Twilio number, Glove also rings the phones you choose for every caller, new customers included. If nobody picks up, the call waits on your desk until someone calls back. No assistant answers. Twilio bills you for the calls. Tested only with a stand-in for Twilio, never with a real provider or a real call.</Note>
        <Note icon="calendar">Once Glove is online, customers can also book a free time themselves, for the services you publish. Glove sends them no message, so you confirm it.</Note>
      </>}>
      You answer the phone and type what the customer says. Glove turns the call into a job, and you book the technician.
    </Copy>
    <Drawing className="fo-art" label={LABEL}>
      <div className="card fo-call">
        <div className="fo-call-head"><Chip name="phone" tone="solid" size="lg" /><p className="fo-call-title"><Groups stack parts={['Log a call', 'Ellen Brooks']} /></p><p className="fo-call-time">7:42 am</p></div>
        <dl className="fo-form">{CALL.map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{d(value)}</dd></div>)}</dl>
        <p className="fo-actions"><span className="drawn-button">Log call</span><span className="drawn-button drawn-main">Create job from call</span></p>
      </div>
      <div className="card fo-job">
        <div className="fo-job-head"><Chip name="doc" tone="solid" size="lg" /><p className="card-title">Job J-1041</p><Pill>Booked</Pill></div>
        <ul className="fo-rows">
          <li><Chip name="user" tone="blue" /><p><Groups parts={['Ellen Brooks', '418 Cedar Hollow Dr']} /></p></li>
          <li><Chip name="wrench" tone="orange" /><p>Leaking water heater</p></li>
          <li><Chip name="calendar" tone="purple" /><p><Groups parts={['Tue, Oct 20 · 11:00 am–12:30 pm', 'Luis · Van 3']} /></p></li>
          <li><Chip name="phone" tone="green" /><p>The original call, kept with the job</p></li>
        </ul>
      </div>
    </Drawing>
  </Section>
}
