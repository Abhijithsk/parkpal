import { useMemo, useState } from 'react'
import { useApp } from '../lib/AppState'
import type { Restaurant, Ride } from '../lib/types'

interface Props {
  rides: Ride[]
  restaurants: Restaurant[]
  heightFilterOn: boolean
  onSelectRide: (r: Ride) => void
  onSelectRestaurant: (r: Restaurant) => void
}

const W = 840
const H = 540
const PAD = 76

interface Pin {
  key: string
  px: number
  py: number
  ride?: Ride
  restaurant?: Restaurant
}

function waitColor(w: number | null): string {
  if (w === null) return '#64748B'
  if (w < 20) return '#059669'
  if (w < 45) return '#D97706'
  return '#E11D48'
}

export const MAP_LEGEND = [
  { color: '#059669', label: 'Under 20 min' },
  { color: '#D97706', label: '20–45 min' },
  { color: '#E11D48', label: '45+ min' },
  { color: '#3B6FA0', label: 'Weather hold' },
]

export default function ParkMap({ rides, restaurants, heightFilterOn, onSelectRide, onSelectRestaurant }: Props) {
  const { activeGuest } = useApp()
  const [active, setActive] = useState<string | null>(null)

  const { pins, plotted, total } = useMemo(() => {
    const raw: { key: string; x: number; y: number; ride?: Ride; restaurant?: Restaurant }[] = []
    for (const r of rides) if (r.map_x !== null && r.map_y !== null) raw.push({ key: `r:${r.id}`, x: r.map_x, y: r.map_y, ride: r })
    for (const f of restaurants) if (f.map_x !== null && f.map_y !== null) raw.push({ key: `f:${f.id}`, x: f.map_x, y: f.map_y, restaurant: f })
    const totalCount = rides.length + restaurants.length
    if (raw.length === 0) return { pins: [] as Pin[], plotted: 0, total: totalCount }
    const xs = raw.map((p) => p.x)
    const ys = raw.map((p) => p.y)
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Fit whatever coordinate scale the BFF uses (0–1, 0–100, pixels) into the canvas.
    const fx = (v: number) => (maxX === minX ? W / 2 : PAD + ((v - minX) / (maxX - minX)) * (W - 2 * PAD))
    const fy = (v: number) => (maxY === minY ? H / 2 : PAD + ((v - minY) / (maxY - minY)) * (H - 2 * PAD))
    return {
      pins: raw.map((p) => ({ key: p.key, px: fx(p.x), py: fy(p.y), ride: p.ride, restaurant: p.restaurant })),
      plotted: raw.length,
      total: totalCount,
    }
  }, [rides, restaurants])

  if (pins.length === 0) {
    return (
      <p className="card p-6 text-center text-sm">
        The BFF returned no map coordinates yet. Switch to Board View to browse rides.
      </p>
    )
  }

  const ordered = [...pins].sort((a, b) => Number(a.key === active) - Number(b.key === active))

  return (
    <div className="card overflow-hidden">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="group" aria-label="Interactive park map">
        <defs>
          <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#14202E" opacity="0.08" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="#F6F0E2" />
        <rect width={W} height={H} fill="url(#dots)" />
        <path d="M-10 420 C 120 330, 180 470, 330 440 S 560 380, 640 470 S 800 500, 860 450 V 560 H -10Z" fill="#CFE5D0" />
        <path d="M520 -10 C 600 40, 700 20, 760 90 S 860 120, 860 -10Z" fill="#CFE5D0" />
        <ellipse cx={W * 0.5} cy={H * 0.5} rx="120" ry="64" fill="#BFDDEB" opacity="0.8" />
        <text x={W * 0.5} y={H * 0.5 + 4} textAnchor="middle" fontSize="13" fontWeight="700" fill="#4C7C93">Lagoon</text>
        <ellipse cx={W / 2} cy={H / 2} rx={W * 0.4} ry={H * 0.38} fill="none" stroke="#fff" strokeWidth="14" opacity="0.85" />
        <ellipse cx={W / 2} cy={H / 2} rx={W * 0.4} ry={H * 0.38} fill="none" stroke="#D9CDB3" strokeWidth="2" strokeDasharray="6 8" />

        {ordered.map((p) => {
          const isActive = active === p.key
          if (p.ride) {
            const r = p.ride
            const held = r.status === 'weather_hold'
            const locked = heightFilterOn && r.min_height_cm > activeGuest.height_cm
            const color = held ? '#3B6FA0' : waitColor(r.wait_minutes)
            const label = `${r.name}, ${held ? 'weather hold' : `${r.wait_minutes ?? 'unknown'} minute wait`}${locked ? `, too tall for ${activeGuest.name}, requires ${r.min_height_cm} centimetres` : ''}`
            return (
              <g
                key={p.key}
                transform={`translate(${p.px} ${p.py})`}
                role="button"
                tabIndex={0}
                aria-label={label}
                opacity={locked ? 0.4 : 1}
                className="cursor-pointer"
                onClick={() => onSelectRide(r)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectRide(r)
                  }
                }}
                onMouseEnter={() => setActive(p.key)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(p.key)}
                onBlur={() => setActive(null)}
              >
                {held && <circle r="20" fill="none" stroke={color} strokeWidth="3" className="pin-pulse" />}
                <circle r={isActive ? 24 : 21} fill={color} stroke="#fff" strokeWidth="3" />
                {held ? (
                  <g fill="#fff">
                    <rect x="-6" y="-7" width="4" height="14" rx="1" />
                    <rect x="2" y="-7" width="4" height="14" rx="1" />
                  </g>
                ) : (
                  <text textAnchor="middle" y="5" fontSize="14" fontWeight="800" fill="#fff">
                    {r.wait_minutes ?? '–'}
                  </text>
                )}
                {locked && (
                  <g transform="translate(13 -26)">
                    <circle r="10" fill="#14202E" />
                    <rect x="-4.5" y="-1" width="9" height="7" rx="1.5" fill="#fff" />
                    <path d="M-2.8 -1V-3a2.8 2.8 0 0 1 5.6 0V-1" fill="none" stroke="#fff" strokeWidth="1.6" />
                  </g>
                )}
                <text y="40" textAnchor="middle" fontSize="13" fontWeight="700" fill="#14202E" className="pin-halo">
                  {r.name}
                </text>
                {isActive && (
                  <g transform="translate(0 -46)" pointerEvents="none">
                    <rect x="-96" y="-30" width="192" height="40" rx="8" fill="#14202E" />
                    <text textAnchor="middle" y="-14" fontSize="12" fontWeight="700" fill="#fff">
                      {held ? 'Weather hold' : `${r.wait_minutes ?? '–'} min wait`} · {r.environment}
                    </text>
                    <text textAnchor="middle" y="2" fontSize="11" fill="#FFD27A">
                      {locked ? `Too tall for ${activeGuest.name} — requires ${r.min_height_cm} cm` : `Min ${r.min_height_cm} cm · tap to book`}
                    </text>
                  </g>
                )}
              </g>
            )
          }
          const f = p.restaurant as Restaurant
          return (
            <g
              key={p.key}
              transform={`translate(${p.px} ${p.py})`}
              role="button"
              tabIndex={0}
              aria-label={`${f.name}, food pickup`}
              className="cursor-pointer"
              onClick={() => onSelectRestaurant(f)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectRestaurant(f)
                }
              }}
              onMouseEnter={() => setActive(p.key)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(p.key)}
              onBlur={() => setActive(null)}
            >
              <rect x="-17" y="-17" width="34" height="34" rx="10" fill="#14202E" stroke="#fff" strokeWidth="3" />
              <path d="M-6 -8v6M0 -8v6M6 -8v6M-6 -2q6 6 12 0M0 -2v10" stroke="#FFB703" strokeWidth="2" fill="none" strokeLinecap="round" />
              <text y="36" textAnchor="middle" fontSize="12" fontWeight="700" fill="#14202E" className="pin-halo">
                {f.name}
              </text>
              {isActive && (
                <g transform="translate(0 -40)" pointerEvents="none">
                  <rect x="-70" y="-24" width="140" height="30" rx="8" fill="#14202E" />
                  <text textAnchor="middle" y="-5" fontSize="12" fontWeight="700" fill="#fff">
                    Order food pickup
                  </text>
                </g>
              )}
            </g>
          )
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-mist px-4 py-2.5 text-xs font-semibold">
        {MAP_LEGEND.map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full" style={{ background: l.color }} />
            {l.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-ink" /> Food
        </span>
        <span className="text-ink/60">Dimmed with a lock: too tall for {activeGuest.name}</span>
        {plotted < total && <span className="text-ink/60">{total - plotted} without coordinates (see Board View)</span>}
      </div>
    </div>
  )
}
