import { useState , useEffect } from 'react'
import ConciergeDrawer from '../components/ConciergeDrawer'
import FoodTab from '../components/FoodTab'
import { ShieldIcon } from '../components/Icons'
import ParkMap from '../components/ParkMap'
import PassDrawer from '../components/PassDrawer'
import Passbook, { activeOrderCount } from '../components/Passbook'
import RideBoard from '../components/RideBoard'
import { useApp, usePersistentState } from '../lib/AppState'
import { useRestaurants } from '../lib/useRestaurants'
import { useRides } from '../lib/useRides'
import type { Pass, Ride } from '../lib/types'

type Tab = 'rides' | 'food' | 'passbook'

export default function GuestApp() {
  const { activeGuest } = useApp()
  const { orders, clearOrders, orderHistory, clearOrderHistory, refreshTick } = useApp()
  const [tab, setTab] = useState<Tab>('rides')
  const [view, setView] = useState<'map' | 'board'>('map')
  const [heightOn, setHeightOn] = useState(true)
  const [selected, setSelected] = useState<Ride | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [foodFocus, setFoodFocus] = useState<string | null>(null)
  const [passes, setPasses] = usePersistentState<Pass[]>('parkpal.passes', [])
  const { rides, loading, error } = useRides()
  const food = useRestaurants()


  useEffect(() => {
    if (passes.length === 0) return
    let cancelled = false
    const timers: number[] = []
    async function checkRedeemed() {
      try {
        const res = await fetch('/api/reservations')
        if (!res.ok || cancelled) return
        const rows = (await res.json()) as Array<{ id?: string; pass_token?: string; status?: string; redeemed_at?: string | null }>
        const redeemed = new Set<string>()
        for (const r of rows) {
          const st = (r.status || '').toLowerCase()
          if (st === 'redeemed' || st === 'used' || st === 'cancelled' || r.redeemed_at) {
            if (r.id) redeemed.add(r.id)
            if (r.pass_token) redeemed.add(r.pass_token)
          }
        }
        const toClear = passes.filter((p) => redeemed.has(p.id) || (p.pass_token && redeemed.has(p.pass_token)))
        if (toClear.length > 0 && !cancelled) {
          const ids = new Set(toClear.map((p) => p.id))
          const t = window.setTimeout(() => {
            setPasses((prev) => prev.filter((p) => !ids.has(p.id)))
          }, 5000)
          timers.push(t)
        }
      } catch {
        // ignore transient network errors
      }
    }
    void checkRedeemed()
    const poll = window.setInterval(() => void checkRedeemed(), 5000)
    return () => {
      cancelled = true
      window.clearInterval(poll)
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [passes, setPasses, refreshTick])

  const open = rides.filter((r) => r.status !== 'weather_hold').length
  const held = rides.length - open
  const passbookCount = passes.length + activeOrderCount(orders)

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'rides', label: 'Rides' },
    { id: 'food', label: 'Food pickup' },
    { id: 'passbook', label: 'My Passbook', badge: passbookCount },
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5">
      <section className="card flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-400 font-display text-2xl font-extrabold">{activeGuest.name.charAt(0).toUpperCase()}</div>
          <div>
            <h1 className="font-display text-2xl font-extrabold leading-tight">{activeGuest.name}</h1>
            <p className="text-sm text-ink/70">
              <span className="font-semibold text-emerald-700">{open} open</span>
              {held > 0 && <span className="font-semibold text-sky-800"> · {held} on weather hold</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 py-1.5 text-sm font-bold text-emerald-800">
            <ShieldIcon /> Height-safe filter
          </span>
          <div role="group" aria-label="Height filter" className="inline-flex rounded-lg bg-sky p-1">
            {[
              { on: true, label: `${activeGuest.height_cm} cm` },
              { on: false, label: 'All Heights' },
            ].map((o) => (
              <button
                key={o.label}
                aria-pressed={heightOn === o.on}
                onClick={() => setHeightOn(o.on)}
                className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition ${heightOn === o.on ? 'bg-ink text-white shadow' : 'text-ink hover:bg-white'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div role="tablist" aria-label="Guest sections" className="flex gap-1 overflow-x-auto border-b border-mist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-4 px-4 py-2.5 font-display text-base font-extrabold transition ${
              tab === t.id ? 'border-amber-400 text-ink' : 'border-transparent text-ink/55 hover:text-ink'
            }`}
          >
            {t.label}
            {t.badge ? <span className="rounded-full bg-ink px-2 py-0.5 text-xs text-white">{t.badge}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'rides' && (
        <section aria-label="Rides" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-extrabold">Live park</h2>
            <div role="group" aria-label="Rides layout" className="inline-flex rounded-lg bg-sky p-1">
              {(['map', 'board'] as const).map((v) => (
                <button
                  key={v}
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition ${view === v ? 'bg-ink text-white shadow' : 'text-ink hover:bg-white'}`}
                >
                  {v === 'map' ? 'Map View' : 'Board View'}
                </button>
              ))}
            </div>
          </div>
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{error}</p>}
          {loading ? (
            <p className="text-sm">Loading rides…</p>
          ) : view === 'map' ? (
            <ParkMap
              rides={rides}
              restaurants={food.restaurants}
              heightFilterOn={heightOn}
              onSelectRide={setSelected}
              onSelectRestaurant={(r) => {
                setFoodFocus(r.id)
                setTab('food')
              }}
            />
          ) : (
            <RideBoard rides={rides} heightFilterOn={heightOn} onSelect={setSelected} />
          )}
        </section>
      )}

      {tab === 'food' && <FoodTab restaurants={food.restaurants} loading={food.loading} error={food.error} focusId={foodFocus} />}

      {tab === 'passbook' && (
        <Passbook
          passes={passes}
          orders={orders}
          onClearPasses={() => setPasses([])}
          onClearOrders={clearOrders}
          orderHistory={orderHistory}
          onClearHistory={clearOrderHistory}
          onBrowseRides={() => setTab('rides')}
          onBrowseFood={() => setTab('food')}
        />
      )}

      <button
        onClick={() => setChatOpen(true)}
        className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-ink px-5 py-3 font-display text-base font-extrabold text-white shadow-xl transition hover:-translate-y-0.5 hover:bg-[#223449]"
      >
        <span className="h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden />
        Ask the concierge
      </button>

      <PassDrawer
        ride={selected}
        heightFilterOn={heightOn}
        onClose={() => setSelected(null)}
        onBooked={(p) => setPasses((prev) => [p, ...prev].slice(0, 12))}
      />
      <ConciergeDrawer open={chatOpen} onClose={() => setChatOpen(false)} rides={rides} onPickRide={setSelected} />
    </div>
  )
}
