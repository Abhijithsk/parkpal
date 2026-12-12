import { displayCode, fmtINR, orderStep } from '../lib/format'
import type { Order } from '../lib/types'

const STEPS = ['Order Placed', 'Preparing', 'Ready for Pickup']

export default function OrderTracker({ order }: { order: Order }) {
  const step = orderStep(order.status)
  const ready = step === 2
  const collected = order.status === 'picked_up' || order.status === 'collected'
  return (
    <section
      aria-label={`Order from ${order.restaurantName}`}
      className={`overflow-hidden rounded-2xl border-2 bg-white shadow-sm transition-colors ${
        ready && !collected ? 'border-emerald-500 shadow-emerald-200' : 'border-mist'
      }`}
    >
      <div className={`flex flex-wrap items-end justify-between gap-3 px-4 pb-3 pt-4 ${ready && !collected ? 'bg-emerald-50' : ''}`}>
        <div>
          <p className="text-sm font-semibold text-ink/70">{order.restaurantName} · pickup code</p>
          <p className="font-display text-5xl font-extrabold tracking-wider">{displayCode(order.code)}</p>
        </div>
        <span
          className={`badge text-sm ${collected ? 'bg-slate-200 text-slate-700' : ready ? 'bg-emerald-600 text-white' : 'bg-amber-200 text-amber-900'}`}
        >
          {collected ? 'Collected' : ready ? 'Ready — collect now' : STEPS[step]}
        </span>
      </div>

      <ol className="flex items-start px-4 py-4" aria-label="Order progress">
        {STEPS.map((label, i) => {
          const done = i < step || (i === step && ready)
          const current = i === step && !ready
          return (
            <li key={label} className="flex flex-1 flex-col items-center text-center first:items-start last:items-end">
              <div className="flex w-full items-center">
                <div className={`h-1 flex-1 rounded-full ${i === 0 ? 'opacity-0' : i <= step ? 'bg-emerald-500' : 'bg-mist'}`} />
                <span className="relative mx-1 flex h-7 w-7 shrink-0 items-center justify-center">
                  {ready && i === 2 && !collected && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/70" aria-hidden />}
                  <span
                    className={`relative flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-bold ${
                      done ? 'border-emerald-600 bg-emerald-600 text-white' : current ? 'border-ink bg-white text-ink' : 'border-mist bg-white text-ink/40'
                    }`}
                  >
                    {done ? '✓' : i + 1}
                  </span>
                </span>
                <div className={`h-1 flex-1 rounded-full ${i === STEPS.length - 1 ? 'opacity-0' : i < step ? 'bg-emerald-500' : 'bg-mist'}`} />
              </div>
              <p className={`mt-1.5 text-xs ${done || current ? 'font-bold' : 'text-ink/50'}`}>{label}</p>
            </li>
          )
        })}
      </ol>

      <details className="border-t border-mist px-4 py-2.5 text-sm">
        <summary className="cursor-pointer font-semibold">
          Receipt · {fmtINR(order.totalInr) || 'total unavailable'}
        </summary>
        <ul className="mt-2 space-y-1">
          {order.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>
                {l.qty} × {l.name}
              </span>
              <span className="tabular-nums">{l.price !== null ? fmtINR(l.price * l.qty) : ''}</span>
            </li>
          ))}
          <li className="flex justify-between border-t border-mist pt-1 font-bold">
            <span>Total</span>
            <span className="tabular-nums">{fmtINR(order.totalInr)}</span>
          </li>
        </ul>
      </details>
    </section>
  )
}
