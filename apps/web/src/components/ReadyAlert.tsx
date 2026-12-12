import { useEffect, useRef } from 'react'
import { CheckIcon } from './Icons'
import { useApp } from '../lib/AppState'
import { displayCode } from '../lib/format'

export default function ReadyAlert() {
  const { readyAlert, dismissReadyAlert } = useApp()
  const btn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!readyAlert) return
    btn.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissReadyAlert()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readyAlert, dismissReadyAlert])

  if (!readyAlert) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="ready-title">
      <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" />
      <div className="relative w-full max-w-md animate-pop-in overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="relative flex justify-center bg-emerald-600 pb-6 pt-8 text-white">
          <span className="absolute top-8 h-16 w-16 animate-ping rounded-full bg-white/40" aria-hidden />
          <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-white text-emerald-600">
            <CheckIcon />
          </span>
        </div>
        <div className="space-y-4 px-6 pb-6 pt-5 text-center">
          <h2 id="ready-title" className="font-display text-2xl font-extrabold leading-tight">
            Your Order is Ready — You Can Collect It Now!
          </h2>
          <p className="text-base font-semibold text-ink/80">{readyAlert.restaurantName}</p>
          <div className="rounded-2xl border-2 border-dashed border-emerald-500 bg-emerald-50 py-3">
            <p className="text-sm font-semibold text-emerald-800">Pickup code</p>
            <p className="font-display text-6xl font-extrabold tracking-wider text-emerald-900">{displayCode(readyAlert.code)}</p>
          </div>
          <button ref={btn} onClick={dismissReadyAlert} className="btn w-full bg-emerald-600 py-3 text-base text-white hover:bg-emerald-700">
            Got It / Collected
          </button>
        </div>
      </div>
    </div>
  )
}
