import { useEffect, useMemo, useRef, useState } from 'react'
import Drawer from './Drawer'
import { ShieldIcon } from './Icons'
import { conciergeChat, rebookWeather } from '../lib/api'
import { useApp } from '../lib/AppState'
import { errMsg, isRecord } from '../lib/format'
import type { ConciergeResult, Ride } from '../lib/types'

interface Msg {
  id: number
  role: 'guest' | 'concierge' | 'error'
  text: string
  result?: ConciergeResult
}

const chipsFor = (name: string) => [
  'Book me a slot on Thunder Run',
  `What indoor rides can ${name} ride?`,
  `Plan a safe 2-hour indoor itinerary for ${name}`,
]

const isSafe = (r: Ride, heightCm: number) => r.status !== 'weather_hold' && r.min_height_cm <= heightCm

function actionLabel(a: unknown): string {
  if (typeof a === 'string') return a
  if (isRecord(a)) {
    const v = a.label ?? a.name ?? a.ride_name ?? a.ride_id ?? a.tool ?? a.type
    if (typeof v === 'string') return v
  }
  return JSON.stringify(a)
}

/** Safe rides referenced by the BFF's actions or named in the reply; for a blocked request, falls back to indoor rides Maya can ride. */
function alternativesFor(r: ConciergeResult, rides: Ride[], heightCm: number): Ride[] {
  const text = r.reply.toLowerCase()
  const refs = new Set<string>()
  for (const a of r.actions) {
    if (typeof a === 'string') refs.add(a.toLowerCase())
    else if (isRecord(a)) for (const v of Object.values(a)) if (typeof v === 'string') refs.add(v.toLowerCase())
  }
  const hits = rides.filter(
    (x) => isSafe(x, heightCm) && (text.includes(x.name.toLowerCase()) || refs.has(x.id.toLowerCase()) || refs.has(x.name.toLowerCase())),
  )
  if (hits.length > 0 || !r.guardrail_blocked) return hits.slice(0, 4)
  return rides.filter((x) => isSafe(x, heightCm) && x.environment === 'indoor').slice(0, 4)
}

function Alternatives({ rides, onPick }: { rides: Ride[]; onPick: (r: Ride) => void }) {
  const { activeGuest } = useApp()
  if (rides.length === 0) return null
  return (
    <div className="mt-3">
      <p className="text-xs font-semibold text-ink/70">Safe for {activeGuest.name} — tap to book</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {rides.map((r) => (
          <button key={r.id} onClick={() => onPick(r)} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700">
            Book {r.name}
            <span className="rounded-full bg-white/25 px-1.5 text-xs tabular-nums">{r.wait_minutes ?? '–'} min</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function ShieldCard({ r, text, alts, onPick }: { r: ConciergeResult; text: string; alts: Ride[]; onPick: (x: Ride) => void }) {
  return (
    <div className="w-full overflow-hidden rounded-2xl border-2 border-rose-600 bg-white shadow-md">
      <div className="flex items-center gap-3 bg-rose-600 px-4 py-3 text-white">
        <ShieldIcon className="h-7 w-7 shrink-0" />
        <div>
          <p className="font-display text-base font-extrabold leading-tight">Deterministic Height Guardrail Enforced — LLM Bypassed</p>
          <p className="text-xs font-semibold text-rose-100">{r.guardrail_code ?? 'SAFETY_BLOCKED'}</p>
        </div>
      </div>
      <div className="px-4 py-3 text-sm">
        <p className="whitespace-pre-wrap break-words">{text}</p>
        <Alternatives rides={alts} onPick={onPick} />
      </div>
    </div>
  )
}

export default function ConciergeDrawer({
  open,
  onClose,
  rides,
  onPickRide,
}: {
  open: boolean
  onClose: () => void
  rides: Ride[]
  onPickRide: (r: Ride) => void
}) {
  const { refresh , activeGuest } = useApp()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [msgs, busy])

  const alts = useMemo(() => {
    const m = new Map<number, Ride[]>()
    for (const x of msgs) if (x.result) m.set(x.id, alternativesFor(x.result, rides, activeGuest.height_cm))
    return m
  }, [msgs, rides])

  const push = (m: Omit<Msg, 'id'>) => setMsgs((prev) => [...prev, { ...m, id: ++seq.current }])

  async function run(label: string, call: () => Promise<ConciergeResult>, fallback: string) {
    if (busy) return
    setBusy(true)
    setDraft('')
    push({ role: 'guest', text: label })
    try {
      const r = await call()
      push({ role: 'concierge', text: r.reply || fallback, result: r })
      refresh()
    } catch (e) {
      push({ role: 'error', text: errMsg(e) })
    } finally {
      setBusy(false)
    }
  }

  const send = (text: string) => {
    const message = text.trim()
    if (message) void run(message, () => conciergeChat(message), 'The concierge returned no reply.')
  }

  const pick = (r: Ride) => {
    onClose()
    onPickRide(r)
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Park Concierge"
      subtitle={`Ask about rides for ${activeGuest.name} (${activeGuest.height_cm} cm)`}
      footer={
        <form
          onSubmit={(e) => {
            e.preventDefault()
            send(draft)
          }}
          className="flex gap-2"
        >
          <label htmlFor="concierge-input" className="sr-only">Message the concierge</label>
          <input
            id="concierge-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask the concierge…"
            className="min-w-0 flex-1 rounded-lg border border-mist bg-white px-3 py-2 text-sm"
          />
          <button type="submit" className="btn-primary" disabled={busy || !draft.trim()}>Send</button>
        </form>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {chipsFor(activeGuest.name).map((c) => (
              <button key={c} className="btn-ghost !rounded-full !py-1.5 text-left" disabled={busy} onClick={() => send(c)}>
                {c}
              </button>
            ))}
          </div>
          <button
            className="btn-ticket w-full"
            disabled={busy}
            onClick={() => void run('Auto-Rebook for Rain', rebookWeather, 'Maya is rebooked onto Space Dome, an indoor ride she can ride.')}
          >
            Auto-Rebook for Rain
          </button>
        </div>

        {msgs.length === 0 && (
          <p className="text-sm text-ink/70">Try a suggestion above. Asking for Thunder Run shows the height-safety check in action.</p>
        )}

        <ul className="space-y-3" aria-live="polite">
          {msgs.map((m) => (
            <li key={m.id} className={m.role === 'guest' ? 'flex justify-end' : 'flex justify-start'}>
              {m.result?.guardrail_blocked ? (
                <ShieldCard r={m.result} text={m.text} alts={alts.get(m.id) ?? []} onPick={pick} />
              ) : (
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm ${
                    m.role === 'guest' ? 'bg-ink text-white' : m.role === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-sky'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  {m.result && (
                    <>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.result.outcome && <span className="badge bg-ink text-white">{m.result.outcome}</span>}
                        {m.result.published != null && m.result.published !== false && <span className="badge bg-emerald-600 text-white">Event published</span>}
                        {m.result.actions.map((a, i) => (
                          <span key={i} className="badge bg-amber-200 text-amber-900">{actionLabel(a)}</span>
                        ))}
                      </div>
                      <Alternatives rides={alts.get(m.id) ?? []} onPick={pick} />
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
          {busy && <li className="text-sm text-ink/60">Concierge is working…</li>}
        </ul>
        <div ref={endRef} />
      </div>
    </Drawer>
  )
}
