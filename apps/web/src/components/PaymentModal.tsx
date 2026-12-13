import { useState } from 'react'
import { fmtINR } from '../lib/format'

type Method = 'upi' | 'card' | 'netbanking'

interface Props {
  open: boolean
  title: string
  subtitle?: string
  amount: number
  onClose: () => void
  onSuccess: (txnRef: string) => void
}

export default function PaymentModal({ open, title, subtitle, amount, onClose, onSuccess }: Props) {
  const [method, setMethod] = useState<Method>('upi')
  const [upiId, setUpiId] = useState('parkpal@okaxis')
  const [cardNum, setCardNum] = useState('4532 •••• •••• 8842')
  const [expiry, setExpiry] = useState('09/29')
  const [cvv, setCvv] = useState('•••')
  const [bank, setBank] = useState('HDFC Bank')
  const [processing, setProcessing] = useState(false)

  if (!open) return null

  const pay = (e: React.FormEvent) => {
    e.preventDefault()
    if (processing) return
    setProcessing(true)
    window.setTimeout(() => {
      const ref = `PAY-${Date.now().toString(36).toUpperCase()}`
      setProcessing(false)
      onSuccess(ref)
    }, 900)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
              256-bit TLS Secured Checkout
            </span>
            <h3 className="mt-1.5 font-display text-lg font-extrabold text-ink">{title}</h3>
            {subtitle && <p className="text-xs text-ink/60">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className="rounded-lg px-2 py-1 text-sm font-semibold text-ink/60 hover:bg-sky"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-sky px-4 py-3">
          <span className="text-sm font-semibold text-ink/70">Total payable</span>
          <span className="font-display text-xl font-extrabold tabular-nums text-ink">{fmtINR(amount)}</span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-sky p-1 text-xs font-bold">
          {([
            ['upi', 'UPI'],
            ['card', 'Card'],
            ['netbanking', 'NetBanking'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMethod(id)}
              className={`rounded-lg py-2 transition ${method === id ? 'bg-white text-ink shadow-sm' : 'text-ink/60'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={pay} className="mt-4 space-y-3">
          {method === 'upi' && (
            <div>
              <label className="block text-xs font-semibold text-ink/70">UPI ID (GPay / PhonePe / Paytm)</label>
              <input
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                required
                placeholder="name@upi"
                className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm"
              />
            </div>
          )}

          {method === 'card' && (
            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-semibold text-ink/70">Card number</label>
                <input
                  value={cardNum}
                  onChange={(e) => setCardNum(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-ink/70">Expiry</label>
                  <input
                    value={expiry}
                    onChange={(e) => setExpiry(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink/70">CVV</label>
                  <input
                    value={cvv}
                    onChange={(e) => setCvv(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
            </div>
          )}

          {method === 'netbanking' && (
            <div>
              <label className="block text-xs font-semibold text-ink/70">Select Bank</label>
              <select
                value={bank}
                onChange={(e) => setBank(e.target.value)}
                className="mt-1 w-full rounded-lg border border-mist px-3 py-2 text-sm"
              >
                <option>HDFC Bank</option>
                <option>ICICI Bank</option>
                <option>State Bank of India</option>
                <option>Axis Bank</option>
              </select>
            </div>
          )}

          <button
            type="submit"
            disabled={processing}
            className="btn-ticket mt-2 w-full"
          >
            {processing ? 'Verifying secure payment…' : `Pay ${fmtINR(amount)} securely`}
          </button>
          <p className="text-center text-[11px] text-ink/50">
            Encrypted demo gateway · Instant confirmation
          </p>
        </form>
      </div>
    </div>
  )
}
