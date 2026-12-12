import { useApp } from '../lib/AppState'
import type { Ride } from '../lib/types'

interface Props {
  rides: Ride[]
  heightFilterOn: boolean
  onSelect: (ride: Ride) => void
}

function waitPill(m: number | null): string {
  if (m === null) return 'bg-slate-100 text-slate-700'
  if (m < 20) return 'bg-emerald-100 text-emerald-800'
  if (m < 45) return 'bg-amber-100 text-amber-900'
  return 'bg-rose-100 text-rose-800'
}

export default function RideBoard({ rides, heightFilterOn, onSelect }: Props) {
  const { activeGuest } = useApp()
  if (rides.length === 0) {
    return (
      <p className="card border-dashed p-6 text-center text-sm">
        No rides yet. Start the BFF and ride simulator, then this board fills in by itself.
      </p>
    )
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rides.map((ride) => {
        const held = ride.status === 'weather_hold'
        const tooTall = ride.min_height_cm > activeGuest.height_cm
        const dim = heightFilterOn && tooTall
        return (
          <li key={ride.id}>
            <button
              onClick={() => onSelect(ride)}
              disabled={held}
              aria-label={`${ride.name}, ${held ? 'weather hold' : `${ride.wait_minutes ?? 'unknown'} minute wait`}`}
              className={`card flex h-full w-full flex-col gap-3 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-ink/30 hover:shadow-lg ${
                held ? 'hold-stripes' : ''
              } ${dim ? 'opacity-45' : ''}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-extrabold leading-tight">{ride.name}</h3>
                  <p className="text-sm text-ink/70">{ride.zone}</p>
                </div>
                {held ? (
                  <span className="badge bg-sky-100 text-sky-900">Weather hold</span>
                ) : (
                  <span className={`badge px-2.5 py-1 text-sm tabular-nums ${waitPill(ride.wait_minutes)}`}>
                    {ride.wait_minutes ?? '–'} min
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span className={`badge ${ride.environment === 'indoor' ? 'bg-sky-100 text-sky-900' : 'bg-lime-100 text-lime-900'}`}>{ride.environment}</span>
                <span className={`badge ${held ? 'bg-slate-200 text-slate-700' : 'bg-emerald-600 text-white'}`}>{held ? 'weather_hold' : 'open'}</span>
                <span className="badge bg-sky text-ink">Min {ride.min_height_cm} cm</span>
                <span className="badge bg-sky text-ink">Thrill {String(ride.thrill_level)}</span>
              </div>
              {tooTall && (
                <p className="rounded-md bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800">
                  Too tall for ${activeGuest.name} — requires {ride.min_height_cm} cm
                </p>
              )}
              <p className="mt-auto text-sm font-semibold text-ink/80">
                {held ? 'Passes paused until the weather clears' : 'See return times'}
              </p>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
