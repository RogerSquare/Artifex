import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react'
import { API_URL } from '../config'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [token, setToken] = useState(() => localStorage.getItem('galleryToken'))
  // Lazy init: if there's no token, we're not loading anything — skip the spinner.
  const [loading, setLoading] = useState(() => !!localStorage.getItem('galleryToken'))
  // Held in memory only, never persisted — see login() below.
  const [challengeToken, setChallengeToken] = useState(null)

  // Verify token on mount
  useEffect(() => {
    if (!token) return

    fetch(`${API_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(res => {
        if (res.ok) return res.json()
        throw new Error('Invalid token')
      })
      .then(data => setUser(data))
      .catch(() => {
        localStorage.removeItem('galleryToken')
        setToken(null)
      })
      .finally(() => setLoading(false))
  }, [token])

  // Adopt a completed login. Guards on data.token: a requires_2fa response
  // carries no token, and writing it unguarded used to persist the literal
  // string "undefined" into localStorage.
  const acceptSession = useCallback((data) => {
    if (!data?.token) return null
    localStorage.setItem('galleryToken', data.token)
    setToken(data.token)
    setUser(data.user)
    return data.user
  }, [])

  const login = useCallback(async (username, password) => {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Login failed')

    // Second factor required — hold the challenge in memory only. It must not
    // outlive the page: a refresh should send the user back to the password
    // step rather than resume a half-finished login.
    if (data.requires_2fa) {
      setChallengeToken(data.challenge_token)
      return { requires2fa: true }
    }

    return { requires2fa: false, user: acceptSession(data) }
  }, [acceptSession])

  // Complete a 2FA login with an authenticator code or a recovery code.
  const verifyTwoFactor = useCallback(async (code) => {
    if (!challengeToken) throw new Error('Your sign-in attempt expired. Please start again.')

    const res = await fetch(`${API_URL}/auth/login/2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_token: challengeToken, code })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Verification failed')

    setChallengeToken(null)
    return acceptSession(data)
  }, [challengeToken, acceptSession])

  const cancelTwoFactor = useCallback(() => setChallengeToken(null), [])

  // Re-read the current user, e.g. after 2FA is enabled or disabled.
  const refreshUser = useCallback(async () => {
    if (!token) return null
    const res = await fetch(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return null
    const data = await res.json()
    setUser(data)
    return data
  }, [token])

  const register = useCallback(async (username, password, display_name) => {
    const res = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, display_name })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Registration failed')

    return acceptSession(data)
  }, [acceptSession])

  const logout = useCallback(() => {
    localStorage.removeItem('galleryToken')
    setToken(null)
    setUser(null)
    setChallengeToken(null)
  }, [])

  // Helper to get auth headers for API calls — memoized so consumers that use
  // it as an effect dependency (data fetchers, polling hooks) don't re-run on
  // every provider render
  const authHeaders = useMemo(() => token ? { Authorization: `Bearer ${token}` } : {}, [token])

  return (
    <AuthContext.Provider value={{
      user, token, authHeaders, loading, login, register, logout, refreshUser,
      awaitingTwoFactor: !!challengeToken, verifyTwoFactor, cancelTwoFactor
    }}>
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)
