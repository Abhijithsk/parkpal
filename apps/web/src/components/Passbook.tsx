import OrderTracker from './OrderTracker'
import Ticket from './Ticket'
import { isOrderDone } from '../lib/format'
import { ORDER_HISTORY_TTL_MS, type OrderHistoryItem } from '../lib/AppState'
import type { Order, Pass } from '../lib/types'

interface Props {
  passes: Pass[]
  orders: Order[]
  onClearPasses: () => void
  onClearOrders: () => void
  orderHistory: OrderHistoryItem[]
  onClearHistory: () => void
  onBrowseRides: () => void
  onBrowseFood: () => void
}

export default function Passbook({ passes, orders, onClearPasses, onClearOrders, orderHistory, onClearHistory, onBrowseRides, onBrowseFood }: Props) {
  const active = orders.filter((o) => !(o.status === 'picked_up' || o.status === 'collected'))
  const past = orders.filter((o) => o.status === 'picked_up' || o.status === 'collected')
  return (
    <div className="space-y-8">
      <section aria-label="Virtual passes" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-extrabold">Virtual passes</h2>
          {passes.length > 0 && (
            <button className="text-sm font-semibold underline" onClick={onClearPasses}>
              Clear passes
            </button>
          )}
        </div>
        {passes.length === 0 ? (
          <div className="card flex flex-col items-start gap-3 p-5">
            <p className="text-sm">No passes yet. Claim a return time on any open ride and it lands here as a boarding pass.</p>
            <button className="btn-ticket" onClick={onBrowseRides}>Find a ride</button>
          </div>
        ) : (
          <ul className="grid gap-5 md:grid-cols-2">
            {passes.map((p) => (
              <li key={p.id}>
                <Ticket pass={p} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Food pickup orders" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-extrabold">Food pickup</h2>
          {orders.length > 0 && (
            <button className="text-sm font-semibold underline" onClick={onClearOrders}>
              Clear orders
            </button>
          )}
        </div>
        {orders.length === 0 ? (
          <div className="card flex flex-col items-start gap-3 p-5">
            <p className="text-sm">No orders yet. Order ahead and your pickup code shows up here.</p>
            <button className="btn-ticket" onClick={onBrowseFood}>Order food</button>
          </div>
        ) : (
          <>
            <ul className="grid gap-4 md:grid-cols-2">
              {active.map((o) => (
                <li key={o.id}>
                  <OrderTracker order={o} />
                </li>
              ))}
            </ul>
            {past.length > 0 && <p className="text-sm text-ink/60">{past.length} earlier {past.length === 1 ? 'order' : 'orders'} collected.</p>}
            {active.length === 0 && past.length > 0 && <p className="text-sm">All caught up. Nothing waiting for pickup.</p>}
          </>
        )}
      </section>

      <section aria-label="Order history" className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-extrabold">Order history</h2>
            <p className="text-xs text-ink/60">Automatically deleted after 14 days</p>
          </div>
          {orderHistory.length > 0 && (
            <button className="text-sm font-semibold underline" onClick={onClearHistory}>
              Clear history
            </button>
          )}
        </div>
        {orderHistory.length === 0 ? (
          <div className="card p-5">
            <p className="text-sm text-ink/70">No past orders yet. Collected food orders appear here for 14 days.</p>
          </div>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {orderHistory.map(({ order, archivedAt }) => {
              const rec = order as unknown as Record<string, unknown>
              const title = String(rec.restaurant_name ?? rec.restaurantName ?? rec.restaurant_id ?? 'Food Order')
              const code = rec.pickup_code ?? rec.pickupCode
              const daysLeft = Math.max(1, Math.ceil((archivedAt + ORDER_HISTORY_TTL_MS - Date.now()) / (24 * 60 * 60 * 1000)))
              return (
                <li key={order.id} className="card flex items-center justify-between gap-3 p-4 opacity-90">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{title}</p>
                    <p className="text-xs text-ink/60">
                      {code ? `Code ${String(code)} ? ` : ''}
                      Collected {new Date(archivedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-sky px-2.5 py-1 text-xs font-semibold text-ink/70">
                    {daysLeft}d left
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

export const activeOrderCount = (orders: Order[]): number => orders.filter((o) => !isOrderDone(o)).length
