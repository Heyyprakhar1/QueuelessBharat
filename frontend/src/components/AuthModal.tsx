import React, { useEffect, useState } from 'react'
import { requestStaffAccount } from '../api/auth'
import { useLanguage } from '../i18n'
import { GoogleSignInButton } from './GoogleSignInButton'
import { Dialog } from './ui'

interface AuthModalProps {
  isOpen: boolean
  activeTab: 'citizen' | 'staff' | 'register'
  onClose: () => void
  onTabChange: (tab: 'citizen' | 'staff' | 'register') => void
  googleClientId: string | null
  onGoogleSignIn: (idToken: string) => Promise<void> | void
  authEmail: string
  setAuthEmail: (email: string) => void
  authPassword: string
  setAuthPassword: (pwd: string) => void
  onSubmitStaffLogin: (e: React.FormEvent) => void
  authFullName: string
  setAuthFullName: (name: string) => void
  onSubmitRegister: (e: React.FormEvent) => void
  authLoading: boolean
  authError: string | null
  onClearAuthError?: () => void
}

const modalInputCls =
  'w-full h-[40px] px-3 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-[13px] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] transition-colors focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)] disabled:opacity-60 disabled:cursor-not-allowed'

const modalLabelCls = 'block text-[12px] font-semibold text-[var(--qb-text-secondary)] mb-1.5'

