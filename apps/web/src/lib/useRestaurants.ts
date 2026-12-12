import { useEffect, useState } from 'react'
import { listRestaurants } from './api'
import { errMsg } from './format'
import type { Restaurant } from './types'

export function useRestaurants() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    listRestaurants()
      .then((r) => !cancelled && setRestaurants(r))
      .catch((e) => !cancelled && setError(errMsg(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])
  return { restaurants, loading, error }
}
