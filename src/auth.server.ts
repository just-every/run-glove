import { createDependencies } from './modules/dependencies/index.mjs'
import { createIdpOwnerClaimHandler, createOwnerClaimHandler } from './modules/owner-claim/index.mjs'
import { firstRunResponse } from './base/setup'
import { fontDocumentResponse } from './base/font-response'
import { AuthError, createOperatorAuth, createAuthHandler, createSignInHandler, devGate, devNotFound, type AuthConfig } from './modules/operator-auth/index.mjs'
import { operatorMail } from './mail.server.mjs'
import { offlineSessionCookie } from './glove/offline-session'
import branding from './branding.json'

// The edition's declared theme (public/rer-theme.css), as Base frames link it.
const theme = { href: '/rer-theme.css', productName: branding.name, accentColor: branding.primaryColor }

export interface Bindings {
 DB: D1Database
 MAIL_REJECTIONS?: DurableObjectNamespace
 /** Built browser files; hosted deploys run the Worker first (staticAssetResponse). */
 ASSETS?: Fetcher
 RER_DEPLOY_SOURCE?: string
 RER_DEPLOY_FINGERPRINT?: string
 RER_VERSION?: { id: string }
 IDENTITY_PROVIDER?: string
 AUTH_ORIGIN: string
 AUTH_LOCAL?: string
 RER_DEV_ORIGIN?: string
 /** Local runtimes only: the checkout's key gate and dev identity switch. Deploy refuses both. */
 RER_MODELS_SERVICE?: string
 RER_MODELS_KEY?: string
 RER_DEV_KEY?: string
 RER_DEV_IDENTITY?: string
 RER_BUSINESS_TRUST?: string
 AUTH_ALLOW_LIST?: string
 RER_OWNER_CLAIM_PUBLIC_KEYS?: string
 RER_OWNER_CLAIM_ISSUER?: string
 RER_OWNER_CLAIM_INSTALLATION_ID?: string
 RER_INSTALLATION_ID?: string
 RER_MANAGEMENT_ORIGIN?: string
 OWNER_EMAIL: string
 SESSION_SECRET: string
 SETUP_TOKEN?: string
 MAIL_PROVIDER?: 'none' | 'development' | 'rer' | 'resend' | 'sendgrid' | 'cloudflare'
 MAIL_RELAY_URL?: string
 MAIL_FROM?: string
 MAIL_API_KEY?: string
 MAIL_ACCOUNT_ID?: string
}

