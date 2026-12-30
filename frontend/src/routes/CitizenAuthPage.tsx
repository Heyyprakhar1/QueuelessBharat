import { useEffect, useState } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import heroDark from '../assets/hero-civic-dark.webp'
import { GoogleSignInButton } from '../components/GoogleSignInButton'
import { WayfinderMark } from '../components/citizen/CitizenIcons'
import { useAppState } from '../context/AppStateContext'
import { CITIZEN_COPY, useLanguage } from '../i18n'

/**
 * Refined Wayfinder split-screen authentication route (/auth).
 * Preserves existing in-memory auth, CSRF, refresh-rotation, and role guards.
 */
export const CitizenAuthPage: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].auth
  const {
    currentUser,
    googleClientId,
    handleGoogleSignIn,
    authEmail,
    setAuthEmail,
    authPassword,
    setAuthPassword,
    authFullName,
    setAuthFullName,
    handleStaffLoginSubmit,
    handleRegisterSubmit,
    handleLogout,
    authLoading,
    authError,
    clearAuthError,
  } = useAppState()

  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [showPassword, setShowPassword] = useState(false)
  const [googleError, setGoogleError] = useState<string | null>(null)
  const isHi = language === 'hi'

  useEffect(() => {
    document.title = `${copy.title} — QueuelessBharat`
  }, [copy.title])

  if (currentUser) {
    return (
      <div className="max-w-md mx-auto py-12 px-6 rounded-2xl bg-[var(--qb-surface)] border border-[var(--qb-border)] text-center space-y-4">
        <WayfinderMark size={36} />
        <h1 className="font-display text-2xl font-medium text-[var(--qb-text)]">
          {copy.alreadySignedIn.replace('{name}', currentUser.full_name || currentUser.email)}
        </h1>
        <p className="text-sm text-[var(--qb-text-muted)]">{currentUser.email}</p>
        <div className="flex flex-col gap-2 pt-2">
          <Link
            to="/tokens"
            className="min-h-[44px] inline-flex items-center justify-center rounded-[10px] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-sm font-semibold"
          >
            {copy.goTokens}
          </Link>
          {(currentUser.role === 'OPERATOR' || currentUser.role === 'ADMIN') && (
            <Link
              to="/partner"
              className="min-h-[44px] inline-flex items-center justify-center rounded-[10px] border border-[var(--qb-border-strong)] text-sm font-medium text-[var(--qb-text)]"
            >
              {copy.goPartner}
            </Link>
          )}
          {currentUser.role === 'ADMIN' && (
            <Link
              to="/control"
              className="min-h-[44px] inline-flex items-center justify-center rounded-[10px] border border-[var(--qb-border-strong)] text-sm font-medium text-[var(--qb-text)]"
            >
              {copy.goControl}
            </Link>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="min-h-[44px] rounded-[10px] border border-[var(--qb-border)] text-sm font-medium text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
          >
            {CITIZEN_COPY[language].nav.signOut}
          </button>
        </div>
      </div>
    )
  }

  const displayedError = authError || googleError

  return (
    <div className="max-w-5xl mx-auto py-2 sm:py-5 lg:py-8">
      <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] rounded-2xl overflow-hidden border border-[var(--qb-border)] bg-[var(--qb-surface)] qb-float-shadow">
        {/* Left architectural panel (desktop) */}
        <div className="hidden lg:flex relative flex-col justify-between p-9 bg-[#11161B] text-[#F4F3EE] min-h-[540px]">
          <img
            src={heroDark}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-[#0A0E11]/68 via-[#0A0E11]/78 to-[#0A0E11]/90"
          />
          <div className="relative z-10 flex items-center gap-2.5 font-display font-semibold text-base">
            <WayfinderMark size={26} />
            <span>QueuelessBharat</span>
          </div>
          <div className="relative z-10 space-y-5">
            <h2 className="font-display text-[28px] font-medium leading-tight text-[#F4F3EE]">
              {copy.artHeading}
            </h2>
            <ul className="space-y-3 text-sm text-[#F4F3EE]/88">
              {copy.artPoints.map((pt) => (
                <li key={pt} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="text-[#47C5AD] font-bold">
                    —
                  </span>
                  <span>{pt}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="relative z-10 text-xs text-[#F4F3EE]/70">
            {CITIZEN_COPY[language].nav.tagline}
          </p>
        </div>

        {/* Right sign-in / registration form */}
        <div className="p-6 sm:p-10 flex flex-col justify-center gap-5">
          <div>
            <h1 className="font-display text-2xl sm:text-[26px] font-medium text-[var(--qb-text)]">
              {copy.title}
            </h1>
            <p className="text-sm sm:text-[15px] text-[var(--qb-text-secondary)] mt-1.5 leading-relaxed">
              {copy.subtitle}
            </p>
          </div>

          {googleClientId ? (
            <GoogleSignInButton
              clientId={googleClientId}
              onSuccess={(tok) => {
                setGoogleError(null)
                void handleGoogleSignIn(tok)
              }}
              onError={(msg) => setGoogleError(msg)}
              disabled={authLoading}
            />
          ) : (
            <div className="p-3.5 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs sm:text-[13px] leading-relaxed">
              {copy.googleUnavailable}
            </div>
          )}

          <div className="flex items-center gap-3 text-xs text-[var(--qb-text-muted)]">
            <span className="flex-1 h-px bg-[var(--qb-border)]" aria-hidden="true" />
            <span>{copy.orUseEmail}</span>
            <span className="flex-1 h-px bg-[var(--qb-border)]" aria-hidden="true" />
          </div>

          <div role="tablist" className="flex gap-4 border-b border-[var(--qb-border)]">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login')
                clearAuthError()
                setGoogleError(null)
              }}
              className={`pb-2.5 text-sm font-medium border-b-2 -mb-px cursor-pointer rounded-t transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
                mode === 'login'
                  ? 'border-[var(--qb-accent)] text-[var(--qb-text)] font-semibold'
                  : 'border-transparent text-[var(--qb-text-muted)] hover:text-[var(--qb-text)]'
              }`}
            >
              {copy.emailTab}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register')
                clearAuthError()
                setGoogleError(null)
              }}
              className={`pb-2.5 text-sm font-medium border-b-2 -mb-px cursor-pointer rounded-t transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
                mode === 'register'
                  ? 'border-[var(--qb-accent)] text-[var(--qb-text)] font-semibold'
                  : 'border-transparent text-[var(--qb-text-muted)] hover:text-[var(--qb-text)]'
              }`}
            >
              {copy.registerTab}
            </button>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs sm:text-sm"
            >
              {displayedError}
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={(e) => void handleStaffLoginSubmit(e)} className="space-y-3.5">
              <div>
                <label
                  htmlFor="auth-page-email"
                  className="block text-sm font-medium text-[var(--qb-text)] mb-1"
                >
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-page-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-sm text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-page-password"
                  className="block text-sm font-medium text-[var(--qb-text)] mb-1"
                >
                  {copy.passwordLabel}
                </label>
                <div className="relative">
                  <input
                    id="auth-page-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-16 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-sm text-[var(--qb-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? isHi ? 'पासवर्ड छिपाएँ' : 'Hide password'
                        : isHi ? 'पासवर्ड दिखाएँ' : 'Show password'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] px-2 rounded-md text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {showPassword ? (isHi ? 'छिपाएँ' : 'Hide') : (isHi ? 'दिखाएँ' : 'Show')}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading}
                aria-busy={authLoading}
                className="w-full min-h-[46px] rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] active:scale-[0.99] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer transition-[background-color,transform] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]"
              >
                {authLoading ? copy.signingIn : copy.signInBtn}
              </button>
              <p className="text-xs text-[var(--qb-text-muted)]">{copy.staffHint}</p>
            </form>
          ) : (
            <form onSubmit={(e) => void handleRegisterSubmit(e)} className="space-y-3.5">
              <div>
                <label
                  htmlFor="auth-page-name"
                  className="block text-sm font-medium text-[var(--qb-text)] mb-1"
                >
                  {copy.fullNameLabel}
                </label>
                <input
                  id="auth-page-name"
                  type="text"
                  required
                  autoComplete="name"
                  value={authFullName}
                  onChange={(e) => setAuthFullName(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-sm text-[var(--qb-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-page-reg-email"
                  className="block text-sm font-medium text-[var(--qb-text)] mb-1"
                >
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-page-reg-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-sm text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-page-reg-password"
                  className="block text-sm font-medium text-[var(--qb-text)] mb-1"
                >
                  {copy.passwordLabel}
                </label>
                <div className="relative">
                  <input
                    id="auth-page-reg-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-16 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-sm text-[var(--qb-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? isHi ? 'पासवर्ड छिपाएँ' : 'Hide password'
                        : isHi ? 'पासवर्ड दिखाएँ' : 'Show password'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] px-2 rounded-md text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {showPassword ? (isHi ? 'छिपाएँ' : 'Hide') : (isHi ? 'दिखाएँ' : 'Show')}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading}
                aria-busy={authLoading}
                className="w-full min-h-[46px] rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] active:scale-[0.99] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer transition-[background-color,transform] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]"
              >
                {authLoading ? copy.creating : copy.registerBtn}
              </button>
            </form>
          )}

          <p className="text-[11px] sm:text-xs text-[var(--qb-text-muted)] text-center leading-relaxed">
            {copy.disclaimer}
          </p>
        </div>
      </div>
    </div>
  )
}
