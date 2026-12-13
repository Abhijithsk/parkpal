import PaymentModal from './PaymentModal'
import { useEffect, useState } from 'react'
import Drawer from './Drawer'
import Ticket from './Ticket'
import { createReservation, getRide } from '../lib/api'
import { useApp } from '../lib/AppState'
import { errMsg, fmtTime , fmtINR } from '../lib/format'
import type { Pass, Ride, RideDetail, Slot } from '../lib/types'

interface Props {
  ride: Ride | null
  heightFilterOn: boolean
  onClose: () => void
  onBooked: (pass: Pass) => void
}

export default function PassDrawer({ ride, heightFilterOn, onClose, onBooked }: Props) {
  const { familyId, setFamilyId, refresh , activeGuest } = useApp()
  const [detail, setDetail] = useState<RideDetail | null>(null)
  const [payOpen, setPayOpen] = useState(false)
  const minH = detail?.min_height_cm ?? ride?.min_height_cm ?? 0
  const basePassFee = minH >= 120 ? 350 : minH >= 105 ? 250 : 150
  const passFee = activeGuest.is_child ? Math.max(100, basePassFee - 50) : basePassFee
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [slotId, setSlotId] = useState<string | null>(null)
  const [riders, setRiders] = useState(1)
  const [claiming, setClaiming] = useState(false)
  const [pass, setPass] = useState<Pass | null>(null)
  const [familyDraft, setFamilyDraft] = useState('')

  const slug = ride?.id ?? null

  useEffect(() => {
    setDetail(null)
    setError(null)
    setSlotId(null)
    setPass(null)
    setRiders(1)
    if (!slug) return
    let cancelled = false
    setLoading(true)
    getRide(slug)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setError(errMsg(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [slug])

  const tooTall = heightFilterOn && (detail?.min_height_cm ?? ride?.min_height_cm ?? 0) > activeGuest.height_cm
  const held = (detail?.status ?? ride?.status) === 'weather_hold'
  const selected: Slot | undefined = detail?.slots.find((s) => s.id === slotId)
  const maxRiders = Math.max(1, Math.min(6, selected?.remaining ?? 6))
  const needsFamily = !familyId

  async function claim() {
    if (!detail || !selected || claiming) return
    setClaiming(true)
    setError(null)
    try {
      const p = await createReservation({ familyId, ride: detail, slot: selected, riderCount: Math.min(riders, maxRiders) })
      setPass(p)
      onBooked(p)
      refresh()
      // Re-read slots so the remaining count reflects the booking we just made.
      getRide(detail.id).then(setDetail).catch(() => undefined)
    } catch (e) {
      setError(errMsg(e))
      // Capacity may have changed under us (someone else claimed the last spot): refresh the list.
      getRide(detail.id).then(setDetail).catch(() => undefined)
    } finally {
      setClaiming(false)
    }
  }

  return (
    <Drawer
      open={ride !== null}
      onClose={onClose}
      title={ride?.name ?? 'Ride'}
      subtitle={ride ? `${ride.zone} · min ${ride.min_height_cm} cm` : undefined}
      footer={
        pass ? (
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        ) : (
          <div className="space-y-3">
            {needsFamily && (
              <div className="rounded-lg border border-ticket bg-[#FFF1CC] p-3">
                <label htmlFor="family" className="text-sm font-semibold">
                  Maya's family ID (from the seed data)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="family"
                    value={familyDraft}
                    onChange={(e) => setFamilyDraft(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="min-w-0 flex-1 rounded-md border border-mist bg-white px-2 py-1.5 text-sm"
                  />
                  <button className="btn-primary !py-1.5" onClick={() => setFamilyId(familyDraft.trim())} disabled={!familyDraft.trim()}>
                    Save
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2" role="group" aria-label="Number of riders">
                <button className="btn-ghost !px-3 !py-1.5" onClick={() => setRiders((r) => Math.max(1, r - 1))} aria-label="Fewer riders" disabled={riders <= 1}>
                  −
                </button>
                <span className="w-16 text-center text-sm font-semibold">
                  {Math.min(riders, maxRiders)} {Math.min(riders, maxRiders) === 1 ? 'rider' : 'riders'}
                </span>
                <button className="btn-ghost !px-3 !py-1.5" onClick={() => setRiders((r) => Math.min(maxRiders, r + 1))} aria-label="More riders" disabled={riders >= maxRiders}>
                  +
                </button>
              </div>
              <button className="btn-ticket" onClick={() => setPayOpen(true)} disabled={!selected || claiming || tooTall || held || needsFamily}>
                {claiming ? 'Claiming…' : `Pay ${fmtINR(passFee)} & claim slot`}
              </button>
            </div>
          </div>
        )
      }
    >
      {pass ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-[#DDF3EE] px-3 py-2 text-sm font-semibold text-[#0a4a40]" role="status">
            You're in! Your return time is confirmed.
          </p>
          <Ticket pass={pass} />
          <p className="text-sm text-ink/70">Show this pass at the ride's return queue. It also appears under My passes.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {tooTall && (
            <p className="rounded-lg bg-[#FFE9E1] px-3 py-2 text-sm font-semibold text-[#7a2410]" role="alert">
              Too tall for ${activeGuest.name} — requires {detail?.min_height_cm ?? ride?.min_height_cm} cm. Switch the height filter to
              All Heights to book for another rider.
            </p>
          )}
          {held && (
            <p className="rounded-lg bg-[#FFE9E1] px-3 py-2 text-sm font-semibold text-[#7a2410]" role="alert">
              This ride is on weather hold. Return times reopen when it clears.
            </p>
          )}
          {error && (
            <p className="rounded-lg bg-[#FFE9E1] px-3 py-2 text-sm text-[#7a2410]" role="alert">
              {error}
            </p>
          )}
          {loading && <p className="text-sm text-ink/70">Loading return times…</p>}
          {detail && detail.slots.length === 0 && !loading && (
            <p className="text-sm text-ink/70">No return times are available for this ride right now.</p>
          )}
          <ul className="space-y-2" role="radiogroup" aria-label="Return time slots">
            {detail?.slots.map((s) => {
              const full = s.remaining <= 0
              const active = s.id === slotId
              const pct = s.capacity > 0 ? Math.min(100, Math.round((s.booked / s.capacity) * 100)) : 100
              return (
                <li key={s.id}>
                  <button
                    role="radio"
                    aria-checked={active}
                    disabled={full}
                    onClick={() => setSlotId(s.id)}
                    className={`w-full rounded-xl border-2 p-3 text-left transition ${
                      active ? 'border-ink bg-ticket/30' : 'border-mist bg-white hover:border-ink/40'
                    } ${full ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-baseline justify-between">
                      <span className="font-display text-lg font-extrabold">
                        {fmtTime(s.slot_start)}–{fmtTime(s.slot_end)}
                      </span>
                      <span className={`text-sm font-semibold ${full ? 'text-coral' : s.remaining <= 3 ? 'text-[#a56a00]' : 'text-lagoon'}`}>
                        {full ? 'Full' : `${s.remaining} left`}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sky" aria-hidden>
                      <div className="h-full rounded-full bg-ink" style={{ width: `${pct}%` }} />
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
              <PaymentModal
        open={payOpen}
        title={`Virtual Pass · ${detail?.name ?? ride?.name ?? 'Ride'}`}
        subtitle={`${activeGuest.name} (${activeGuest.is_child ? 'Child rate' : 'Adult rate'})`}
        amount={passFee}
        onClose={() => setPayOpen(false)}
        onSuccess={() => {
          setPayOpen(false)
          void claim()
        }}
      />
    </div>
      )}
    </Drawer>
  )
}
