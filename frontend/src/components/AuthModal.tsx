import React, { useEffect, useState } from 'react'
import { requestStaffAccount } from '../api/auth'
import { useLanguage } from '../i18n'
import { GoogleSignInButton } from './GoogleSignInButton'
import { Alert, Button, Dialog, FieldLabel, Input } from './ui'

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
  const { t } = useLanguage()
  const [isStaffRequestMode, setIsStaffRequestMode] = useState<boolean>(false)
  const [departmentNote, setDepartmentNote] = useState<string>('')
  const [staffRequestSuccess, setStaffRequestSuccess] = useState<string | null>(null)
  const [staffRequestLoading, setStaffRequestLoading] = useState<boolean>(false)
  const [staffRequestError, setStaffRequestError] = useState<string | null>(null)
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) {
      setIsStaffRequestMode(false)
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
      setStaffRequestError(err instanceof Error ? err.message : 'Failed to submit staff request')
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
      <div className="p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="auth-modal-title"
            className="text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]"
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
            className="p-1.5 rounded-lg text-[#5A6778] hover:text-[#0B2035] hover:bg-[#F1F4F0] dark:text-[#8EA3B8] dark:hover:text-[#EDF2F6] dark:hover:bg-[#12273D] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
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
          aria-label="Authentication methods"
          className="flex items-center gap-4 border-b border-[#D8E0DC] dark:border-[#1E354D]"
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
            className={`text-xs sm:text-sm font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] rounded-t ${
              activeTab === 'citizen'
                ? 'text-[#087F78] dark:text-[#2BB5AC] border-[#087F78] dark:border-[#2BB5AC]'
                : 'text-[#5A6778] dark:text-[#8EA3B8] border-transparent hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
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
            className={`text-xs sm:text-sm font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] rounded-t ${
              activeTab === 'staff'
                ? 'text-[#087F78] dark:text-[#2BB5AC] border-[#087F78] dark:border-[#2BB5AC]'
                : 'text-[#5A6778] dark:text-[#8EA3B8] border-transparent hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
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
            className={`text-xs sm:text-sm font-medium pb-2.5 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] rounded-t ${
              activeTab === 'register'
                ? 'text-[#087F78] dark:text-[#2BB5AC] border-[#087F78] dark:border-[#2BB5AC]'
                : 'text-[#5A6778] dark:text-[#8EA3B8] border-transparent hover:text-[#0B2035] dark:hover:text-[#EDF2F6]'
            }`}
          >
            {t('authModal.passwordRegisterTab')}
          </button>
        </div>

        {/* Error notification */}
        {displayedAuthError && (
          <Alert
            id="auth-error-msg"
            variant={isPendingError ? 'warning' : 'error'}
            title={isPendingError ? t('authModal.accountPendingTitle') : t('authModal.authNotice')}
            onClose={clearAllAuthErrors}
          >
            {isPendingError ? t('authModal.accountPendingDesc') : displayedAuthError}
          </Alert>
        )}

        {/* TAB 1: GOOGLE CITIZEN IDENTITY VERIFICATION */}
        {activeTab === 'citizen' && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#E6F4F2]/60 dark:bg-[#0D3333]/50 border border-[#B7DFDB] dark:border-[#1C5552] text-xs space-y-1">
              <div className="font-semibold text-[#066761] dark:text-[#7CE0D9]">
                {t('authModal.verifiedCitizenEntry')}
              </div>
              <p className="text-[#344054] dark:text-[#C4D1DE] leading-relaxed">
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

            <div className="pt-1 text-center text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
              {t('authModal.openIdScopeNote')}
            </div>
          </div>
        )}

        {/* TAB 2: STAFF PORTAL */}
        {activeTab === 'staff' && (
          <div className="space-y-4">
            {isStaffRequestMode ? (
              <form onSubmit={handleStaffRequestSubmit} className="space-y-4">
                <div className="p-3 rounded-lg bg-[#FBF4E6] dark:bg-[#2F230E]/60 border border-[#EAD09B] dark:border-[#5C441A] text-xs text-[#6B4610] dark:text-[#F0C878] space-y-1">
                  <div className="font-semibold">{t('authModal.requestStaffHeading')}</div>
                  <p className="leading-relaxed">{t('authModal.requestStaffDesc')}</p>
                </div>

                {staffRequestSuccess && (
                  <Alert variant="success" title="Request Submitted">
                    {staffRequestSuccess}
                  </Alert>
                )}

                {staffRequestError && (
                  <Alert variant="error" title={t('common.error')}>
                    {staffRequestError}
                  </Alert>
                )}

                <div>
                  <FieldLabel htmlFor="input-staff-request-name">
                    {t('authModal.fullNameLabel')}
                  </FieldLabel>
                  <Input
                    id="input-staff-request-name"
                    type="text"
                    required
                    value={authFullName}
                    onChange={(e) => setAuthFullName(e.target.value)}
                    placeholder="e.g. Ramesh Kulkarni"
                  />
                </div>

                <div>
                  <FieldLabel htmlFor="input-staff-request-email">
                    {t('authModal.staffEmailLabel')}
                  </FieldLabel>
                  <Input
                    id="input-staff-request-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="staff@queless.gov.in"
                  />
                </div>

                <div>
                  <FieldLabel htmlFor="input-staff-request-password">
                    {t('authModal.passwordMinChars')}
                  </FieldLabel>
                  <Input
                    id="input-staff-request-password"
                    type="password"
                    required
                    minLength={8}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>

                <div>
                  <FieldLabel htmlFor="input-staff-request-note">
                    {t('authModal.departmentNoteLabel')}
                  </FieldLabel>
                  <Input
                    id="input-staff-request-note"
                    type="text"
                    value={departmentNote}
                    onChange={(e) => setDepartmentNote(e.target.value)}
                    placeholder={t('authModal.departmentNotePlaceholder')}
                  />
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <Button
                    id="btn-submit-staff-request"
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={staffRequestLoading}
                    isLoading={staffRequestLoading}
                    loadingText={t('authModal.submittingStaffRequest')}
                    className="w-full"
                  >
                    {t('authModal.submitStaffRequestBtn')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsStaffRequestMode(false)
                      setStaffRequestSuccess(null)
                      setStaffRequestError(null)
                    }}
                    className="text-xs text-[#5A6778] dark:text-[#8EA3B8] hover:text-[#0B2035] dark:hover:text-[#EDF2F6] cursor-pointer text-center py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
                  >
                    &larr; {t('authModal.backToStaffLogin')}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={onSubmitStaffLogin} className="space-y-4">
                <div className="p-3 rounded-lg bg-[#F1F4F0] dark:bg-[#12273D]/70 border border-[#D8E0DC] dark:border-[#1E354D] text-xs text-[#344054] dark:text-[#C4D1DE] space-y-2">
                  <p>{t('authModal.staffPortalNotice')}</p>
                  {import.meta.env.DEV && (
                    <div className="pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5">
                      <div className="text-[11px] font-medium text-[#5A6778] dark:text-[#8EA3B8]">
                        {t('authModal.demoCredentialsNote')}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          id="btn-fill-operator-demo"
                          type="button"
                          onClick={() => fillDemoCredentials('operator')}
                          className="px-2.5 py-1 rounded-md bg-white dark:bg-[#0D1E30] text-[#087F78] dark:text-[#2BB5AC] border border-[#B7DFDB] dark:border-[#1C5552] hover:bg-[#E6F4F2] dark:hover:bg-[#0D3333] font-medium text-[11px] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
                        >
                          {t('authModal.fillOperatorDemo')}
                        </button>
                        <button
                          id="btn-fill-admin-demo"
                          type="button"
                          onClick={() => fillDemoCredentials('admin')}
                          className="px-2.5 py-1 rounded-md bg-white dark:bg-[#0D1E30] text-[#087F78] dark:text-[#2BB5AC] border border-[#B7DFDB] dark:border-[#1C5552] hover:bg-[#E6F4F2] dark:hover:bg-[#0D3333] font-medium text-[11px] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
                        >
                          {t('authModal.fillAdminDemo')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <FieldLabel htmlFor="input-login-email">
                    {t('authModal.staffEmailLabel')}
                  </FieldLabel>
                  <Input
                    id="input-login-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="staff@department.gov.in"
                  />
                </div>

                <div>
                  <FieldLabel htmlFor="input-login-password">
                    {t('authModal.passwordLabel')}
                  </FieldLabel>
                  <Input
                    id="input-login-password"
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>

                <Button
                  id="btn-submit-login"
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={authLoading}
                  isLoading={authLoading}
                  loadingText={t('authModal.signingIn')}
                  className="w-full"
                >
                  {t('authModal.signInStaffBtn')}
                </Button>

                <div className="text-center pt-2 border-t border-[#D8E0DC] dark:border-[#1E354D]">
                  <button
                    id="btn-switch-staff-request"
                    type="button"
                    onClick={() => {
                      setIsStaffRequestMode(true)
                      if (onClearAuthError) onClearAuthError()
                    }}
                    className="text-xs text-[#087F78] dark:text-[#2BB5AC] hover:underline underline-offset-2 cursor-pointer font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] px-1 py-0.5"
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
            <div className="p-3 rounded-lg bg-[#F1F4F0] dark:bg-[#12273D]/70 border border-[#D8E0DC] dark:border-[#1E354D] text-xs text-[#344054] dark:text-[#C4D1DE]">
              {t('authModal.passwordRegisterNotice')}
            </div>

            <div>
              <FieldLabel htmlFor="input-register-name">
                {t('authModal.fullNameLabel')}
              </FieldLabel>
              <Input
                id="input-register-name"
                type="text"
                required
                value={authFullName}
                onChange={(e) => setAuthFullName(e.target.value)}
                placeholder="e.g. Priya Patel"
              />
            </div>

            <div>
              <FieldLabel htmlFor="input-register-email">
                {t('authModal.emailAddressLabel')}
              </FieldLabel>
              <Input
                id="input-register-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="priya@example.com"
              />
            </div>

            <div>
              <FieldLabel htmlFor="input-register-password">
                {t('authModal.passwordMinChars')}
              </FieldLabel>
              <Input
                id="input-register-password"
                type="password"
                required
                minLength={8}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            <Button
              id="btn-submit-register"
              type="submit"
              variant="primary"
              size="md"
              disabled={authLoading}
              isLoading={authLoading}
              loadingText={t('authModal.creatingAccount')}
              className="w-full"
            >
              {t('authModal.createAccountBtn')}
            </Button>
          </form>
        )}
      </div>
    </Dialog>
  )
}
