export { MailRejections } from './glove/mail-rejections'
// Local-only Worker entry. vite.config.ts loads it only for `vite dev`; the
// deployed main stays src/server.ts, and `rer build` refuses any output that
// contains the dev layer. It adds dev sign-in, personas and the Dev product label.
import worker from './server'
import { withDevIdentity } from './modules/operator-auth/dev/index.mjs'
import { authConfig, changesNativeSession, renewOfflineSession, runtimeBindings, type Bindings } from './auth.server'
import { devPersonas } from './dev-personas'
import { withDevAi } from './modules/ai/dev/index.mjs'
import { fontDocumentResponse } from './base/font-response'
import { fontLinks } from './base/font-head'

const development = withDevAi<Bindings, typeof worker>(worker, { bindings: runtimeBindings })
const dev = withDevIdentity<Bindings, typeof worker>(development, { bindings: runtimeBindings, config: authConfig, personas: devPersonas })

// The dev layer answers its one-click sign-in, its hand-off page and its sign-in refusal itself; they get the look
// (/fonts/fonts.css) that auth.server.ts gives the deployed sign-in pages, once.
const look = fontLinks.find(link => link.rel === 'stylesheet')!.href
export default {
  ...dev,
  async fetch(request, env, execution) {
    const url = new URL(request.url)
    let response = await dev.fetch!(request, env, execution)
    if (url.pathname === '/auth/dev/enter' && changesNativeSession(response)) response = renewOfflineSession(response, url)
    if (!['/signin', '/__dev/key', '/auth/dev/enter'].includes(url.pathname) || (await response.clone().text()).includes(look)) return response
    return (await fontDocumentResponse(response))!
  },
} satisfies ExportedHandler<Bindings>
