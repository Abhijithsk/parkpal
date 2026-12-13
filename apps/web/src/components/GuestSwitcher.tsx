import { useState, type FormEvent } from 'react'
import { useApp } from '../lib/AppState'
import { ShieldIcon } from './Icons'

export default function GuestSwitcher() {
  const { guests, activeGuest, setActiveGuestId, addGuest } = useApp()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [height, setHeight] = useState('120')
  const [isChild, setIsChild] = useState(true)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const h = Number(height)
    if (!name.trim() || Number.isNaN(h) || h < 50 || h > 230) {
      setErr('Enter a name and height between 50 and 230 cm.')
      return
    }
    setSaving(true)
    setErr(null)
    try {
      await addGuest({ name: name.trim(), height_cm: h, is_child: isChild })
      setName('')
      setHeight('120')
      setIsChild(true)
      setAdding(false)
      setOpen(false)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add guest')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100"
      >
        <ShieldIcon />
        <span>
          {activeGuest.name} ? {activeGuest.height_cm} cm
        </span>
        <span className="text-xs opacity-70">?</span>
      </button>

      {open && (
        <div className="absolute left-0 top-11 z-50 w-72 rounded-xl border border-mist bg-white p-3 text-ink shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wide text-ink/60">Active Guest</span>
            <button
              type="button"
              onClick={() => {
                setAdding((v) => !v)
                setErr(null)
              }}
              className="text-xs font-semibold text-amber-600 hover:underline"
            >
              {adding ? 'Cancel' : '+ Add Member'}
            </button>
          </div>

          {!adding ? (
            <ul className="space-y-1">
              {guests.map((g) => {
                const selected = g.id === activeGuest.id
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveGuestId(g.id)
                        setOpen(false)
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm transition ${
                        selected ? 'bg-emerald-50 font-bold text-emerald-900' : 'hover:bg-sky/60'
                      }`}
                    >
                      <span>
                        {g.name}{' '}
                        <span className="text-xs font-normal text-ink/60">
                          ({g.is_child ? 'Child' : 'Adult'})
                        </span>
                      </span>
                      <span className="text-xs font-semibold">{g.height_cm} cm</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <form onSubmit={onSubmit} className="space-y-2.5 pt-1">
              <div>
                <label className="block text-xs font-semibold text-ink/70">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Aarav"
                  className="mt-1 w-full rounded-lg border border-mist px-2.5 py-1.5 text-sm"
                  required
                />
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-ink/70">Height (cm)</label>
                  <input
                    type="number"
                    min={50}
                    max={230}
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-mist px-2.5 py-1.5 text-sm"
                    required
                  />
                </div>
                <div className="flex flex-col">
                  <span className="block text-xs font-semibold text-ink/70">Type</span>
                  <div className="mt-1 inline-flex rounded-lg bg-sky p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setIsChild(true)}
                      className={`rounded-md px-2.5 py-1.5 transition ${isChild ? 'bg-white text-ink shadow-sm' : 'text-ink/60'}`}
                    >
                      Child
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsChild(false)}
                      className={`rounded-md px-2.5 py-1.5 transition ${!isChild ? 'bg-white text-ink shadow-sm' : 'text-ink/60'}`}
                    >
                      Adult
                    </button>
                  </div>
                </div>
              </div>
              {err && <p className="text-xs text-rose-600">{err}</p>}
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-ink py-2 text-sm font-semibold text-white hover:bg-ink/90 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save & Switch'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
