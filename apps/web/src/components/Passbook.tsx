import OrderTracker from './OrderTracker'
import Ticket from './Ticket'
import { isOrderDone } from '../lib/format'
import type { Order, Pass } from '../lib/types'

interface Props {
  passes: Pass[]
  orders: Order[]
  onClearPasses: () => void
  onClearOrders: () => void
  onBrowseRides: () => void
  onBrowseFood: () => void
}

export default function Passbook({ passes, orders, onClearPasses, onClearOrders, onBrowseRides, onBrowseFood }: Props) {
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
    </div>
  )
}

export const activeOrderCount = (orders: Order[]): number => orders.filter((o) => !isOrderDone(o)).length
