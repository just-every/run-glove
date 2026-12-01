import { createFileRoute } from '@tanstack/react-router'
import { HydrationUnit } from '../base/hydration/unit'
import { CustomerHub } from '../ui/customer-hub'

export const Route = createFileRoute('/customer-hub')({
  head: () => ({ meta: [{ title: 'Your customer hub' }, { name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }] }),
  component: () => <HydrationUnit><CustomerHub /></HydrationUnit>,
})
