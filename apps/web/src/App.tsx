import { useEffect, useState } from 'react'
import AlertBanner, { ConnectionPill } from './components/AlertBanner'
import { ShieldIcon } from './components/Icons'
import ReadyAlert from './components/ReadyAlert'
import GuestApp from './views/GuestApp'
import ParkOps from './views/ParkOps'
import { MAYA_CM } from './lib/AppState'

type Mode = 'guest' | 'ops'

export default function App() {
  const [mode, setMode] = useState<Mode>('guest')
  const ops = mode === 'ops'

  useEffect(() => {
    document.body.classList.toggle('ops-body', ops)
    return () => document.body.classList.remove('ops-body')
  }, [ops])

  return (
    <div className={`min-h-screen transition-colors duration-300 ${ops ? 'text-slate-100' : ''}`}>
      <header
        className={`sticky top-0 z-30 border-b backdrop-blur transition-colors duration-300 ${
          ops ? 'border-slate-800 bg-slate-950/95 text-white' : 'border-mist bg-canvas/90 text-ink'
        }`}
      >
        <div className="mx-auto flex h-[68px] max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-3">
            <div className="leading-none">
              <span className="font-display text-2xl font-extrabold tracking-tight">
                Park<span className={ops ? 'text-amber-400' : 'text-amber-500'}>Pal</span>
              </span>
              {ops && <p className="mt-0.5 text-[11px] font-semibold text-slate-400">Control room</p>}
            </div>
            <ConnectionPill dark={ops} />
            {!ops && (
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800 md:inline-flex">
                <ShieldIcon /> Maya · {MAYA_CM} cm
              </span>
            )}
          </div>
          <div role="group" aria-label="App mode" className={`inline-flex rounded-lg p-1 ${ops ? 'bg-slate-800' : 'bg-sky'}`}>
            {([
              ['guest', 'Guest App'],
              ['ops', 'Park Ops'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
                className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition ${
                  mode === id
                    ? ops ? 'bg-amber-400 text-slate-950' : 'bg-ink text-white shadow'
                    : ops ? 'text-slate-300 hover:bg-slate-700' : 'text-ink hover:bg-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <AlertBanner />
      <ReadyAlert />
      {/* Both views stay mounted so drawers, carts and passes survive a mode switch. */}
      <main>
        <div hidden={ops}>
          <GuestApp />
        </div>
        <div hidden={!ops}>
          <ParkOps />
        </div>
      </main>
    </div>
  )
}
