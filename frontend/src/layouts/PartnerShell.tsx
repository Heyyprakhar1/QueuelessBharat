import type React from 'react'
import { Link, Outlet } from 'react-router-dom'
import { Footer } from '../components/Footer'
import { Header } from '../components/Header'
import { useLanguage } from '../i18n'

export const PartnerShell: React.FC = () => {
  const { t } = useLanguage()

  return (
    <div className="min-h-screen bg-[#F8FAF7] dark:bg-[#081523] text-[#0B2035] dark:text-[#EDF2F6] flex flex-col transition-colors">
      <a href="#main-content" className="skip-to-main">
        {t('routing.skipToMain')}
      </a>

      <Header portalLabel={t('routing.facilityPortalLabel')} />

      <main id="main-content" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#0B2035] dark:text-[#EDF2F6]">
              {t('routing.facilityPortalLabel')}
            </h1>
            <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] mt-0.5">
              {t('operator.advancesNotice')}
            </p>
          </div>
          <Link
            to="/"
            className="text-xs font-medium text-[#087F78] dark:text-[#2BB5AC] hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] rounded px-1 py-0.5"
          >
            &larr; {t('routing.backToCitizen')}
          </Link>
        </div>

        <Outlet />
      </main>

      <Footer />
    </div>
  )
}
