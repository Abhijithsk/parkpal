import TurnstileScanner from '../components/TurnstileScanner'
import { useEffect, useRef, useState } from 'react'
import { setOrderStatus, simRain, simReset } from '../lib/api'
import { useApp } from '../lib/AppState'
import { displayCode, errMsg, fmtClock, fmtINR, isOrderDone, orderStep, prettyJson } from '../lib/format'
import { useRides } from '../lib/useRides'
import type { Tone } from '../lib/types'

const TONE: Record<Tone, string> = {
  warn: 'bg-sky-500/20 text-sky-200 ring-sky-400/40',
  ok: 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40',
  agent: 'bg-amber-500/20 text-amber-200 ring-amber-400/40',
  info: 'bg-slate-500/20 text-slate-300 ring-slate-400/40',
}

function Kpi({ label, value, unit, accent, pulse }: { label: string; value: string; unit?: string; accent: string; pulse?: boolean }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-400">
        {pulse !== undefined && <span className={`h-2 w-2 rounded-full ${pulse ? 'animate-pulse bg-emerald-400' : 'bg-rose-500'}`} aria-hidden />}
        {label}
      </p>
      <p className={`mt-1 font-display text-4xl font-extrabold tabular-nums ${accent}`}>
        {value}
        {unit && <span className="ml-1 text-lg font-bold text-slate-400">{unit}</span>}
      </p>
    </div>
  )
}

export default function ParkOps() {
  const { events, eventCount, clearEvents, refresh, orders, patchOrder, live } = useApp()
  const { rides } = useRides()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  async function run(key: string, fn: () => Promise<string>) {
    if (busy) return
    setBusy(key)
    setNote(null)
    try {
      setNote({ ok: true, text: await fn() })
      refresh()
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(refresh, 1200)
    } catch (e) {
      setNote({ ok: false, text: errMsg(e) })
    } finally {
      setBusy(null)
    }
  }

  const held = rides.filter((r) => r.status === 'weather_hold')
  const openRides = rides.filter((r) => r.status !== 'weather_hold')
  const waits = openRides.map((r) => r.wait_minutes).filter((w): w is number => w !== null)
  const avgWait = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null
  const pending = orders.find((o) => !isOrderDone(o))
  const grossInr = orders.reduce((sum, o) => sum + (o.totalInr ?? 0), 0)

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 text-slate-100">
      <section aria-label="Live KPIs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Open rides" value={String(openRides.length)} unit={`/ ${rides.length}`} accent="text-emerald-400" />
        <Kpi label="Weather held" value={String(held.length)} accent={held.length ? 'text-sky-300' : 'text-slate-200'} />
        <Kpi label="Avg wait time" value={avgWait === null ? '–' : String(avgWait)} unit="min" accent="text-amber-300" />
        <Kpi label="Live SSE events" value={String(eventCount)} accent="text-cyan-300" pulse={live} />
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5" aria-label="Demo director">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="font-display text-2xl font-extrabold">Demo director</h1>
            <p className="text-sm text-slate-400">Rain holds every outdoor ride. Reset reopens the park. Marking an order ready alerts the guest instantly.</p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <button
            className="btn !py-4 !text-base bg-sky-600 text-white hover:bg-sky-500"
            disabled={busy !== null}
            onClick={() => void run('rain', async () => (await simRain(), 'Rain started. Outdoor rides are on weather hold.'))}
          >
            {busy === 'rain' ? 'Starting rain…' : 'Simulate Rain'}
          </button>
          <button
            className="btn !py-4 !text-base bg-emerald-600 text-white hover:bg-emerald-500"
            disabled={busy !== null}
            onClick={() => void run('reset', async () => (await simReset(), 'Park reset. All rides are open.'))}
          >
            {busy === 'reset' ? 'Resetting…' : 'Reset Park'}
          </button>
          <button
            className="btn !py-4 !text-base bg-amber-400 text-slate-950 hover:bg-amber-300"
            disabled={busy !== null || !pending}
            onClick={() =>
              pending &&
              void run('ready', async () => {
                const s = (await setOrderStatus(pending.id, 'ready')).toLowerCase()
                patchOrder(pending.id, s === 'ready' || orderStep(s) === 2 ? s : 'ready')
                return `Order ${displayCode(pending.code)} marked ready. The guest has been alerted.`
              })
            }
          >
            {busy === 'ready' ? 'Updating…' : pending ? `Mark Order Ready · ${displayCode(pending.code)}` : 'Mark Order Ready'}
          </button>
        </div>
        {!pending && <p className="mt-2 text-sm text-slate-400">No pending order. Place one in the Guest App's Food pickup tab first.</p>}
        {note && (
          <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ${note.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'}`}>
            {note.text}
          </p>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5" aria-label="Ride status">
            <h2 className="font-display text-xl font-extrabold">Ride status</h2>
            {rides.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">No ride data yet.</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {rides.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate font-semibold">{r.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-slate-400">{r.status === 'weather_hold' ? '' : `${r.wait_minutes ?? '–'} min`}</span>
                      <span className={`badge ${r.status === 'weather_hold' ? 'bg-sky-500/20 text-sky-200' : 'bg-emerald-500/20 text-emerald-200'}`}>
                        {r.status === 'weather_hold' ? 'hold' : 'open'}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5" aria-label="Food orders">
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-xl font-extrabold">Food orders</h2>
              <p className="text-sm font-semibold tabular-nums text-amber-300">{fmtINR(grossInr)}</p>
            </div>
            {orders.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">No orders yet.</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {orders.slice(0, 6).map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-bold">{displayCode(o.code)}</span> · {o.restaurantName}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-slate-300">{fmtINR(o.totalInr)}</span>
                      <span className={`badge ${orderStep(o.status) === 2 ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/20 text-amber-200'}`}>
                        {o.status.replace('_', ' ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900 p-5" aria-label="Live event stream log">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-extrabold">Live event stream</h2>
              <p className="text-sm text-slate-400">
                {live ? 'Listening on /api/alerts/stream/all' : 'Stream disconnected, retrying'} · newest first
              </p>
            </div>
            <button className="btn border border-slate-700 text-slate-200 hover:bg-slate-800" onClick={clearEvents} disabled={events.length === 0}>
              Clear log
            </button>
          </div>
          {events.length === 0 ? (
            <p className="mt-6 rounded-xl border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">
              Nothing yet. Simulate rain or mark an order ready and events will appear here.
            </p>
          ) : (
            <ol className="mt-4 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
              {events.map((e) => (
                <li key={e.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <time className="font-mono text-xs tabular-nums text-slate-400" dateTime={e.receivedAt}>
                      {fmtClock(e.receivedAt)}
                    </time>
                    <span className={`badge ring-1 ${TONE[e.tone]}`}>{e.type}</span>
                  </div>
                  <details className="mt-1.5">
                    <summary className="cursor-pointer text-sm font-semibold text-slate-300">Payload</summary>
                    <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-black/60 p-3 text-xs leading-relaxed text-cyan-100">{prettyJson(e.payload)}</pre>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    
      <TurnstileScanner />
    </div>
  )
}