const modalPrimaryBtnCls =
  'w-full min-h-[40px] px-4 rounded-[7px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-[13px] font-semibold cursor-pointer transition-colors disabled:opacity-55 disabled:cursor-not-allowed flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]'

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  activeTab,
  onClose,
  onTabChange,
  googleClientId,
  onGoogleSignIn,
  authEmail,
  setAuthEmail,
  authPassword,
  setAuthPassword,
  onSubmitStaffLogin,
  authFullName,
  setAuthFullName,
  onSubmitRegister,
  authLoading,
  authError,
  onClearAuthError,
}) => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const [isStaffRequestMode, setIsStaffRequestMode] = useState<boolean>(false)
  const [showPassword, setShowPassword] = useState<boolean>(false)
  const [departmentNote, setDepartmentNote] = useState<string>('')
  const [staffRequestSuccess, setStaffRequestSuccess] = useState<string | null>(null)
  const [staffRequestLoading, setStaffRequestLoading] = useState<boolean>(false)
  const [staffRequestError, setStaffRequestError] = useState<string | null>(null)
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) {
      setIsStaffRequestMode(false)
      setShowPassword(false)
      setStaffRequestSuccess(null)
      setStaffRequestError(null)
      setGoogleAuthError(null)
    }
  }, [isOpen])

  const clearAllAuthErrors = () => {
    setGoogleAuthError(null)
    if (onClearAuthError) onClearAuthError()
  }

  const displayedAuthError = authError || googleAuthError

  const handleGoogleSuccess = async (idToken: string) => {
    setGoogleAuthError(null)
    await onGoogleSignIn(idToken)
  }

  const handleStaffRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setStaffRequestLoading(true)
    setStaffRequestError(null)
    setStaffRequestSuccess(null)
    try {
      await requestStaffAccount({
        email: authEmail,
        password: authPassword,
        full_name: authFullName,
        department_note: departmentNote || undefined,
      })
      setStaffRequestSuccess(t('authModal.staffRequestSuccess'))
      setAuthPassword('')
    } catch (err) {
      setStaffRequestError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'स्टाफ़ खाता अनुरोध नहीं भेजा जा सका।'
            : 'Failed to submit staff request'
      )
    } finally {
      setStaffRequestLoading(false)
    }
  }

  const fillDemoCredentials = (demoRole: 'operator' | 'admin') => {
    if (!import.meta.env.DEV) return
    setAuthEmail(
      demoRole === 'operator' ? 'operator@queless.gov.in' : 'admin@queless.gov.in'
    )
    setAuthPassword('queuelessbharat')
    clearAllAuthErrors()
  }

  const isPendingError = Boolean(
    displayedAuthError &&
      (displayedAuthError.toLowerCase().includes('pending administrator approval') ||
        displayedAuthError.toLowerCase().includes('inactive'))
  )

  return (
    <Dialog isOpen={isOpen} onClose={onClose} titleId="auth-modal-title" maxWidthClass="max-w-md">
      <div className="p-6 space-y-5 bg-[var(--qb-surface)] text-[var(--qb-text)]">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="auth-modal-title"
            className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[var(--qb-text)]"
          >
            {activeTab === 'citizen'
              ? t('authModal.citizenAccessTab')
              : activeTab === 'staff'
                ? t('authModal.staffPortalTab')
                : t('authModal.passwordRegisterTab')}
          </h2>
          <button
            id="btn-close-modal"
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-[7px] border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            aria-label={t('common.close')}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label={t('authModal.authNotice')}
          className="flex items-center gap-4 border-b border-[var(--qb-border)]"
        >
          <button
            id="tab-citizen"
            role="tab"
            type="button"
            aria-selected={activeTab === 'citizen'}
            onClick={() => {
              clearAllAuthErrors()
              onTabChange('citizen')
            }}
            className={`text-xs sm:text-[13px] font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded-t ${
              activeTab === 'citizen'
                ? 'text-[var(--qb-accent)] border-[var(--qb-accent)] font-semibold'
                : 'text-[var(--qb-text-muted)] border-transparent hover:text-[var(--qb-text)]'
            }`}
          >
            {t('authModal.citizenAccessTab')}
          </button>
          <button
            id="tab-login"
            role="tab"
            type="button"
            aria-selected={activeTab === 'staff'}
            onClick={() => {
              clearAllAuthErrors()
              setIsStaffRequestMode(false)
              setStaffRequestSuccess(null)
              setStaffRequestError(null)
              onTabChange('staff')
            }}
            className={`text-xs sm:text-[13px] font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded-t ${
              activeTab === 'staff'
                ? 'text-[var(--qb-accent)] border-[var(--qb-accent)] font-semibold'
                : 'text-[var(--qb-text-muted)] border-transparent hover:text-[var(--qb-text)]'
            }`}
          >
            {t('authModal.staffPortalTab')}
          </button>
          <button
            id="tab-register"
            role="tab"
            type="button"
            aria-selected={activeTab === 'register'}
            onClick={() => {
              clearAllAuthErrors()
              onTabChange('register')
            }}
            className={`text-xs sm:text-[13px] font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded-t ${
              activeTab === 'register'
                ? 'text-[var(--qb-accent)] border-[var(--qb-accent)] font-semibold'
                : 'text-[var(--qb-text-muted)] border-transparent hover:text-[var(--qb-text)]'
            }`}
          >
            {t('authModal.passwordRegisterTab')}
          </button>
        </div>

        {/* Error notification */}
        {displayedAuthError && (
          <div
            id="auth-error-msg"
            role="alert"
            className={`p-3 rounded-lg border text-xs sm:text-[13px] flex items-start justify-between gap-2 ${
              isPendingError
                ? 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
                : 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
            }`}
          >
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">
                {isPendingError ? t('authModal.accountPendingTitle') : t('authModal.authNotice')}
              </div>
              <div className="leading-relaxed">
                {isPendingError ? t('authModal.accountPendingDesc') : displayedAuthError}
              </div>
            </div>
            <button
              type="button"
              onClick={clearAllAuthErrors}
              aria-label={t('common.close')}
              className="p-1 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        {/* TAB 1: CITIZEN SIGN-IN (Google + consistent Email fallback) */}
        {activeTab === 'citizen' && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[var(--qb-accent-soft)] border border-[var(--qb-border)] text-xs space-y-1">
              <div className="font-semibold text-[var(--qb-accent-soft-ink)]">
                {t('authModal.verifiedCitizenEntry')}
              </div>
              <p className="text-[var(--qb-text-secondary)] leading-relaxed">
                {t('authModal.verifiedCitizenEntryDesc')}
              </p>
            </div>

            <div className="pt-1">
              <GoogleSignInButton
                clientId={googleClientId}
                onSuccess={handleGoogleSuccess}
                onError={(msg) => setGoogleAuthError(msg)}
                isLoading={authLoading}
                disabled={authLoading}
              />
            </div>

            <div className="flex items-center gap-3 text-xs text-[var(--qb-text-muted)]">
              <span className="flex-1 h-px bg-[var(--qb-border)]" aria-hidden="true" />
              <span>{isHi ? 'या ईमेल से साइन इन करें' : 'Or sign in with email'}</span>
              <span className="flex-1 h-px bg-[var(--qb-border)]" aria-hidden="true" />
            </div>

            <form
              id="form-citizen-email-login"
              onSubmit={onSubmitStaffLogin}
              className="space-y-3"
            >
              <div>
                <label htmlFor="input-citizen-login-email" className={modalLabelCls}>
                  {t('authModal.emailAddressLabel')}
                </label>
                <input
                  id="input-citizen-login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={modalInputCls}
                />
              </div>

              <div>
                <label htmlFor="input-citizen-login-password" className={modalLabelCls}>
                  {t('authModal.passwordLabel')}
                </label>
                <div className="relative">
                  <input
                    id="input-citizen-login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    className={`${modalInputCls} pr-16`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? isHi
                          ? 'पासवर्ड छिपाएँ'
                          : 'Hide password'
                        : isHi
                          ? 'पासवर्ड दिखाएँ'
                          : 'Show password'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 rounded text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {showPassword ? (isHi ? 'छिपाएँ' : 'Hide') : isHi ? 'दिखाएँ' : 'Show'}
                  </button>
                </div>
              </div>

              <button
                id="btn-citizen-email-login"
                type="submit"
                disabled={authLoading}
                aria-busy={authLoading || undefined}
                className={modalPrimaryBtnCls}
              >
                {authLoading
                  ? t('authModal.signingIn')
                  : isHi
                    ? 'ईमेल से साइन इन करें'
                    : 'Sign in with email'}
              </button>
            </form>

            <div className="flex flex-col items-center gap-1 pt-1 text-center text-[11px] text-[var(--qb-text-muted)]">
              <button
                id="btn-switch-citizen-register"
                type="button"
                onClick={() => {
                  clearAllAuthErrors()
                  onTabChange('register')
                }}
                className="text-xs font-medium text-[var(--qb-accent)] hover:underline underline-offset-2 cursor-pointer rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {isHi ? 'नया नागरिक खाता बनाएँ' : 'New here? Create a citizen account'} &rarr;
              </button>
              <span>{t('authModal.openIdScopeNote')}</span>
            </div>
          </div>
        )}

        {/* TAB 2: STAFF PORTAL */}
        {activeTab === 'staff' && (
          <div className="space-y-4">
            {isStaffRequestMode ? (
              <form onSubmit={handleStaffRequestSubmit} className="space-y-4">
                <div className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-xs text-[var(--qb-warn-ink)] space-y-1">
                  <div className="font-semibold">{t('authModal.requestStaffHeading')}</div>
                  <p className="leading-relaxed">{t('authModal.requestStaffDesc')}</p>
                </div>

                {staffRequestSuccess && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-[var(--qb-ok-bg)] border border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)] text-xs space-y-0.5"
                  >
                    <div className="font-semibold">{t('common.notice')}</div>
                    <div>{staffRequestSuccess}</div>
                  </div>
                )}

                {staffRequestError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs space-y-0.5"
                  >
                    <div className="font-semibold">{t('common.error')}</div>
                    <div>{staffRequestError}</div>
                  </div>
                )}

                <div>
                  <label htmlFor="input-staff-request-name" className={modalLabelCls}>
                    {t('authModal.fullNameLabel')}
                  </label>
                  <input
                    id="input-staff-request-name"
                    type="text"
                    required
                    value={authFullName}
                    onChange={(e) => setAuthFullName(e.target.value)}
                    placeholder={isHi ? 'उदा. रमेश कुलकर्णी' : 'e.g. Ramesh Kulkarni'}
                    className={modalInputCls}
                  />
                </div>

                <div>
                  <label htmlFor="input-staff-request-email" className={modalLabelCls}>
                    {t('authModal.staffEmailLabel')}
                  </label>
                  <input
                    id="input-staff-request-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="staff@queless.gov.in"
                    className={modalInputCls}
                  />
                </div>

                <div>
                  <label htmlFor="input-staff-request-password" className={modalLabelCls}>
                    {t('authModal.passwordMinChars')}
                  </label>
                  <input
                    id="input-staff-request-password"
                    type="password"
                    required
                    minLength={8}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    className={modalInputCls}
                  />
                </div>

                <div>
                  <label htmlFor="input-staff-request-note" className={modalLabelCls}>
                    {t('authModal.departmentNoteLabel')}
                  </label>
                  <input
                    id="input-staff-request-note"
                    type="text"
                    value={departmentNote}
                    onChange={(e) => setDepartmentNote(e.target.value)}
                    placeholder={t('authModal.departmentNotePlaceholder')}
                    className={modalInputCls}
                  />
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    id="btn-submit-staff-request"
                    type="submit"
                    disabled={staffRequestLoading}
                    aria-busy={staffRequestLoading || undefined}
                    className={modalPrimaryBtnCls}
                  >
                    {staffRequestLoading
                      ? t('authModal.submittingStaffRequest')
                      : t('authModal.submitStaffRequestBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsStaffRequestMode(false)
                      setStaffRequestSuccess(null)
                      setStaffRequestError(null)
                    }}
                    className="text-xs text-[var(--qb-text-muted)] hover:text-[var(--qb-text)] cursor-pointer text-center py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    &larr; {t('authModal.backToStaffLogin')}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={onSubmitStaffLogin} className="space-y-4">
                <div className="p-3 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-xs text-[var(--qb-text-secondary)] space-y-2">
                  <p>{t('authModal.staffPortalNotice')}</p>
                  {import.meta.env.DEV && (
                    <div className="pt-2 border-t border-[var(--qb-border)] space-y-1.5">
                      <div className="text-[11px] font-medium text-[var(--qb-text-muted)]">
                        {t('authModal.demoCredentialsNote')}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          id="btn-fill-operator-demo"
                          type="button"
                          onClick={() => fillDemoCredentials('operator')}
                          className="px-2.5 py-1 rounded-md bg-[var(--qb-surface)] text-[var(--qb-accent)] border border-[var(--qb-border-strong)] hover:bg-[var(--qb-accent-soft)] font-medium text-[11px] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                        >
                          {t('authModal.fillOperatorDemo')}
                        </button>
                        <button
                          id="btn-fill-admin-demo"
                          type="button"
                          onClick={() => fillDemoCredentials('admin')}
                          className="px-2.5 py-1 rounded-md bg-[var(--qb-surface)] text-[var(--qb-accent)] border border-[var(--qb-border-strong)] hover:bg-[var(--qb-accent-soft)] font-medium text-[11px] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                        >
                          {t('authModal.fillAdminDemo')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="input-login-email" className={modalLabelCls}>
                    {t('authModal.staffEmailLabel')}
                  </label>
                  <input
                    id="input-login-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="staff@department.gov.in"
                    className={modalInputCls}
                  />
                </div>

                <div>
                  <label htmlFor="input-login-password" className={modalLabelCls}>
                    {t('authModal.passwordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="input-login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`${modalInputCls} pr-16`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword
                          ? isHi ? 'पासवर्ड छिपाएँ' : 'Hide password'
                          : isHi ? 'पासवर्ड दिखाएँ' : 'Show password'
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 rounded text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                    >
                      {showPassword ? (isHi ? 'छिपाएँ' : 'Hide') : (isHi ? 'दिखाएँ' : 'Show')}
                    </button>
                  </div>
                </div>

                <button
                  id="btn-submit-login"
                  type="submit"
                  disabled={authLoading}
                  aria-busy={authLoading || undefined}
                  className={modalPrimaryBtnCls}
                >
                  {authLoading ? t('authModal.signingIn') : t('authModal.signInStaffBtn')}
                </button>

                <div className="text-center pt-2 border-t border-[var(--qb-border)]">
                  <button
                    id="btn-switch-staff-request"
                    type="button"
                    onClick={() => {
                      setIsStaffRequestMode(true)
                      if (onClearAuthError) onClearAuthError()
                    }}
                    className="text-xs text-[var(--qb-accent)] hover:underline underline-offset-2 cursor-pointer font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] px-1 py-0.5"
                  >
                    {t('authModal.dontHaveStaffAccount')} &rarr;
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* TAB 3: CITIZEN PASSWORD REGISTRATION */}
        {activeTab === 'register' && (
          <form onSubmit={onSubmitRegister} className="space-y-4">
            <div className="p-3 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-xs text-[var(--qb-text-secondary)]">
              {t('authModal.passwordRegisterNotice')}
            </div>

            <div>
              <label htmlFor="input-register-name" className={modalLabelCls}>
                {t('authModal.fullNameLabel')}
              </label>
              <input
                id="input-register-name"
                type="text"
                required
                value={authFullName}
                onChange={(e) => setAuthFullName(e.target.value)}
                placeholder={isHi ? 'उदा. प्रिया पटेल' : 'e.g. Priya Patel'}
                className={modalInputCls}
              />
            </div>

            <div>
              <label htmlFor="input-register-email" className={modalLabelCls}>
                {t('authModal.emailAddressLabel')}
              </label>
              <input
                id="input-register-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="priya@example.com"
                className={modalInputCls}
              />
            </div>

            <div>
              <label htmlFor="input-register-password" className={modalLabelCls}>
                {t('authModal.passwordMinChars')}
              </label>
              <div className="relative">
                <input
                  id="input-register-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${modalInputCls} pr-16`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword
                      ? isHi ? 'पासवर्ड छिपाएँ' : 'Hide password'
                      : isHi ? 'पासवर्ड दिखाएँ' : 'Show password'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 rounded text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                >
                  {showPassword ? (isHi ? 'छिपाएँ' : 'Hide') : (isHi ? 'दिखाएँ' : 'Show')}
                </button>
              </div>
            </div>

            <button
              id="btn-submit-register"
              type="submit"
              disabled={authLoading}
              aria-busy={authLoading || undefined}
              className={modalPrimaryBtnCls}
            >
              {authLoading ? t('authModal.creatingAccount') : t('authModal.createAccountBtn')}
            </button>
          </form>
        )}
      </div>
    </Dialog>
  )
}
