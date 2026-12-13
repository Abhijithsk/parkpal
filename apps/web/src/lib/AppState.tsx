import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { playReadyChime } from './audio'
import { isOrderDone, isRecord } from './format'
import type { Order, ParkEvent, Toast, Tone } from './types'

export const MAYA_CM = 105
export const ORDER_HISTORY_TTL_MS = 14 * 24 * 60 * 60 * 1000
export interface OrderHistoryItem {
  order: Order
  archivedAt: number
}
export interface GuestProfile {
  id: string
  family_id: string
  name: string
  height_cm: number
  is_child: boolean
}

const FALLBACK_GUEST: GuestProfile = {
  id: 'maya',
  family_id: 'f0000000-0000-4000-8000-000000000001',
  name: 'Maya',
  height_cm: MAYA_CM,
  is_child: true,
}

const STREAM_URL = '/api/alerts/stream/all'
const NAMED_EVENTS = [
  'WEATHER_HOLD',
  'WEATHER_CLEARED',
  'WEATHER_RESET',
  'TRAY_READY',
  'ORDER_READY',
  'AGENT_REBOOKED',
  'ORDER_STATUS',
  'RESERVATION_CREATED',
  'alert',
  'weather',
  'food',
  'concierge',
]
const SILENT = new Set(['ping', 'heartbeat', 'keepalive', 'connected'])

export function classify(type: string): { tone: Tone; title: string } {
  const t = type.toUpperCase()
  if (t.includes('TRAY') || t.includes('READY')) return { tone: 'ok', title: 'Order ready' }
  if (t.includes('REBOOK') || t.includes('AGENT')) return { tone: 'agent', title: 'Concierge rebooked you' }
  if (t.includes('CLEAR') || t.includes('RESET')) return { tone: 'info', title: 'Weather cleared' }
  if (t.includes('WEATHER') || t.includes('RAIN') || t.includes('HOLD')) return { tone: 'warn', title: 'Weather hold' }
  return { tone: 'info', title: type }
}

function describe(type: string, title: string, obj: Record<string, unknown>): string {
  const direct = obj.message ?? obj.body ?? obj.detail ?? obj.text ?? obj.reply
  if (typeof direct === 'string' && direct) return direct
  const ride = obj.ride_name ?? obj.ride_id ?? obj.affected_ride_id
  const to = obj.new_ride_id ?? obj.to_ride_id ?? obj.replacement_ride_id
  if (typeof ride === 'string' && typeof to === 'string') return `${ride} → ${to}`
  if (typeof ride === 'string') return `${title}: ${ride}`
  return type
}

export function usePersistentState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* storage unavailable (private mode): keep in memory only */
    }
  }, [key, value])
  return [value, setValue]
}

