import type React from 'react'
import { Outlet } from 'react-router-dom'
import { Footer } from '../components/Footer'
import { Header } from '../components/Header'
import { Sidebar } from '../components/Sidebar'
import { Alert } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

export const CitizenShell: React.FC = () => {
  const { t } = useLanguage()
  const { activeSessionId, routeAccessNotice, setRouteAccessNotice, openAuthModal } = useAppState()

  return (
    <div className="min-h-screen bg-[#F8FAF7] dark:bg-[#081523] text-[#0B2035] dark:text-[#EDF2F6] flex flex-col transition-colors">
      <a href="#main-content" className="skip-to-main">
        {t('routing.skipToMain')}
      </a>

      <Header />

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 lg:py-6 flex flex-col lg:flex-row gap-6">
        <Sidebar activeTokenCount={activeSessionId ? 1 : 0} />

        <main id="main-content" className="flex-1 min-w-0 space-y-5">
          {routeAccessNotice && (
            <Alert
              id="route-access-notice"
              variant="warning"
              title={t('common.unauthorized')}
              onClose={() => setRouteAccessNotice(null)}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span>{routeAccessNotice}</span>
                <button
                  type="button"
                  onClick={() => openAuthModal('staff')}
                  className="text-xs font-semibold text-[#0B2035] dark:text-[#F0C878] underline underline-offset-2 cursor-pointer self-start sm:self-auto"
                >
                  {t('routing.unauthorizedSignInBtn')}
                </button>
              </div>
            </Alert>
          )}

          <Outlet />
        </main>
      </div>

      <Footer />
    </div>
  )
}
