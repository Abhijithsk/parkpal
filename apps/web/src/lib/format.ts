import type { Order } from './types'

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function fmtClock(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
/** All money in the app is INR. Cents from the BFF are converted with cents / 100 at the API boundary. */
export function fmtINR(n: number | null): string {
  return n === null ? '' : inr.format(n)
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) {
    return e.message === 'Failed to fetch'
      ? 'Cannot reach the ParkPal BFF at 127.0.0.1:8000. Is it running?'
      : e.message
  }
  return String(e)
}

export function prettyJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}

export function displayCode(code: string): string {
  return code.startsWith('#') ? code : `#${code}`
}

export function orderStep(status: string): 0 | 1 | 2 {
  const s = status.toLowerCase()
  if (s === 'ready' || s === 'picked_up' || s === 'collected' || s === 'completed') return 2
  if (s === 'preparing' || s === 'in_progress' || s === 'cooking' || s === 'accepted') return 1
  return 0
}

export const isOrderDone = (o: Order): boolean => orderStep(o.status) === 2

function clock(totalSec: number): string {
  const d = Math.floor(totalSec / 86400)
  const h = Math.floor((totalSec % 86400) / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (d > 0) return `${d}d ${h}h`
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export interface Countdown {
  state: 'upcoming' | 'open' | 'expired'
  label: string
}

export function passCountdown(startIso: string, endIso: string, now: number): Countdown {
  const start = new Date(startIso).getTime()
  const end = new Date(endIso).getTime()
  if (Number.isNaN(start) || Number.isNaN(end)) return { state: 'upcoming', label: 'Time to be confirmed' }
  if (now < start) return { state: 'upcoming', label: `Starts in ${clock(Math.ceil((start - now) / 1000))}` }
  if (now <= end) return { state: 'open', label: `Board now · ${clock(Math.ceil((end - now) / 1000))} left` }
  return { state: 'expired', label: 'Window ended' }
}
