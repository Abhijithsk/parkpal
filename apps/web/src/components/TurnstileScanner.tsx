import { useEffect, useState } from 'react'
import { getToken } from '../lib/auth'

interface RecentPass {
  id: string
  ride_name: string
  status: string
  rider_count: number
  pass_token: string
}

interface ScanResult {
  decision: 'GRANTED' | 'DENIED'
  reason: string
  ride_name?: string
  rider_count?: number
}

export default function TurnstileScanner() {
  const [passes, setPasses] = useState<RecentPass[]>([])
  const [token, setToken] = useState('')
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState<ScanResult | null>(null)

  async function loadPasses() {
    try {
      const res = await fetch('/api/reservations')
      if (res.ok) {
        const data = (await res.json()) as RecentPass[]
        setPasses(data)
        if (!token && data.length > 0) setToken(data[0].pass_token)
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadPasses()
  }, [])

  async function handleScan(passToken = token) {
    if (!passToken.trim()) return
    setScanning(true)
    setResult(null)
    try {
      const jwt = getToken()
      const res = await fetch('/api/turnstile/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
        },
        body: JSON.stringify({ pass_token: passToken.trim() }),
      })
      const data = (await res.json()) as ScanResult
      setResult(data)
      await loadPasses()
    } catch {
      setResult({ decision: 'DENIED', reason: 'Scanner network error' })
    } finally {
      setScanning(false)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-white">Turnstile Gate Scanner</h2>
          <p className="text-xs text-slate-400">HMAC-SHA256 QR verification &amp; single-use replay guard</p>
        </div>
        <button
          type="button"
          onClick={loadPasses}
          className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-300 hover:bg-slate-800"
        >
          Refresh Passes
        </button>
      </div>

      {passes.length > 0 && (
        <div className="mt-4">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Quick-Select Recent Pass
          </label>
          <select
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          >
            {passes.map((p) => (
              <option key={p.id} value={p.pass_token}>
                {p.ride_name} ? {p.rider_count} rider(s) ? [{p.status.toUpperCase()}]
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="mt-3 flex gap-2">
        <input
          type="text"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Paste signed PP1.... QR pass token"
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-amber-300 placeholder:text-slate-600"
        />
        <button
          type="button"
          disabled={scanning || !token.trim()}
          onClick={() => handleScan()}
          className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
        >
          {scanning ? 'Scanning?' : 'Scan Gate'}
        </button>
      </div>

      {scanning && (
        <div className="relative mt-4 h-12 overflow-hidden rounded-xl border border-amber-400/30 bg-slate-950">
          <div className="animate-scan-beam h-1 w-full bg-gradient-to-r from-transparent via-amber-400 to-transparent shadow-[0_0_12px_#fbbf24]" />
          <p className="absolute inset-0 flex items-center justify-center font-mono text-[11px] tracking-widest text-amber-300/80">
            VERIFYING HMAC-SHA256 SIGNATURE?
          </p>
        </div>
      )}

      {result && (
        <div
          className={`animate-pop-in mt-4 rounded-xl border p-4 transition-all ${
            result.decision === 'GRANTED'
              ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-extrabold tracking-wide">
              {result.decision === 'GRANTED' ? '? ACCESS GRANTED' : '? ACCESS DENIED'}
            </span>
            {result.ride_name && <span className="text-xs opacity-80">{result.ride_name}</span>}
          </div>
          <p className="mt-1 text-xs opacity-90">{result.reason}</p>
        </div>
      )}
    </section>
  )
}
