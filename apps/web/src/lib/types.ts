export type Environment = 'indoor' | 'outdoor'
export type RideStatus = 'open' | 'weather_hold' | (string & {})

export interface Ride {
  id: string // slug, e.g. "thunder-run"
  name: string
  zone: string
  environment: Environment
  min_height_cm: number
  thrill_level: string | number
  status: RideStatus
  wait_minutes: number | null
  map_x: number | null
  map_y: number | null
}

export interface Slot {
  id: string
  slot_start: string
  slot_end: string
  capacity: number
  booked: number
  remaining: number
}

export interface RideDetail extends Ride {
  slots: Slot[]
}

export interface Pass {
  id: string
  code: string
  rideId: string
  rideName: string
  slotStart: string
  slotEnd: string
  riders: number
  createdAt: string
}

export interface MenuItem {
  id: string
  name: string
  description: string
  price: number | null
}

export interface Restaurant {
  id: string
  name: string
  location: string
  map_x: number | null
  map_y: number | null
  menu: MenuItem[]
}

export type OrderStatus = 'placed' | 'preparing' | 'ready' | 'picked_up' | (string & {})

export interface OrderLine {
  name: string
  qty: number
  price: number | null // INR per unit
}

export interface Order {
  id: string
  code: string
  status: OrderStatus
  restaurantId: string
  restaurantName: string
  lines: OrderLine[]
  totalInr: number | null
  placedAt: string
}

export interface ConciergeResult {
  reply: string
  guardrail_blocked: boolean
  guardrail_code: string | null
  actions: unknown[]
  outcome: string | null
  published: unknown
}

export type Tone = 'warn' | 'ok' | 'agent' | 'info'

export interface ParkEvent {
  id: number
  receivedAt: string
  type: string
  tone: Tone
  payload: unknown
}

export interface Toast {
  id: number
  tone: Tone
  title: string
  message: string
}
