import { getToken } from './auth'
import type {
  ConciergeResult,
  MenuItem,
  Order,
  Pass,
  Restaurant,
  Ride,
  RideDetail,
  Slot,
} from './types'
import { isRecord } from './format'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function detailOf(body: unknown, fallback: string): string {
  if (isRecord(body)) {
    const d = body.detail ?? body.message ?? body.error
    if (typeof d === 'string') return d
    if (Array.isArray(d)) {
      return d.map((x) => (isRecord(x) && typeof x.msg === 'string' ? x.msg : JSON.stringify(x))).join('; ')
    }
    if (isRecord(d)) return typeof d.message === 'string' ? d.message : JSON.stringify(d)
  }
  if (typeof body === 'string' && body.length > 0 && body.length < 300) return body
  return fallback
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (method !== 'GET' && !headers['Idempotency-Key'] && !headers['idempotency-key']) {
    headers['Idempotency-Key'] =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
  const res = await fetch(path, {
    method,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!res.ok) throw new ApiError(res.status, detailOf(parsed, `${method} ${path} failed (${res.status})`))
  return parsed as T
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : v == null ? fallback : String(v))
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

// ---------- Rides ----------
export async function listRides(): Promise<Ride[]> {
  const raw = await request<unknown>('GET', '/api/rides')
  const arr = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.rides) ? raw.rides : []
  return arr.filter(isRecord).map((r) => ({
    id: str(r.id ?? r.slug),
    name: str(r.name),
    zone: str(r.zone),
    environment: r.environment === 'indoor' ? 'indoor' : 'outdoor',
    min_height_cm: num(r.min_height_cm) ?? 0,
    thrill_level: typeof r.thrill_level === 'number' ? r.thrill_level : str(r.thrill_level, '—'),
    status: str(r.status, 'open'),
    wait_minutes: num(r.wait_minutes),
    map_x: num(r.map_x),
    map_y: num(r.map_y),
  }))
}

export async function getRide(slug: string): Promise<RideDetail> {
  const r = await request<Record<string, unknown>>('GET', `/api/rides/${encodeURIComponent(slug)}`)
  const slots: Slot[] = (Array.isArray(r.slots) ? r.slots : []).filter(isRecord).map((s) => {
    const capacity = num(s.capacity) ?? 0
    const booked = num(s.booked) ?? 0
    return {
      id: str(s.id),
      slot_start: str(s.slot_start),
      slot_end: str(s.slot_end),
      capacity,
      booked,
      remaining: num(s.remaining) ?? Math.max(capacity - booked, 0),
    }
  })
  return {
    id: str(r.id ?? r.slug ?? slug),
    name: str(r.name),
    zone: str(r.zone),
    environment: r.environment === 'indoor' ? 'indoor' : 'outdoor',
    min_height_cm: num(r.min_height_cm) ?? 0,
    thrill_level: typeof r.thrill_level === 'number' ? r.thrill_level : str(r.thrill_level, '—'),
    status: str(r.status, 'open'),
    wait_minutes: num(r.wait_minutes),
    map_x: num(r.map_x),
    map_y: num(r.map_y),
    slots,
  }
}

// ---------- Reservations ----------
export interface ReservationInput {
  familyId: string
  ride: RideDetail
  slot: Slot
  riderCount: number
}

export async function createReservation(input: ReservationInput): Promise<Pass> {
  const r = await request<Record<string, unknown>>('POST', '/api/reservations', {
    family_id: input.familyId,
    ride_id: input.ride.id,
    slot_id: input.slot.id,
    rider_count: input.riderCount,
  })
  const id = str(r.id ?? r.reservation_id, crypto.randomUUID())
  return {
    id,
    code: str(r.confirmation_code ?? r.code ?? r.pass_code, id.slice(0, 8).toUpperCase()),
    rideId: input.ride.id,
    rideName: input.ride.name,
    slotStart: input.slot.slot_start,
    slotEnd: input.slot.slot_end,
    riders: input.riderCount,
    createdAt: new Date().toISOString(),
  }
}

// ---------- Food ----------
export async function listRestaurants(): Promise<Restaurant[]> {
  const raw = await request<unknown>('GET', '/api/restaurants')
  const arr = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.restaurants) ? raw.restaurants : []
  return arr.filter(isRecord).map((r) => {
    const rawMenu = r.menu_items ?? r.menu ?? r.items ?? []
    const menu: MenuItem[] = (Array.isArray(rawMenu) ? rawMenu : []).filter(isRecord).map((m) => {
      const cents = num(m.price_cents)
      return {
        id: str(m.id ?? m.menu_item_id ?? m.slug),
        name: str(m.name),
        description: str(m.description),
        price: cents !== null ? cents / 100 : num(m.price),
      }
    })
    return {
      id: str(r.id ?? r.slug),
      name: str(r.name),
      location: str(r.location ?? r.zone),
      map_x: num(r.map_x),
      map_y: num(r.map_y),
      menu,
    }
  })
}

