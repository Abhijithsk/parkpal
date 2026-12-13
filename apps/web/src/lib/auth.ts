export type UserRole = 'guest' | 'ops'

export interface AuthUser {
  email: string
  name: string
  role: UserRole
  family_id: string
}

const TOKEN_KEY = 'parkpal.jwt'
const USER_KEY = 'parkpal.user'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as AuthUser) : null
  } catch {
    return null
  }
}

export function saveSession(token: string, user: AuthUser) {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    localStorage.removeItem('parkpal.familyId')
    localStorage.removeItem('parkpal.activeGuest')
  } catch {
    // ignore storage errors
  }
}

export async function loginWithPassword(email: string, password: string): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || 'Invalid credentials')
  saveSession(data.access_token, data.user)
  return data.user as AuthUser
}

export async function quickLogin(role: UserRole): Promise<AuthUser> {
  const res = await fetch('/api/auth/quick-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || 'Quick login failed')
  saveSession(data.access_token, data.user)
  return data.user as AuthUser
}
