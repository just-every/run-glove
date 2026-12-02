import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { HydrationUnit } from '../base/hydration/unit'
import { RequestForm } from '../ui/request-form'

const loadProfile = createServerFn({ method: 'GET' }).handler(async () => {
  const { env } = await import('cloudflare:workers')
  const { runtimeBindings } = await import('../auth.server')
  const { admitted } = await import('../base/setup-state')
  const { readServiceProfile } = await import('../glove/service-profile')
  const bindings = runtimeBindings(env as unknown as Parameters<typeof runtimeBindings>[0])
  return admitted(getRequest(), bindings.AUTH_ORIGIN) ? readServiceProfile(bindings.DB) : null
})

export const Route = createFileRoute('/request')({
  loader: () => loadProfile(),
  headers: () => ({ 'cache-control': 'no-store' }),
  head: () => ({ meta: [{ title: 'Request service' }, { name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }] }),
  component: RequestPage,
})

function RequestPage() {
  return <HydrationUnit><RequestForm profile={Route.useLoaderData()} /></HydrationUnit>
}
