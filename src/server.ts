export { MailRejections } from './glove/mail-rejections'
import { runBackground } from './glove/background'
import { withDemo } from './modules/demo/index.mjs'
import { seedDemo } from './demo'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { admitted, setupStateResponse } from './base/setup-state'
import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import firstRun from './first-run.json'
import { applyFirstRun } from './glove/first-run'
import { readServiceProfile } from './glove/service-profile'
import { authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'
import { gloveAgentResponse } from './glove/agent-door'
import { gloveResponse } from './glove/api'
import { scheduled as morningScheduled } from './glove/morning-email'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', (context) => context.json({ status: 'ok', ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

const worker = {
  async fetch(request, env, execution) {
    const agent = await gloveAgentResponse(request, env)
    if (agent) return agent
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const glove = await gloveResponse(request, env)
    if (glove) return glove
    const auth = await authResponse(request, env)
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const bindings = runtimeBindings(env)
    const state = await setupStateResponse(request, bindings)
    if (state) return state
    if (new URL(request.url).pathname === '/' && ['GET', 'HEAD'].includes(request.method)
      && admitted(request, bindings.AUTH_ORIGIN) && await readServiceProfile(bindings.DB)) {
      const session = request.headers.has('cookie') && await operatorAuth(bindings).getSession(request)
      return new Response(null, { status: 303, headers: { location: session ? '/app' : '/request', 'cache-control': 'no-store' } })
    }
    const lobby = await lobbyResponse(request, bindings, identity)
    if (lobby) return lobby
    return dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request)))
  },
  scheduled(controller: { scheduledTime: number }, env: Bindings, execution: { waitUntil(p: Promise<unknown>): void }) {
    morningScheduled(controller, env, execution)
    execution.waitUntil(runBackground(env, new Date(controller.scheduledTime).toISOString()))
  },
} satisfies ExportedHandler<Bindings>

export default withDemo<Bindings, typeof worker>(withFirstRun<Bindings, typeof worker>(worker, {
  content: (firstRun as { content?: FirstRunContent }).content,
  apply: applyFirstRun,
}), { seed: seedDemo })
