import PaymentModal from './PaymentModal'
import { useMemo, useState } from 'react'
import OrderTracker from './OrderTracker'
import { createOrder } from '../lib/api'
import { useApp } from '../lib/AppState'
import { errMsg, fmtINR } from '../lib/format'
import type { Restaurant } from '../lib/types'

interface Props {
  restaurants: Restaurant[]
  loading: boolean
  error: string | null
  focusId: string | null
}

export default function FoodTab({ restaurants, loading, error, focusId }: Props) {
  const { order, upsertOrder, familyId, setFamilyId } = useApp()
  const [cart, setCart] = useState<Record<string, Record<string, number>>>({})
  const [placing, setPlacing] = useState<string | null>(null)
  const [payTarget, setPayTarget] = useState<{ restaurant: Restaurant; amount: number } | null>(null)
  const [orderError, setOrderError] = useState<string | null>(null)
  const [familyDraft, setFamilyDraft] = useState('')

  const totals = useMemo(() => {
    const out: Record<string, { count: number; price: number | null }> = {}
    for (const r of restaurants) {
      let count = 0
      let price: number | null = 0
      for (const it of r.menu) {
        const q = cart[r.id]?.[it.id] ?? 0
        count += q
        if (q > 0) price = price === null || it.price === null ? null : price + it.price * q
      }
      out[r.id] = { count, price }
    }
    return out
  }, [cart, restaurants])

  const adjust = (rid: string, iid: string, delta: number) =>
    setCart((c) => ({ ...c, [rid]: { ...c[rid], [iid]: Math.max(0, (c[rid]?.[iid] ?? 0) + delta) } }))

  async function place(r: Restaurant) {
    if (placing) return
    const lines = r.menu.map((item) => ({ item, qty: cart[r.id]?.[item.id] ?? 0 })).filter((l) => l.qty > 0)
    if (lines.length === 0) return
    setPlacing(r.id)
    setOrderError(null)
    try {
      upsertOrder(await createOrder({ familyId, restaurant: r, lines }))
      setCart((c) => ({ ...c, [r.id]: {} }))
    } catch (e) {
      setOrderError(errMsg(e))
    } finally {
      setPlacing(null)
    }
  }

  return (
    <div className="space-y-5">
      {order && <OrderTracker order={order} />}

      {!familyId && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
          <label htmlFor="food-family" className="text-sm font-semibold">
            Maya's family ID (from the seed data) is needed to place orders
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="food-family"
              value={familyDraft}
              onChange={(e) => setFamilyDraft(e.target.value)}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              className="min-w-0 flex-1 rounded-md border border-mist bg-white px-2 py-1.5 text-sm"
            />
            <button className="btn-primary !py-1.5" disabled={!familyDraft.trim()} onClick={() => setFamilyId(familyDraft.trim())}>
              Save
            </button>
          </div>
        </div>
      )}

      {orderError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{orderError}</p>}
      {loading && <p className="text-sm">Loading menus…</p>}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        {restaurants.map((r) => {
          const t = totals[r.id] ?? { count: 0, price: 0 }
          return (
            <section key={r.id} className={`card p-4 ${focusId === r.id ? 'ring-2 ring-amber-400' : ''}`}>
              <h3 className="font-display text-xl font-extrabold">{r.name}</h3>
              {r.location && <p className="text-sm text-ink/70">{r.location}</p>}
              <ul className="mt-3 divide-y divide-mist">
                {r.menu.map((it) => {
                  const q = cart[r.id]?.[it.id] ?? 0
                  return (
                    <li key={it.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="font-semibold">{it.name}</p>
                        {it.description && <p className="text-sm text-ink/70">{it.description}</p>}
                        <p className="text-sm font-bold tabular-nums text-ink/80">{fmtINR(it.price)}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {q > 0 && (
                          <>
                            <button className="btn-ghost !px-2.5 !py-1" onClick={() => adjust(r.id, it.id, -1)} aria-label={`Remove one ${it.name}`}>−</button>
                            <span className="w-5 text-center text-sm font-bold">{q}</span>
                          </>
                        )}
                        <button className="btn-ghost !px-2.5 !py-1" onClick={() => adjust(r.id, it.id, 1)} aria-label={`Add ${it.name}`}>
                          {q > 0 ? '+' : 'Add'}
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {t.count > 0 && (
                <p className="mt-3 flex justify-between border-t border-mist pt-3 text-sm font-bold">
                  <span>Cart · {t.count} {t.count === 1 ? 'item' : 'items'}</span>
                  <span className="tabular-nums">{fmtINR(t.price)}</span>
                </p>
              )}
              <button className="btn-ticket mt-3 w-full" disabled={t.count === 0 || placing !== null || !familyId} onClick={() => setPayTarget({ restaurant: r, amount: t.price ?? 0 })}>
                {placing === r.id ? 'Placing order…' : t.count === 0 ? 'Add items to order' : `Place pickup order${t.price !== null ? ` · ${fmtINR(t.price)}` : ''}`}
              </button>
            </section>
          )
        })}
      </div>
          <PaymentModal
        open={payTarget !== null}
        title={payTarget ? `Food Pickup · ${payTarget.restaurant.name}` : 'Food Pickup'}
        subtitle="Pay online to send your order to the kitchen"
        amount={payTarget?.amount ?? 0}
        onClose={() => setPayTarget(null)}
        onSuccess={() => {
          const target = payTarget?.restaurant
          setPayTarget(null)
          if (target) void place(target)
        }}
      />
    </div>
  )
}
