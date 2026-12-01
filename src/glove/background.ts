import { remindUnbilled } from './unbilled-reminders'
import { deliverCalendars } from './calendar-sync'
import { runReminders } from './reminders'
import { runRecurringBilling } from './billing-scheduler'
import { runtimeBindings, type Bindings } from '../auth.server'
import { runRoutingJobs } from './routing'
import { expireReplayCalls } from '../modules/agent-door/index.ts'

/** Worker's bounded background passes; opening a page never runs them. */
export async function runBackground(env: Bindings, at: string) {
  const db = runtimeBindings(env).DB
  await expireReplayCalls({ options: { db }, now: () => Date.parse(at) })
  await remindUnbilled(db, at)
  await deliverCalendars(db)
  await runRoutingJobs(db, at)
  await runRecurringBilling(db, at, env)
  await runReminders(env, at)
}
