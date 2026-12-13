import { useEffect, useState } from 'react'
import AlertBanner, { ConnectionPill } from './components/AlertBanner'
import GuestSwitcher from './components/GuestSwitcher'
import LoginScreen from './components/LoginScreen'
import ReadyAlert from './components/ReadyAlert'
import { clearSession, getStoredUser, type AuthUser } from './lib/auth'
import GuestApp from './views/GuestApp'
import ParkOps from './views/ParkOps'

type Mode = 'guest' | 'ops'

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser())
  const [mode, setMode] = useState<Mode>(() => (getStoredUser()?.role === 'ops' ? 'ops' : 'guest'))
  const isOpsUser = user?.role === 'ops'
  const ops = isOpsUser && mode === 'ops'

  useEffect(() => {
    document.body.classList.toggle('ops-body', ops)
    return () => document.body.classList.remove('ops-body')
  }, [ops])

  function handleAuth(u: AuthUser) {
    setUser(u)
    setMode(u.role === 'ops' ? 'ops' : 'guest')
  }

  function handleLogout() {
    clearSession()
    setUser(null)
    setMode('guest')
    window.location.assign('/')
  }

  if (!user) {
    return <LoginScreen onAuth={handleAuth} />
  }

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
            {!ops && <GuestSwitcher />}
          </div>
          <div className="flex items-center gap-2.5">
            {isOpsUser && (
              <div role="group" aria-label="App mode" className={`inline-flex rounded-lg p-1 ${ops ? 'bg-slate-800' : 'bg-sky'}`}>
                {([
                  ['guest', 'Guest App'],
                  ['ops', 'Park Ops'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                    className={`rounded-md px-3 py-1.5 text-sm font-semibold transition ${
                      mode === id
                        ? ops ? 'bg-amber-400 text-slate-950' : 'bg-ink text-white shadow'
                        : ops ? 'text-slate-300 hover:bg-slate-700' : 'text-ink hover:bg-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                ops
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  : 'border-mist text-ink/70 hover:bg-white'
              }`}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <AlertBanner />
      <ReadyAlert />
      <main>
        <div hidden={ops}>
          <GuestApp />
        </div>
        {isOpsUser && (
          <div hidden={!ops}>
            <ParkOps />
          </div>
        )}
      </main>
    </div>
  )
}