export interface OrderInput {
  familyId: string
  restaurant: Restaurant
  lines: { item: MenuItem; qty: number }[]
}

export async function createOrder(input: OrderInput): Promise<Order> {
  // Superset of plausible field names: FastAPI/Pydantic ignores unknown keys by default,
  // so this works whichever naming the BFF's OrderCreate schema chose.
  const r = await request<Record<string, unknown>>('POST', '/api/orders', {
    family_id: input.familyId,
    guest_id: (JSON.parse(localStorage.getItem('parkpal.activeGuestId') || '"maya"') || 'maya'),
    restaurant_id: input.restaurant.id,
    items: input.lines.map((l) => ({
      menu_item_id: l.item.id,
      item_id: l.item.id,
      quantity: l.qty,
    })),
  })
  const id = str(r.order_id ?? r.id)
  const totalCents = num(r.total_cents)
  const computed = input.lines.reduce<number | null>(
    (sum, l) => (sum === null || l.item.price === null ? null : sum + l.item.price * l.qty),
    0,
  )
  return {
    id,
    code: str(r.pickup_code ?? r.code ?? r.pickup_token, id.slice(0, 4).toUpperCase()),
    status: str(r.status, 'placed'),
    restaurantId: input.restaurant.id,
    restaurantName: input.restaurant.name,
    lines: input.lines.map((l) => ({ name: l.item.name, qty: l.qty, price: l.item.price })),
    totalInr: totalCents !== null ? totalCents / 100 : (computed ?? num(r.total)),
    placedAt: new Date().toISOString(),
  }
}

export async function setOrderStatus(orderId: string, status: string): Promise<string> {
  const r = await request<unknown>('PATCH', `/api/orders/${encodeURIComponent(orderId)}/status`, { status })
  return isRecord(r) && typeof r.status === 'string' ? r.status : status
}

// ---------- Concierge ----------
function toConcierge(r: unknown): ConciergeResult {
  const o = isRecord(r) ? r : {}
  return {
    reply: str(o.reply ?? o.message),
    guardrail_blocked: o.guardrail_blocked === true,
    guardrail_code: o.guardrail_code == null ? null : str(o.guardrail_code),
    actions: Array.isArray(o.actions) ? o.actions : [],
    outcome: o.outcome == null ? null : typeof o.outcome === 'string' ? o.outcome : JSON.stringify(o.outcome),
    published: o.published ?? null,
  }
}

export async function conciergeChat(message: string): Promise<ConciergeResult> {
  return toConcierge(await request<unknown>('POST', '/api/concierge/chat', { guest_id: (JSON.parse(localStorage.getItem('parkpal.activeGuestId') || '"maya"') || 'maya'), message }))
}

export async function rebookWeather(): Promise<ConciergeResult> {
  return toConcierge(
    await request<unknown>('POST', '/api/concierge/rebook-weather', {
      guest_id: (JSON.parse(localStorage.getItem('parkpal.activeGuestId') || '"maya"') || 'maya'),
      affected_ride_id: 'thunder-run',
    }),
  )
}

// ---------- Park Ops ----------
export const simRain = (): Promise<unknown> => request('POST', '/admin/sim/rain')
export const simReset = (): Promise<unknown> => request('POST', '/admin/sim/reset')
