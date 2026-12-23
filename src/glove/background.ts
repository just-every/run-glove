import { remindUnbilled } from './unbilled-reminders'
import { deliverCalendars } from './calendar-sync'
import { runReminders } from './reminders'
import { runRecurringBilling } from './billing-scheduler'
import { operatorAuth, runtimeBindings, type Bindings } from '../auth.server'
import { runRoutingJobs } from './routing'
import { runAgreementRenewals } from './agreements'
import { runReviewRequests } from './review-requests'
import { runReviewTool } from './review-link'
import { expireReplayCalls } from '../modules/agent-door/index.ts'
import { expireSignInRows } from '../modules/operator-auth/index.mjs'

/** Worker's bounded background passes; opening a page never runs them. */
export async function runBackground(env: Bindings, at: string) {
  env = runtimeBindings(env)
  const db = env.DB
  await runAgreementRenewals(db, at)
  await remindUnbilled(db, at)
  await deliverCalendars(db)
  await runRoutingJobs(db, at)
  await runRecurringBilling(db, at, env)
  await runReminders(env, at)
  await runReviewRequests(env, at)
  await expireReplayCalls({ options: { db }, now: Date.now })
  await expireSignInRows(db)
  await operatorAuth(env).expireLimits()
  // Last, so a slow receiver holds nothing else up.
  await runReviewTool(env)
}
