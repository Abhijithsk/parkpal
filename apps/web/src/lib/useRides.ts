import { useCallback, useEffect, useRef, useState } from 'react'
import { listRides } from './api'
import { useApp } from './AppState'
import { errMsg } from './format'
import type { Ride } from './types'

export function useRides() {
  const { refreshTick } = useApp()
  const [rides, setRides] = useState<Ride[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const data = await listRides()
      if (mine !== latest.current) return // a newer request already won the race
      setRides(data)
      setError(null)
    } catch (e) {
      if (mine === latest.current) setError(errMsg(e))
    } finally {
      if (mine === latest.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload, refreshTick])

  useEffect(() => {
    const t = window.setInterval(() => void reload(), 15000)
    return () => window.clearInterval(t)
  }, [reload])

  return { rides, loading, error, reload }
}
