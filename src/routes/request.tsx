import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import type { PublicIntakeConfig } from '../glove/intake'
import { RequestForm } from '../ui/request-form'

const loadRequestPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { env } = await import('cloudflare:workers')
  const { runtimeBindings } = await import('../auth.server')
  const { admitted } = await import('../base/setup-state')
  const { publicIntake, publicIntakePath } = await import('../glove/intake')
  const { readServiceProfile } = await import('../glove/service-profile')
  const bindings = runtimeBindings(env as unknown as Parameters<typeof runtimeBindings>[0])
  const request = getRequest()
  const unavailable = 'Website requests are unavailable.'
  if (!admitted(request, bindings.AUTH_ORIGIN)) return { profile: null, config: null, initialError: unavailable }

  const [profile, response] = await Promise.all([
    readServiceProfile(bindings.DB),
    publicIntake(new Request(new URL(publicIntakePath, request.url)), bindings),
  ])
  if (response?.ok) return { profile, config: await response.json() as PublicIntakeConfig, initialError: '' }
  const refusal = await response?.json() as { error?: { code: string; message: string } } | undefined
  const canContact = profile && (profile.phone || profile.email || profile.website)
  const initialError = canContact && refusal?.error?.code === 'INTAKE_DISABLED' ? '' : refusal?.error?.message ?? unavailable
  return { profile, config: null, initialError }
})

export const Route = createFileRoute('/request')({
  loader: () => loadRequestPage(),
  headers: () => ({ 'cache-control': 'no-store' }),
  head: () => ({ meta: [{ title: 'Request service' }, { name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }] }),
  component: () => <RequestForm {...Route.useLoaderData()} />,
})
