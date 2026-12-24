import type React from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { useLanguage } from '../i18n'

export const NotFoundPage: React.FC = () => {
  const { t } = useLanguage()

  return (
    <Card className="max-w-lg mx-auto my-12 text-center space-y-4">
      <div className="text-sm font-mono font-medium text-[#5A6778] dark:text-[#8EA3B8]">404</div>
      <div className="space-y-1.5">
        <h1 className="text-xl font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
          {t('routing.notFoundTitle')}
        </h1>
        <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] max-w-sm mx-auto leading-relaxed">
          {t('routing.notFoundDesc')}
        </p>
      </div>
      <div className="pt-1">
        <Link
          to="/"
          className="inline-flex items-center px-4 py-2 rounded-lg text-sm font-medium bg-[#087F78] hover:bg-[#066761] text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] focus-visible:ring-offset-2"
        >
          {t('routing.backToCitizen')}
        </Link>
      </div>
    </Card>
  )
}
