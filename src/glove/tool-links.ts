import type { Bindings } from '../auth.server'

// BOOK-018: what the website and review-tool connections share. Both use the
// one signed request format the company's tools already speak: a JSON body and
// the headers X-Orbit-Timestamp (Unix seconds) and X-Orbit-Signature, the hex
// HMAC-SHA256 of "<timestamp>.<exact body>" under a secret both sides hold.

export type Tool = 'website' | 'reviews'
export type Link = { tool: Tool; connection: string; address: string | null; secret: string; since: string; connected_at: string; set_by: string }

export const maxBody = 262_144
const utf8 = new TextEncoder()
const base64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const unbase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0))
const label = 'glove-tool-link-v1'

/** The stored secret is AES-GCM sealed under a key derived, for this purpose alone, from the installation's session secret. */
async function sealingKey(root: string) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(root), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('rer-at-rest-v1'), info: utf8.encode(label) }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export async function seal(root: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return JSON.stringify({ version: 1, iv: base64(iv), ciphertext: base64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(label) }, await sealingKey(root), utf8.encode(secret))) })
}
/** Null when this installation's session secret no longer opens it; the owner then sets the connection's secret again. */
export async function unseal(root: string, stored: string): Promise<string | null> {
  try {
    const { iv, ciphertext } = JSON.parse(stored) as { iv: string; ciphertext: string }
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase64(iv), additionalData: utf8.encode(label) }, await sealingKey(root), unbase64(ciphertext)))
  } catch { return null }
}

export const link = (db: D1Database, tool: Tool) => db.prepare('SELECT * FROM glove_tool_links WHERE tool=?').bind(tool).first<Link>()
export const secretOf = (env: Bindings, row: Link) => unseal(env.SESSION_SECRET, row.secret)

/** A new signing secret: 32 random bytes as hex. */
export const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')

const hmac = (secret: string, use: 'sign' | 'verify') => crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use])

/** Whether these exact bytes were signed with the secret within the last five minutes. */
export async function signedBy(secret: string, request: Request, body: Uint8Array) {
  const timestamp = request.headers.get('x-orbit-timestamp') ?? '', signature = request.headers.get('x-orbit-signature') ?? ''
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false
  const head = utf8.encode(`${timestamp}.`), signed = new Uint8Array(head.length + body.length)
  signed.set(head); signed.set(body, head.length)
  return crypto.subtle.verify('HMAC', await hmac(secret, 'verify'), Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16)), signed)
}

/** The request's exact bytes, or null once it is longer than the limit. */
export async function boundedBody(request: Request, limit = maxBody): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length')) > limit) return null
  const reader = request.body?.getReader(), parts: Uint8Array[] = []
  let length = 0
  while (reader) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.length
    if (length > limit) { await reader.cancel(); return null }
    parts.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const part of parts) { bytes.set(part, offset); offset += part.length }
  return bytes
}
