import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './api'

// The technician's phone outbox. Everything recorded on a visit goes here
// first, with the command identity it was given at capture time and the
// phone's clock time, and is kept in this browser's storage until the server
// confirms it, through a reload with no signal (FIELD-001). Sending is in
// capture order; a resend after a dropped connection carries the same
// identity, so it lands once. Items belong to the person who recorded them:
// another sign-in on this phone never sends or shows them.

export type Queued = { commandId: string; type: string; payload: Record<string, any>; label: string; queuedAt: string; actorId?: string; refused?: { code: string; message: string }; editableForm?: true; jobNumber?: string }
export type QueueFn = (type: string, payload: Record<string, any>, label: string, jobNumber?: string) => boolean
export type FormEdits = {
  hold: (commandId: string) => () => void
  revise: (item: Queued, answers: Record<string, unknown>) => boolean
}
const KEY = 'glove.outbox'

const all = (): Queued[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }

export function useOutbox(onSent: () => Promise<void>, actorId: string) {
  const mine = (x: Queued) => !x.actorId || x.actorId === actorId
  const read = () => all().filter(mine)
  const [items, setItems] = useState<Queued[]>([])
  const [connected, setConnected] = useState(true)
  const [interrupted, setInterrupted] = useState(false)
  const [paused, setPaused] = useState<string | null>(null)
  const editing = useRef(new Set<string>())
  const [storageError, setStorageError] = useState('')
  const sending = useRef(false)
  const save = (next: Queued[]) => {
    try { localStorage.setItem(KEY, JSON.stringify([...all().filter(x => !mine(x)), ...next])); setStorageError('') }
    catch { setStorageError('This phone is out of space for waiting items. Reconnect to send them before adding more photos.'); return false }
    setStorageError('')
    setItems(next)
    return true
  }
  const flush = useCallback(async () => {
    if (sending.current || !navigator.onLine) return
    sending.current = true
    setInterrupted(false)
    let changed = false
    try {
      // Items queued while this flush is sending are sent by it too, in order.
      let item: Queued | undefined
      while ((item = read().find(x => !x.refused))) {
        if (editing.current.has(item.commandId)) { setPaused(item.commandId); break }
        // An attempted send may have landed even when the reply never came
        // back. Freeze the answers durably *before* the first request.
        if (item.editableForm) {
          const { editableForm, ...frozen } = item
          if (!save(read().map(x => x.commandId === frozen.commandId ? frozen : x))) break
          item = frozen
        }
        let reply
        try { reply = await send(item.commandId, item.type, item.payload) } catch { setInterrupted(true); break }
        // The screen left behind was still sending this one: show it as sent here too.
        if (!read().some(x => x.commandId === item!.commandId)) { changed = true; setItems(read()); continue }
        if (reply.status >= 500) { setInterrupted(true); break }
        const rest = read().filter(x => x.commandId !== item!.commandId)
        // A refusal is the server's decision; keep the item visible until the technician dismisses it.
        changed = true
        if (!save(reply.body.ok ? rest : [...rest, { ...item, refused: reply.body.error }])) break
      }
    } finally { sending.current = false }
    if (changed) await onSent().catch(() => {})
  }, [onSent, actorId])
  useEffect(() => {
    setItems(read()); setConnected(navigator.onLine)
    const erased = () => setItems(read())
    window.addEventListener('glove-privacy-erased', erased)
    const up = () => { setConnected(true); void flush() }, down = () => setConnected(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    const timer = window.setInterval(() => void flush(), 15000)
    return () => { window.removeEventListener('glove-privacy-erased', erased); window.removeEventListener('online', up); window.removeEventListener('offline', down); window.clearInterval(timer) }
  }, [flush])
  useEffect(() => { if (!paused) void flush() }, [paused, flush])
  const hold = useCallback((commandId: string) => {
    editing.current.add(commandId)
    return () => {
      editing.current.delete(commandId)
      setPaused(id => id === commandId ? null : id)
    }
  }, [])
  const revise: FormEdits['revise'] = (item, answers) => {
    const pending = read(), original = pending.find(i => i.commandId === item.commandId)
    if (!original?.editableForm || original.refused || original.payload.visitId !== item.payload.visitId || original.payload.formId !== item.payload.formId) {
      setItems(pending)
      return false
    }
    return save(pending.map(i => i === original ? { ...i, payload: { ...i.payload, answers } } : i))
  }
  const queue: QueueFn = (type, payload, label, jobNumber) => {
    const item: Queued = { commandId: crypto.randomUUID(), type, payload: { ...payload, deviceTime: new Date().toISOString() }, label, queuedAt: new Date().toISOString(), actorId }
    const pending = read()
    // Keep a display reference even if the next day no longer lists this
    // visit. It is never part of the request or used to route a capture.
    if (jobNumber) item.jobNumber = jobNumber
    if (type === 'visit.capture' && payload.kind === 'form') {
      if (pending.some(i => !i.refused && i.payload.kind === 'form' && i.payload.visitId === payload.visitId && i.payload.formId === payload.formId)) {
        setItems(pending)
        return false
      }
      // Older outboxes have no such marker and may already have been sent.
      item.editableForm = true
    }
    if (!save([...pending, item])) return false
    void flush()
    return true
  }
  const dismiss = (commandId: string) => save(read().filter(x => x.commandId !== commandId))
  // A network connection permits a retry even when the office is unreachable.
  return { items, connected, online: connected && !interrupted, interrupted, paused, storageError, queue, edits: { hold, revise }, flush, dismiss }
}
