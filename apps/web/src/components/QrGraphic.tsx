import { useMemo } from 'react'
import { qrMatrix } from '../lib/qr'

export default function QrGraphic({ seed, size = 84 }: { seed: string; size?: number }) {
  const m = useMemo(() => qrMatrix(seed), [seed])
  const n = m.length
  return (
    <svg viewBox={`-1 -1 ${n + 2} ${n + 2}`} width={size} height={size} role="img" aria-label={`Pass code graphic for ${seed}`} shapeRendering="crispEdges">
      <rect x="-1" y="-1" width={n + 2} height={n + 2} fill="#fff" />
      {m.flatMap((row, r) => row.map((on, c) => (on ? <rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#14202E" /> : null)))}
    </svg>
  )
}
