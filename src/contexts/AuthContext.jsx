import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext(null)

function hasSupabaseSessionToken() {
  if (typeof window === 'undefined') return false
  try {
    return Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'))
  } catch {
    return false
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const clearLocalSession = useCallback(() => {
    setUser(null)
    setProfile(null)
    try {
      localStorage.removeItem('ep_staff_profile')
      localStorage.removeItem('ep_attendant_cart')
    } catch {
      /* ignore storage errors */
    }
  }, [])

  // Always derive authoritative role & active flag from the profiles table (never auto-escalate from email/metadata)
  const fetchProfile = useCallback(async (authUser) => {
    if (!supabase || !authUser) {
      clearLocalSession()
      return null
    }

    const emailPrefix = (authUser.email || '').split('@')[0].toLowerCase().trim()

    try {
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('id, username, full_name, role, active')
        .eq('id', authUser.id)
        .single()

      if (!profileError && data && data.role) {
        if (data.active === false) {
          await supabase.auth.signOut().catch(() => {})
          clearLocalSession()
          throw new Error('This staff account has been deactivated. Contact Admin.')
        }

        const userProfile = {
          id: data.id,
          username: data.username || emailPrefix,
          full_name: data.full_name || data.username || emailPrefix,
          role: String(data.role).toLowerCase().trim(),
          active: true,
        }

        setProfile(userProfile)
        try {
          localStorage.setItem('ep_staff_profile', JSON.stringify(userProfile))
        } catch {
          /* ignore */
        }
        return userProfile
      }

      // If migration 020 hasn't added `active` column yet, retry without `active`
      if (profileError && String(profileError.message || '').includes('active')) {
        const { data: legacyData, error: legacyErr } = await supabase
          .from('profiles')
          .select('id, username, full_name, role')
          .eq('id', authUser.id)
          .single()

        if (!legacyErr && legacyData && legacyData.role) {
          const userProfile = {
            id: legacyData.id,
            username: legacyData.username || emailPrefix,
            full_name: legacyData.full_name || legacyData.username || emailPrefix,
            role: String(legacyData.role).toLowerCase().trim(),
            active: true,
          }
          setProfile(userProfile)
          try {
            localStorage.setItem('ep_staff_profile', JSON.stringify(userProfile))
          } catch {
            /* ignore */
          }
          return userProfile
        }
      }
    } catch (err) {
      if (err?.message?.includes('deactivated')) throw err
      console.warn('Profile fetch error:', err)
    }

    // If offline with a valid Supabase session, fall back to cached profile ONLY if ID matches authUser.id
    if (!navigator.onLine) {
      try {
        const cached = JSON.parse(localStorage.getItem('ep_staff_profile') || 'null')
        if (cached && cached.id === authUser.id && cached.role) {
          setProfile(cached)
          return cached
        }
      } catch {
        /* ignore */
      }
    }

    // No profile row exists (e.g. deleted staff account) — deny access cleanly
    await supabase.auth.signOut().catch(() => {})
    clearLocalSession()
    return null
  }, [clearLocalSession])

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    if (!hasSupabaseSessionToken()) {
      clearLocalSession()
      setLoading(false)
    }

    let cancelled = false

    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (cancelled) return

        if (session?.user) {
          setUser(session.user)
          await fetchProfile(session.user)
        } else {
          clearLocalSession()
        }
      } catch (err) {
        console.error('Auth init error:', err)
        if (!cancelled) clearLocalSession()
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    initAuth()

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (cancelled) return
        if (event === 'SIGNED_IN' && session?.user) {
          setUser(session.user)
          try {
            await fetchProfile(session.user)
          } catch (e) {
            setError(e?.message || 'Sign-in blocked.')
          }
        } else if (event === 'SIGNED_OUT') {
          clearLocalSession()
        } else if (event === 'TOKEN_REFRESHED' && session?.user) {
          setUser(session.user)
        }
      }
    )

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [fetchProfile, clearLocalSession])

  const login = async (usernameInput, password) => {
    if (!supabase) {
      throw new Error('Supabase is not configured. Check your .env file.')
    }

    setError(null)
    const raw = String(usernameInput || '').trim()
    const cleanUser = raw.split('@')[0].toLowerCase()
    if (!cleanUser || !password) {
      throw new Error('Please enter both username and password.')
    }

    const candidateEmails = []
    if (raw.includes('@')) candidateEmails.push(raw)
    candidateEmails.push(`${cleanUser}@emmanuelpharmacy.app`)
    candidateEmails.push(`${cleanUser}@emmanuelpharmacy.com`)
    const uniqueEmails = [...new Set(candidateEmails)]

    let authData = null
    for (const email of uniqueEmails) {
      try {
        const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password })
        if (!authError && data?.user) {
          authData = data
          break
        }
      } catch {
        /* try next candidate email */
      }
    }

    if (!authData?.user) {
      throw new Error('Invalid username or password. Please check your credentials.')
    }

    setUser(authData.user)
    const userProfile = await fetchProfile(authData.user)
    if (!userProfile) {
      throw new Error('Account exists but no active staff profile was found. Contact Admin.')
    }

    // Best-effort LOGIN audit log (non-blocking if migration 020 isn't applied yet)
    try {
      await supabase.from('activity_log').insert({
        user_id: userProfile.id,
        user_name: userProfile.full_name,
        action: 'LOGIN',
        table_affected: 'profiles',
        record_id: userProfile.id,
        after_value: { username: userProfile.username, role: userProfile.role },
      })
    } catch {
      /* ignore if activity_log table not yet created */
    }

    return userProfile
  }

  const logout = async () => {
    try {
      if (supabase) {
        await supabase.auth.signOut()
      }
    } catch (err) {
      console.warn('Sign out network notice:', err)
    } finally {
      clearLocalSession()
    }
  }

  const activeRole = (profile?.role || '').toLowerCase().trim()

  const value = {
    user,
    profile,
    loading,
    error,
    login,
    logout,
    isAuthenticated: Boolean(user && profile && profile.active !== false),
    role: activeRole,
    username: profile?.username || null,
    fullName: profile?.full_name || null,
  }

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
