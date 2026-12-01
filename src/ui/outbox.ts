import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './api'

// The technician's phone outbox. Everything recorded on a visit goes here
// first, with the command identity it was given at capture time and the
// phone's clock time, and is kept in this browser's storage until the server
// confirms it, through a reload with no signal (FIELD-001). Sending is in
// capture order; a resend after a dropped connection carries the same
// identity, so it lands once. Items belong to the person who recorded them:
// another sign-in on this phone never sends or shows them.

export type Queued = { commandId: string; type: string; payload: Record<string, any>; label: string; queuedAt: string; actorId?: string; refused?: { code: string; message: string } }
const KEY = 'glove.outbox'

const all = (): Queued[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }

export function useOutbox(onSent: () => Promise<void>, actorId: string, onSessionExpired: () => void) {
  const mine = (x: Queued) => x.actorId === actorId
  const read = (): Queued[] => {
    const owned = all().filter(mine)
    if (!owned.some(x => x.refused?.code === 'AUTH')) return owned
    // Older clients moved session refusals to the end. Recover their original order and retry them.
    return owned.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)).map(item => {
      if (item.refused?.code !== 'AUTH') return item
      const { refused, ...pending } = item
      return pending
    })
  }
  const [items, setItems] = useState<Queued[]>([])
  const [online, setOnline] = useState(true)
  const [storageError, setStorageError] = useState('')
  const sending = useRef(false)
  const mounted = useRef(false)
  const paused = useRef(false)
  const save = (next: Queued[]) => {
    try { localStorage.setItem(KEY, JSON.stringify([...all().filter(x => !mine(x)), ...next])); setStorageError('') }
    catch { setStorageError('This phone is out of space for waiting items. Reconnect to send them before adding more photos.'); return false }
    setItems(next)
    return true
  }
  const flush = useCallback(async () => {
    const canSend = () => mounted.current && !paused.current && navigator.onLine
    if (sending.current || !canSend()) return
    sending.current = true
    let changed = false
    try {
      // Items queued while this flush is sending are sent by it too, in order.
      let item: Queued | undefined
      while (canSend() && (item = read().find(x => !x.refused))) {
        let reply
        try { reply = await send(item.commandId, item.type, item.payload, actorId) } catch { setOnline(false); break }
        if (!mounted.current) break
        if (reply.status === 401) {
          paused.current = true
          onSessionExpired()
          break
        }
        setOnline(navigator.onLine)
        if (!read().some(x => x.commandId === item!.commandId)) continue
        if (reply.status >= 500) break
        const rest = read().filter(x => x.commandId !== item!.commandId)
        // A refusal is the server's decision; keep the item visible until the technician dismisses it.
        changed = true
        if (!save(reply.body.ok ? rest : [...rest, { ...item, refused: reply.body.error }])) break
      }
    } finally { sending.current = false }
    if (changed && mounted.current && !paused.current) await onSent().catch(() => {})
  }, [onSent, actorId, onSessionExpired])
  useEffect(() => {
    mounted.current = true
    setItems(read()); setOnline(navigator.onLine)
    const erased = () => setItems(read())
    window.addEventListener('glove-privacy-erased', erased)
    const up = () => { setOnline(true); void flush() }, down = () => setOnline(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    void flush()
    const timer = window.setInterval(() => void flush(), 15000)
    return () => { mounted.current = false; window.removeEventListener('glove-privacy-erased', erased); window.removeEventListener('online', up); window.removeEventListener('offline', down); window.clearInterval(timer) }
  }, [flush])
  const queue = (type: string, payload: Record<string, any>, label: string) => {
    const item: Queued = { commandId: crypto.randomUUID(), type, payload: { ...payload, deviceTime: new Date().toISOString() }, label, queuedAt: new Date().toISOString(), actorId }
    if (save([...read(), item])) void flush()
  }
  const dismiss = (commandId: string) => save(read().filter(x => x.commandId !== commandId))
  return { items, online, storageError, queue, flush, dismiss }
}
