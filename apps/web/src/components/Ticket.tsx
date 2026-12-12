import QrGraphic from './QrGraphic'
import { fmtTime, passCountdown } from '../lib/format'
import { useNow } from '../lib/useNow'
import type { Pass } from '../lib/types'

const STATE = {
  upcoming: 'bg-emerald-100 text-emerald-800',
  open: 'bg-amber-200 text-amber-900',
  expired: 'bg-slate-200 text-slate-600',
} as const

export default function Ticket({ pass }: { pass: Pass }) {
  const now = useNow(1000)
  const cd = passCountdown(pass.slotStart, pass.slotEnd, now)
  const resId = pass.id.slice(0, 8).toUpperCase()
  return (
    <div className="drop-shadow-[0_8px_14px_rgba(20,32,46,0.16)]">
      <article className="boarding flex bg-white" aria-label={`Virtual pass for ${pass.rideName}`}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between bg-ink px-4 py-1.5 text-xs font-semibold text-white">
            <span>Virtual pass</span>
            <span className="text-amber-300">{pass.riders} {pass.riders === 1 ? 'rider' : 'riders'}</span>
          </div>
          <div className="space-y-2 px-4 py-3">
            <h3 className="font-display text-xl font-extrabold leading-tight">{pass.rideName}</h3>
            <p className="text-sm font-semibold">
              Return {fmtTime(pass.slotStart)}–{fmtTime(pass.slotEnd)}
            </p>
            <span className={`badge tabular-nums ${STATE[cd.state]}`} role="timer" aria-live="off">
              {cd.label}
            </span>
            <p className="text-xs text-ink/60">
              Reservation <span className="font-mono font-semibold text-ink">{resId}</span>
            </p>
          </div>
        </div>
        <div className="flex w-[118px] shrink-0 flex-col items-center justify-center gap-1 border-l-2 border-dashed border-mist px-3 py-3">
          <QrGraphic seed={`${pass.id}:${pass.code}`} />
          <p className="font-mono text-[11px] font-bold tracking-wider">{pass.code}</p>
        </div>
      </article>
    </div>
  )
}
