import type React from 'react'
import { Link } from 'react-router-dom'
import { CtrlBadge, CtrlIcon, ctrlBtn, ctrlBtnPrimary } from '../components/control/ControlPrimitives'
import { Alert, Button, Card } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

interface UnauthorizedPageProps {
  message: string
  scope?: 'operator' | 'admin'
}

export const UnauthorizedPage: React.FC<UnauthorizedPageProps> = ({ message, scope }) => {
  const { t } = useLanguage()
  const { openAuthModal, currentUser, authStatus } = useAppState()

  if (scope === 'admin') {
    const isExpired = !currentUser && authStatus === 'expired'
    const isForbidden = Boolean(currentUser)

    return (
      <section
        aria-labelledby="control-access-heading"
        className="max-w-lg mx-auto my-6 rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-surface)] shadow-[0_1px_2px_rgba(16,20,23,0.04)] overflow-hidden"
      >
        <div className="qb-brand-rule" aria-hidden="true" />
        <div className="p-6 sm:p-7 space-y-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <CtrlBadge tone={isForbidden ? 'err' : isExpired ? 'warn' : 'info'}>
                {isForbidden ? CtrlIcon.lock('w-3 h-3') : CtrlIcon.alert('w-3 h-3')}
                <span>
                  {isForbidden
                    ? 'Forbidden · 403'
                    : isExpired
                      ? 'Session expired'
                      : 'Sign-in required'}
                </span>
              </CtrlBadge>
              {currentUser && (
                <CtrlBadge tone="neutral" className="font-mono-num">
                  Signed in: {currentUser.role}
                </CtrlBadge>
              )}
            </div>

            <h1
              id="control-access-heading"
              className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)] leading-tight"
            >
              {isForbidden
                ? 'Access restricted'
                : isExpired
                  ? 'Your session has expired'
                  : t('routing.unauthorizedTitle')}
            </h1>
            <p className="text-[13px] text-[var(--qb-text-muted)] leading-relaxed">
              {isForbidden
                ? 'Your current account does not have permission to view the Startup Control Center.'
                : isExpired
                  ? 'For security, your administrator session ended. Sign in again to resume operations.'
                  : 'The Startup Control Center is reserved for authorized administrator accounts.'}
            </p>
          </div>

          <div
            id="route-access-notice"
            role="alert"
            className={`px-3.5 py-3 rounded-lg border text-[13px] leading-relaxed flex items-start gap-2.5 ${
              isForbidden
                ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
                : 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
            }`}
          >
            <span className="mt-0.5 shrink-0">
              {isForbidden ? CtrlIcon.lock('w-3.5 h-3.5') : CtrlIcon.alert('w-3.5 h-3.5')}
            </span>
            <span>{message}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {!currentUser && (
              <button
                type="button"
                onClick={() => openAuthModal('staff')}
                className={ctrlBtnPrimary}
              >
                {t('routing.unauthorizedSignInBtn')}
              </button>
            )}
            {currentUser?.role === 'OPERATOR' && (
              <Link to="/partner" className={ctrlBtnPrimary}>
                Open Partner Desk
              </Link>
            )}
            <Link to="/" className={ctrlBtn}>
              &larr; {t('routing.backToCitizen')}
            </Link>
          </div>
        </div>
      </section>
    )
  }

  return (
    <Card className="max-w-xl mx-auto my-8 space-y-5">
      <div className="space-y-1.5">
        <h2 className="text-lg sm:text-xl font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
          {t('routing.unauthorizedTitle')}
        </h2>
        <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8]">
          {t('common.unauthorized')}
        </p>
      </div>

      <Alert id="route-access-notice" variant="warning">
        {message}
      </Alert>

      <div className="flex flex-wrap items-center gap-3">
        {!currentUser && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openAuthModal('staff')}
          >
            {t('routing.unauthorizedSignInBtn')}
          </Button>
        )}
        <Link
          to="/"
          className="inline-flex items-center px-3.5 py-2 rounded-lg text-xs font-medium border border-[#C9D3CE] dark:border-[#2D4A66] bg-white dark:bg-[#12273D] text-[#344054] dark:text-[#C4D1DE] hover:bg-[#F1F4F0] dark:hover:bg-[#19334D] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78]"
        >
          &larr; {t('routing.backToCitizen')}
        </Link>
      </div>
    </Card>
  )
}
