import { connect } from 'cloudflare:sockets'
import { isIP } from 'node:net'

// Use public DNS names on the standard HTTPS port. Exclude ambiguous authority
// forms and fragments. The path and query may be private receiver credentials.
export function webhookDestination(endpoint: string): URL | null {
  try {
    const url = new URL(endpoint)
    if (!/^https:\/\/[^/@\\?#]+(?:[/?]|$)/i.test(endpoint) || endpoint.includes('#') ||
        url.protocol !== 'https:' || url.port || url.username || url.password || isIP(url.hostname) ||
        url.hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname)) return null
    return url
  } catch { return null }
}

// Special-purpose, local, multicast and reserved IPv4 networks. Reject the
// whole special-use range even where individual addresses have exceptions.
const nonPublicV4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const

const ipv4Number = (ip: string) => ip.split('.').reduce((value, octet) => value * 256 + Number(octet), 0)

function publicAddress(address: string, family: 4 | 6) {
  if (isIP(address) !== family || address.includes('%')) return false
  if (family === 4) {
    const value = ipv4Number(address)
    return !nonPublicV4.some(([network, bits]) => (value >>> (32 - bits)) === (ipv4Number(network) >>> (32 - bits)))
  }
  // Global unicast only. Exclude protocol assignments, documentation and
  // 6to4 (which embeds an IPv4 destination).
  const [first, second] = new URL(`https://[${address}]/`).hostname.slice(1, -1).split(':', 2).map(part => parseInt(part || '0', 16))
  return first >= 0x2000 && first < 0x4000 &&
    !(first === 0x2001 && (second < 0x0200 || second === 0x0db8)) &&
    first !== 0x2002 && !(first === 0x3fff && second < 0x1000)
}

type DnsAnswer = { Status?: number; TC?: boolean; Answer?: { type: number; data: string }[] }
type Resolution = { status: 'resolved'; addresses: string[] } | { status: 'dns' | 'refused' }

/** Refuse a mixed answer too. A failure to check either address family is not a pass. */
export async function resolveWebhook(hostname: string): Promise<Resolution> {
  try {
    const answers = await Promise.all(([4, 6] as const).map(async family => {
      const query = new URL('https://cloudflare-dns.com/dns-query')
      query.searchParams.set('name', hostname)
      query.searchParams.set('type', family === 4 ? 'A' : 'AAAA')
      const response = await fetch(query, { headers: { accept: 'application/dns-json' }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(4_000) })
      if (!response.ok) throw new Error('DNS query failed')
      const answer = await response.json<DnsAnswer>()
      if (answer.TC || (answer.Status !== 0 && answer.Status !== 3)) throw new Error('DNS resolution failed')
      return (answer.Answer ?? []).filter(rr => rr.type === 1 || rr.type === 28).map(rr => ({ address: rr.data, family: rr.type === 1 ? 4 as const : 6 as const }))
    }))
    const addresses = answers.flat()
    if (addresses.some(({ address, family }) => !publicAddress(address, family))) return { status: 'refused' }
    return addresses.length
      ? { status: 'resolved', addresses: [...new Set(addresses.map(answer => answer.address))] }
      : { status: 'dns' }
  } catch { return { status: 'dns' } }
}

async function responseStatus(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let headers = '', length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) throw new Error('No final webhook response')
      const excerpt = value.subarray(0, 8192 - length)
      length += excerpt.length
      headers += decoder.decode(excerpt, { stream: true })
      for (let end = headers.indexOf('\r\n\r\n'); end !== -1; end = headers.indexOf('\r\n\r\n')) {
        const status = Number(/^HTTP\/1\.[01] ([1-5][0-9]{2})(?: [^\r\n]*)?\r?$/.exec(headers.slice(0, end).split('\n', 1)[0])?.[1])
        if (!status || status === 101) throw new Error('Invalid webhook response')
        if (status >= 200) return status
        headers = headers.slice(end + 4)
      }
      if (length >= 8192) throw new Error('Webhook response headers are too large')
    }
  } finally { reader.releaseLock() }
}

/** TCP connects to the checked numeric address. TLS still verifies the URL's
 * hostname and HTTP uses that Host. No hostname lookup happens at connect. */
export async function postWebhook(url: URL, address: string, body: string, timestamp: string, signature: string) {
  const encoder = new TextEncoder(), bytes = encoder.encode(body)
  const request = encoder.encode([
    `POST ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`,
    'Content-Type: application/json', `Content-Length: ${bytes.length}`, 'Connection: close',
    `X-Glove-Timestamp: ${timestamp}`, `X-Glove-Signature: v1=${signature}`, '', '',
  ].join('\r\n'))

  let socket = connect({ hostname: address, port: 443 }, { secureTransport: 'starttls', allowHalfOpen: false })
  let timedOut = false, timer: ReturnType<typeof setTimeout> | undefined
  const close = () => { void socket.close().catch(() => {}) }
  const requestStatus = async () => {
    void socket.closed.catch(() => {})
    await socket.opened
    if (timedOut) throw new Error('Webhook timed out')
    socket = socket.startTls({ expectedServerHostname: url.hostname })
    void socket.closed.catch(() => {})
    await socket.opened
    if (timedOut) throw new Error('Webhook timed out')
    const writer = socket.writable.getWriter()
    try {
      await writer.write(request)
      await writer.write(bytes)
    } finally { writer.releaseLock() }
    return responseStatus(socket.readable)
  }
  try {
    return await Promise.race([requestStatus(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { timedOut = true; reject(new Error('Webhook timed out')) }, 6_000)
    })])
  } finally {
    clearTimeout(timer)
    close()
  }
}
