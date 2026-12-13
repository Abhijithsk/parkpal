import { useState, type FormEvent } from 'react'
import { loginWithPassword, quickLogin, type AuthUser, type UserRole } from '../lib/auth'

export default function LoginScreen({ onAuth }: { onAuth: (u: AuthUser) => void }) {
  const [email, setEmail] = useState('family@parkpal.app')
  const [password, setPassword] = useState('parkpal123')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      onAuth(await loginWithPassword(email, password))
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  async function onQuick(role: UserRole) {
    setBusy(true)
    setErr(null)
    try {
      onAuth(await quickLogin(role))
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Quick login failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-canvas via-sky/40 to-amber-50 px-4">
      <div className="animate-pop-in w-full max-w-md rounded-2xl border border-mist bg-white/95 p-8 shadow-2xl backdrop-blur">
        <div className="text-center">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink">
            Park<span className="text-amber-500">Pal</span>
          </h1>
          <p className="mt-1 text-sm text-ink/60">Live Theme Park Concierge &amp; Control Room</p>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onQuick('guest')}
            className="rounded-xl border border-emerald-600/30 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
          >
            Maya&apos;s Family
            <span className="block text-[11px] font-normal text-emerald-700">Guest App</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onQuick('ops')}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            Park Ops
            <span className="block text-[11px] font-normal text-amber-400">Control Room</span>
          </button>
        </div>

        <div className="my-5 flex items-center gap-3 text-xs text-ink/40">
          <div className="h-px flex-1 bg-mist" />
          <span>or sign in with email</span>
          <div className="h-px flex-1 bg-mist" />
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-ink/70">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm text-ink"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink/70">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm text-ink"
              required
            />
          </div>
          {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{err}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-ink py-2.5 text-sm font-bold text-white transition hover:bg-ink/90 disabled:opacity-50"
          >
            {busy ? 'Signing in?' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  )
}
