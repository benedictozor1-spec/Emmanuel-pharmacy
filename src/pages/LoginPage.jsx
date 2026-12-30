import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { Card, CardContent } from '../components/ui/card'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Alert, AlertDescription } from '../components/ui/alert'
import { AlertCircle, User, Lock, Eye, EyeOff, Loader2 } from 'lucide-react'

export default function LoginPage() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleLogin = async (e) => {
    e.preventDefault()
    setError('')

    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password.')
      return
    }

    setLoading(true)

    try {
      const profile = await login(username, password)

      // Route to the correct area based on role
      navigate(`/${profile.role}`, { replace: true })

    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="min-h-dvh flex items-center justify-center relative overflow-hidden px-4 py-8"
      style={{
        background:
          'radial-gradient(1200px 640px at 14% 8%, rgba(92, 134, 240, 0.28) 0%, rgba(31, 69, 184, 0) 60%), linear-gradient(155deg, #152861 0%, #1C3685 52%, #1F45B8 100%)',
      }}
    >
      <Card className="w-full max-w-[408px] surface-elevated border border-white/15 bg-white dark:bg-[#111621] rounded-2xl relative z-10">
        <CardContent className="p-7 sm:p-9">
          {/* Brand Crest */}
          <div className="flex items-center justify-center mb-6">
            <div className="w-[84px] h-[84px] rounded-[20px] bg-white flex items-center justify-center shadow-[0_2px_10px_rgba(15,23,42,0.10)] border border-slate-900/10 p-1.5 overflow-hidden">
              <img
                src="/logo.png"
                alt="Emmanuel Pharmacy Logo"
                onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextSibling.style.display = 'flex'; }}
                className="w-full h-full object-contain rounded-[14px]"
              />
              <div className="hidden items-center justify-center w-full h-full rounded-[14px] bg-[#1F45B8] text-white text-2xl font-bold">
                EP
              </div>
            </div>
          </div>

          {/* Title */}
          <h1 className="text-[22px] font-semibold text-center text-foreground tracking-[-0.02em] leading-tight">
            Emmanuel Pharmacy
          </h1>
          <p className="text-[13px] text-center text-muted-foreground mt-1.5 mb-7">
            Sign in with your staff account to continue
          </p>

          {/* Error */}
          {error && (
            <Alert variant="destructive" className="mb-5 rounded-xl" id="login-error-message">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-[13px]">{error}</AlertDescription>
            </Alert>
          )}

          {/* Form */}
          <form onSubmit={handleLogin} autoComplete="off" className="space-y-4">
            {/* Username */}
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-foreground" htmlFor="login-username">
                Username
              </label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  id="login-username"
                  type="text"
                  placeholder="Enter your username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  className="h-12 pl-10 text-sm rounded-xl bg-muted/40 dark:bg-[#0B0F18] focus:bg-card"
                />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-foreground" htmlFor="login-password">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="off"
                  className="h-12 pl-10 pr-12 text-sm rounded-xl bg-muted/40 dark:bg-[#0B0F18] focus:bg-card"
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  id="toggle-password-visibility"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* Submit */}
            <Button
              type="submit"
              size="xl"
              className="w-full h-12 text-sm mt-2 rounded-xl"
              disabled={loading}
              id="login-submit-button"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Signing in…
                </>
              ) : (
                'Sign In'
              )}
            </Button>
          </form>

          {/* Footer */}
          <p className="text-center mt-6 pt-5 border-t border-border/70 text-[12px] text-muted-foreground">
            One person, one login — never share credentials
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
