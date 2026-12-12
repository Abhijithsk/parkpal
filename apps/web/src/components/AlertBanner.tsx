import { useApp } from '../lib/AppState'
import type { Tone } from '../lib/types'

const TONE: Record<Tone, string> = {
  warn: 'border-coral bg-[#FFE9E1] text-[#7a2410]',
  ok: 'border-lagoon bg-[#DDF3EE] text-[#0a4a40]',
  agent: 'border-ticket bg-[#FFF1CC] text-[#5c4100]',
  info: 'border-mist bg-white text-ink',
}

export function ConnectionPill({ dark = true }: { dark?: boolean }) {
  const { live } = useApp()
  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${
        live
          ? dark ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-100 text-emerald-800'
          : dark ? 'bg-rose-500/25 text-rose-200' : 'bg-rose-100 text-rose-800'
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-400' : 'animate-pulse bg-rose-500'}`} />
      {live ? 'Live' : 'Reconnecting'}
    </span>
  )
}

export default function AlertBanner() {
  const { toasts, dismissToast } = useApp()
  return (
    <div
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 top-[68px] z-50 mx-auto flex w-full max-w-xl flex-col gap-2 px-3"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="alert"
          className={`pointer-events-auto flex animate-drop-in items-start gap-3 rounded-xl border-l-8 px-4 py-3 shadow-lg ${TONE[t.tone]}`}
        >
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-extrabold leading-tight">{t.title}</p>
            <p className="mt-0.5 break-words text-sm">{t.message}</p>
          </div>
          <button onClick={() => dismissToast(t.id)} className="text-sm font-semibold underline" aria-label="Dismiss alert">
            Dismiss
          </button>
        </div>
      ))}
    </div>
  )
}
