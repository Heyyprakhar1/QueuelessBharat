import type React from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { CitizenHeader, MobileBottomNav } from '../components/citizen'
import { useAppState } from '../context/AppStateContext'
import { CITIZEN_COPY, useLanguage } from '../i18n'

export const CitizenShell: React.FC = () => {
  const { language, t } = useLanguage()
  const copy = CITIZEN_COPY[language]
  const { activeSessionId, routeAccessNotice, setRouteAccessNotice, openAuthModal } = useAppState()
  const { pathname } = useLocation()
  const isFullBleedHome = pathname === '/'

  return (
    <div className="min-h-screen bg-[var(--qb-bg)] text-[var(--qb-text)] flex flex-col transition-colors">
      <a href="#main-content" className="skip-to-main">
        {copy.nav.skipToMain}
      </a>

      <CitizenHeader />

      <main
        id="main-content"
        className={`flex-1 w-full min-w-0 pb-24 md:pb-14 ${
          isFullBleedHome ? '' : 'max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8'
        }`}
      >
        {routeAccessNotice && (
          <div className={isFullBleedHome ? 'max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-4' : 'mb-5'}>
            <div
              id="route-access-notice"
              role="alert"
              className="p-3.5 rounded-[10px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] text-xs sm:text-[13px] flex items-start justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="font-semibold tracking-tight">{t('common.unauthorized')}</div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 leading-relaxed">
                  <span>{routeAccessNotice}</span>
                  <button
                    type="button"
                    onClick={() => openAuthModal('staff')}
                    className="text-xs font-semibold text-[var(--qb-text)] underline underline-offset-2 cursor-pointer self-start sm:self-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {t('routing.unauthorizedSignInBtn')}
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRouteAccessNotice(null)}
                aria-label={language === 'hi' ? 'सूचना बंद करें' : 'Dismiss alert'}
                className="p-1 rounded-md opacity-75 hover:opacity-100 cursor-pointer shrink-0 -mr-1 -mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        )}

        <Outlet />
      </main>

      <footer className="border-t border-[var(--qb-border)] bg-[var(--qb-bg)] mb-16 md:mb-0">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs sm:text-[13px] text-[var(--qb-text-muted)]">
          <span>
            <strong className="font-semibold text-[var(--qb-text)]">QueuelessBharat</strong> —{' '}
            {copy.nav.tagline}
          </span>
          <span>{copy.home.footerNote}</span>
        </div>
      </footer>

      <MobileBottomNav hasActiveToken={Boolean(activeSessionId)} />
    </div>
  )
}