export const runtimeBindings = (env: Bindings): Bindings => env.RER_DEV_ORIGIN && env.AUTH_LOCAL === 'true' ? { ...env, AUTH_ORIGIN: env.RER_DEV_ORIGIN } : env
export const authConfig = (env: Bindings): AuthConfig => ({ dependencies: true, allowList: env.AUTH_ALLOW_LIST?.split(',').map(value => value.trim()).filter(Boolean), origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true', OWNER_EMAIL: env.OWNER_EMAIL, SESSION_SECRET: env.SESSION_SECRET, SETUP_TOKEN: env.SETUP_TOKEN, MAIL_FROM: env.MAIL_FROM, branding: { productName: branding.name, accentColor: branding.primaryColor, signInPath: '/signin', theme: theme.href } })

async function mailOffRefusal<T>(attempt: Promise<T>): Promise<T> {
 try { return await attempt }
 catch (error) {
  if (error instanceof AuthError && error.code === 'mail_unavailable') throw new AuthError('mail_off', error.status)
  throw error
 }
}

export function operatorAuth(env: Bindings) {
 const auth = createOperatorAuth({ db: env.DB, config: authConfig(env), mailSender: operatorMail(env), clientIp: request => request.headers.get('CF-Connecting-IP') ?? '' })
 if (env.MAIL_PROVIDER !== 'none') return auth
 return {
  ...auth,
  requestMagicLink: (request: Request, input: Parameters<typeof auth.requestMagicLink>[1]) => mailOffRefusal(auth.requestMagicLink(request, input)),
  invite: (request: Request, input: Parameters<typeof auth.invite>[1]) => mailOffRefusal(auth.invite(request, input)),
  requestStepUp: (request: Request, input: Parameters<typeof auth.requestStepUp>[1]) => mailOffRefusal(auth.requestStepUp(request, input)),
 }
}

const privateHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow' }

export function changesNativeSession(response: Response) {
 return response.headers.getSetCookie().some(cookie => /^(?:__Host-operator_session|operator_session_local_\d+)=/.test(cookie))
}

export function renewOfflineSession(response: Response, url: URL) {
 // This marker only invalidates the cached day. The native session remains
 // the sole credential, and the outbox stays bound to its capturing operator.
 const headers = new Headers(response.headers)
 const secure = url.protocol === 'https:' ? '; Secure' : ''
 headers.append('set-cookie', `${offlineSessionCookie(url)}=${crypto.randomUUID()}; Path=/; Max-Age=34560000; SameSite=Lax${secure}`)
 return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export async function authResponse(request: Request, original: Bindings): Promise<Response | null> {
 const env = runtimeBindings(original), url = new URL(request.url)
 if (url.pathname.startsWith('/.well-known/rer-') || url.pathname.startsWith('/auth/dependencies/')) {
  const linked = await createDependencies({ db: env.DB, origin: env.AUTH_ORIGIN, name: branding.name, provider: env.IDENTITY_PROVIDER, local: env.AUTH_LOCAL === 'true', auth: operatorAuth(env), claimOwner: token => createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp:()=>request.headers.get('CF-Connecting-IP')??''})(new Request(env.AUTH_ORIGIN+'/auth/owner-claim',{method:'POST',headers:{Host:new URL(env.AUTH_ORIGIN).host,Origin:env.AUTH_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({token})})) }).handle(request)
  if (linked) return linked
 }
 if (url.pathname === '/auth/owner-claim' && env.RER_OWNER_CLAIM_PUBLIC_KEYS) return createOwnerClaimHandler({ db: env.DB, authConfig: authConfig(env), clientIp: req => req.headers.get('CF-Connecting-IP') ?? '', issuer: env.RER_OWNER_CLAIM_ISSUER ?? '', installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID ?? '', appOrigin: env.AUTH_ORIGIN, expectedEmail: env.OWNER_EMAIL, publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) })(request)
 if (url.pathname === '/auth/owner-claim') return createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp:req=>req.headers.get('CF-Connecting-IP')??''})(request)
 // The key exchange answers only a local runtime holding RER_DEV_KEY.
 if (url.pathname === '/__dev/key') {
  const gate = env.AUTH_LOCAL === 'true' ? devGate({ key: env.RER_DEV_KEY, origin: env.AUTH_ORIGIN, local: true }) : null
  return (gate && await gate.exchange(request)) ?? devNotFound()
 }
 // The shared server-rendered sign-in page: plain forms that work before any script.
 if (url.pathname === '/signin') {
  const page = await createSignInHandler(operatorAuth(env), { defaultReturnTo: '/setup' })(request)
  if (page) return fontDocumentResponse(page)
 }
 if (url.pathname.startsWith('/auth/')) {
  const response = await fontDocumentResponse(await createAuthHandler(operatorAuth(env))(request))
  // A successful sign-in or sign-out can change who owns the current browser session.
  if (response && changesNativeSession(response)) return renewOfflineSession(response, url)
  return response
 }
 if (url.pathname === '/setup' || url.pathname === '/app' || url.pathname.startsWith('/app/')) {
  const setup = await firstRunResponse(request, env, operatorAuth(env), { theme })
  if (setup) return setup
 }
 // The app itself is the TanStack route; a signed-out visitor signs in first.
 if (url.pathname === '/app' && !await operatorAuth(env).getSession(request)) return renewOfflineSession(new Response(null, { status: 303, headers: { ...privateHeaders, location: '/signin?returnTo=%2Fapp' } }), url)
 return null
}
