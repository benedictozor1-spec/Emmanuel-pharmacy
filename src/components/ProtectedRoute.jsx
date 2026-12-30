import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

/**
 * ProtectedRoute — guards a route by verified Supabase auth session and authoritative profile role.
 */
export default function ProtectedRoute({ allowedRoles, children }) {
  const { isAuthenticated, loading, role } = useAuth()

  useEffect(() => {
    const handlePageShow = () => {
      const hasSbToken = Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'))
      if (!hasSbToken) {
        window.location.replace('/')
      }
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  if (loading) {
    return (
      <div className="login-container" style={{ background: 'var(--color-neutral-50)' }}>
        <div style={{ textAlign: 'center' }}>
          <div
            className="login-spinner"
            style={{
              width: 32,
              height: 32,
              borderColor: 'rgba(30, 64, 175, 0.2)',
              borderTopColor: 'var(--color-primary-700)',
              margin: '0 auto 1rem',
            }}
          />
          <p style={{ color: 'var(--color-neutral-500)', fontSize: '0.875rem' }}>Loading...</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />
  }

  const normalizedRole = (role || '').toLowerCase().trim()
  const normalizedAllowed = (allowedRoles || []).map((r) => r.toLowerCase().trim())

  if (normalizedAllowed.length > 0 && !normalizedAllowed.includes(normalizedRole)) {
    return <Navigate to={`/${normalizedRole || 'attendant'}`} replace />
  }

  return children
}
