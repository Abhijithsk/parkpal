import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
}

export default function Drawer({ open, onClose, title, subtitle, children, footer }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    closeRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button aria-label="Close panel" tabIndex={-1} className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex h-full w-full max-w-md animate-slide-in flex-col bg-white shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-mist px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-extrabold leading-tight">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-ink/70">{subtitle}</p>}
          </div>
          <button ref={closeRef} onClick={onClose} className="btn-ghost !px-3 !py-1.5" aria-label="Close">
            Close
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="border-t border-mist bg-sky/60 px-5 py-4">{footer}</footer>}
      </section>
    </div>
  )
}