interface AppState {
  live: boolean
  events: ParkEvent[]
  eventCount: number
  toasts: Toast[]
  dismissToast: (id: number) => void
  clearEvents: () => void
  refreshTick: number
  refresh: () => void
  orders: Order[]
  /** Most recently placed order. */
  order: Order | null
  upsertOrder: (o: Order) => void
  /** Moves an order to a new status. Passing no id targets the newest unfinished order. Fires the ready alert on the transition to ready. */
  patchOrder: (id: string | undefined, status: string) => Order | null
  removeOrder: (id: string) => void
  clearOrders: () => void
  orderHistory: OrderHistoryItem[]
  clearOrderHistory: () => void
  readyAlert: Order | null
  dismissReadyAlert: () => void
  familyId: string
  setFamilyId: (id: string) => void
  guests: GuestProfile[]
  activeGuest: GuestProfile
  setActiveGuestId: (id: string) => void
  addGuest: (input: { name: string; height_cm: number; is_child: boolean }) => Promise<void>
}

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp must be used inside <AppProvider>')
  return v
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState(false)
  const [events, setEvents] = useState<ParkEvent[]>([])
  const [eventCount, setEventCount] = useState(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [refreshTick, setRefreshTick] = useState(0)
  const [orders, setOrders] = usePersistentState<Order[]>('parkpal.orders', [])
  const [readyAlert, setReadyAlert] = useState<Order | null>(null)
  const [storedFamily, setStoredFamily] = usePersistentState<string>('parkpal.familyId', '')
  const [guests, setGuests] = useState<GuestProfile[]>([FALLBACK_GUEST])
  const [activeGuestId, setActiveGuestId] = usePersistentState<string>('parkpal.activeGuestId', '')
  const ordersRef = useRef<Order[]>(orders)
  const seq = useRef(0)
  const timers = useRef<Set<number>>(new Set())
  const refreshTimer = useRef<number | null>(null)

  const familyId = storedFamily || import.meta.env.VITE_MAYA_FAMILY_ID || ''


  useEffect(() => {
    const fid = familyId || FALLBACK_GUEST.family_id
    fetch(`/api/guests?family_id=${encodeURIComponent(fid)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: GuestProfile[]) => {
        if (Array.isArray(rows) && rows.length > 0) {
          setGuests(rows)
          setActiveGuestId((cur) => {
            if (cur && rows.some((g) => g.id === cur)) return cur
            const maya = rows.find((g) => g.name.toLowerCase() === 'maya')
            return (maya ?? rows[0]).id
          })
        }
      })
      .catch(() => {})
  }, [familyId, setActiveGuestId])

  const activeGuest = useMemo(
    () => guests.find((g) => g.id === activeGuestId) ?? guests[0] ?? FALLBACK_GUEST,
    [guests, activeGuestId],
  )

  const addGuest = useCallback(
    async (input: { name: string; height_cm: number; is_child: boolean }) => {
      const fid = familyId || FALLBACK_GUEST.family_id
      const res = await fetch('/api/guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, family_id: fid }),
      })
      if (!res.ok) throw new Error(`Failed to add guest (${res.status})`)
      const created = (await res.json()) as GuestProfile
      setGuests((prev) => [...prev, created])
      setActiveGuestId(created.id)
    },
    [familyId, setActiveGuestId],
  )

  const refresh = useCallback(() => setRefreshTick((n) => n + 1), [])
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const clearEvents = useCallback(() => setEvents([]), [])
  const dismissReadyAlert = useCallback(() => setReadyAlert(null), [])

  const commitOrders = useCallback(
    (next: Order[]) => {
      ordersRef.current = next
      setOrders(next)
    },
    [setOrders],
  )

  const upsertOrder = useCallback(
    (o: Order) => {
      const rest = ordersRef.current.filter((x) => x.id !== o.id)
      commitOrders([o, ...rest].slice(0, 20))
    },
    [commitOrders],
  )

  // The transition check reads a ref, so React StrictMode's double-invoked updaters can never double-fire the alert,
  // and a TRAY_READY that follows a Park Ops update is a harmless no-op.
  const patchOrder = useCallback(
    (id: string | undefined, status: string): Order | null => {
      const cur = ordersRef.current
      const idx = id !== undefined ? cur.findIndex((o) => o.id === id) : cur.findIndex((o) => !isOrderDone(o))
      if (idx < 0) return null
      const target = cur[idx]
      if (target.status === status) return null
      const updated: Order = { ...target, status }
      commitOrders(cur.map((o, i) => (i === idx ? updated : o)))
      if (status === 'ready') {
        setReadyAlert(updated)
        playReadyChime()
      }
      return updated
    },
    [commitOrders],
  )

  useEffect(() => {
    let es: EventSource | null = null
    let retry: number | null = null
    let disposed = false

    const readyFromEvent = (obj: Record<string, unknown>) => {
      const nested = isRecord(obj.payload) ? obj.payload : {}
      const ids = [obj.order_id, obj.orderId, nested.order_id].filter((v) => v != null).map(String)
      const codes = [obj.pickup_code, nested.pickup_code].filter((v) => v != null).map(String)
      if (ids.length === 0 && codes.length === 0) {
        patchOrder(undefined, 'ready') // event names no order: it is for the newest pending one
        return
      }
      const match = ordersRef.current.find((o) => ids.includes(o.id) || codes.includes(o.code))
      if (match) patchOrder(match.id, 'ready')
    }

    const handle = (name: string, e: MessageEvent<string>) => {
      const raw = e.data
      if (!raw) return
      let payload: unknown = raw
      try {
        payload = JSON.parse(raw)
      } catch {
        /* plain-text event */
      }
      const obj = isRecord(payload) ? payload : {}
      const type = String(obj.type ?? obj.event_type ?? obj.event ?? obj.code ?? (name === 'message' ? 'MESSAGE' : name))
      if (SILENT.has(type.toLowerCase())) return

      const { tone, title } = classify(type)
      const id = ++seq.current
      const receivedAt = new Date().toISOString()
      setEvents((prev) => [{ id, receivedAt, type, tone, payload }, ...prev].slice(0, 200))
      setEventCount((n) => n + 1)

      if (tone !== 'info') {
        const toast: Toast = { id, tone, title, message: describe(type, title, obj) }
        setToasts((prev) => [toast, ...prev].slice(0, 4))
        const t = window.setTimeout(() => {
          timers.current.delete(t)
          setToasts((prev) => prev.filter((x) => x.id !== id))
        }, 9000)
        timers.current.add(t)
      }

      if (tone === 'ok') readyFromEvent(obj)

      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current)
      refreshTimer.current = window.setTimeout(() => setRefreshTick((n) => n + 1), 250)
    }

    const connect = () => {
      if (disposed) return
      es = new EventSource(STREAM_URL)
      es.onopen = () => setLive(true)
      es.onmessage = (e) => handle('message', e)
      for (const name of NAMED_EVENTS) es.addEventListener(name, (e) => handle(name, e as MessageEvent<string>))
      es.onerror = () => {
        setLive(false)
        if (es && es.readyState === EventSource.CLOSED && !disposed) {
          es.close()
          retry = window.setTimeout(connect, 3000)
        }
      }
    }
    connect()

    const pending = timers.current
    return () => {
      disposed = true
      es?.close()
      if (retry !== null) window.clearTimeout(retry)
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current)
      pending.forEach((t) => window.clearTimeout(t))
      pending.clear()
    }
  }, [patchOrder])

  const removeOrder = useCallback(
    (id: string) => {
      setOrders((prev) => prev.filter((o) => o.id !== id))
    },
    [setOrders],
  )

  const [orderHistory, setOrderHistory] = usePersistentState<OrderHistoryItem[]>('parkpal.orderHistory', [])

  const clearOrders = useCallback(() => {
    setOrders([])
  }, [setOrders])

  const clearOrderHistory = useCallback(() => {
    setOrderHistory([])
  }, [setOrderHistory])

  // Auto-prune order history entries older than 14 days
  useEffect(() => {
    const prune = () => {
      const cutoff = Date.now() - ORDER_HISTORY_TTL_MS
      setOrderHistory((prev) => {
        const next = prev.filter((item) => item.archivedAt > cutoff)
        return next.length === prev.length ? prev : next
      })
    }
    prune()
    const interval = window.setInterval(prune, 60 * 60 * 1000)
    return () => window.clearInterval(interval)
  }, [setOrderHistory])

  // Move collected orders to 14-day history after 5s delay
  useEffect(() => {
    const done = orders.filter((o) => isOrderDone(o))
    if (done.length === 0) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      const cutoff = now - ORDER_HISTORY_TTL_MS
      const doneIds = new Set(done.map((o) => o.id))
      setOrderHistory((prev) => {
        const valid = prev.filter((item) => item.archivedAt > cutoff && !doneIds.has(item.order.id))
        const archived = done.map((order) => ({ order, archivedAt: now }))
        return [...archived, ...valid]
      })
      setOrders((prev) => prev.filter((o) => !doneIds.has(o.id)))
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [orders, setOrders, setOrderHistory])

  const value = useMemo<AppState>(
    () => ({
      live,
      events,
      eventCount,
      toasts,
      dismissToast,
      clearEvents,
      refreshTick,
      refresh,
      orders,
      order: orders[0] ?? null,
      upsertOrder,
      patchOrder,
      removeOrder,
      clearOrders,
      orderHistory,
      clearOrderHistory,
      readyAlert,
      dismissReadyAlert,
      familyId,
      setFamilyId: setStoredFamily,
      guests,
      activeGuest,
      setActiveGuestId,
      addGuest,
    }),
    [live, events, eventCount, toasts, dismissToast, clearEvents, refreshTick, refresh, orders, upsertOrder, patchOrder, removeOrder, clearOrders, orderHistory, clearOrderHistory, readyAlert, dismissReadyAlert, familyId, setStoredFamily, guests, activeGuest, setActiveGuestId, addGuest],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
