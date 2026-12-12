// Synthesised notification chime: no audio files, silently skipped if the browser blocks audio.
let ctx: AudioContext | null = null

function getCtx(): AudioContext | null {
  try {
    if (!ctx) {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return null
      ctx = new AC()
    }
    return ctx
  } catch {
    return null
  }
}

/** Browsers only allow audio after a user gesture, so unlock the context on the first interaction. */
export function armAudio(): void {
  const unlock = () => {
    const c = getCtx()
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined)
  }
  window.addEventListener('pointerdown', unlock, { once: true })
  window.addEventListener('keydown', unlock, { once: true })
}

export function playReadyChime(): void {
  const c = getCtx()
  if (!c) return
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined)
    const t0 = c.currentTime + 0.02
    const notes: [number, number][] = [
      [659.25, 0],
      [880, 0.16],
      [1318.5, 0.32],
    ]
    for (const [freq, delay] of notes) {
      const osc = c.createOscillator()
      const gain = c.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t0 + delay)
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + delay + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.6)
      osc.connect(gain)
      gain.connect(c.destination)
      osc.start(t0 + delay)
      osc.stop(t0 + delay + 0.65)
    }
  } catch {
    /* audio blocked or unsupported: the visual alert still fires */
  }
}
