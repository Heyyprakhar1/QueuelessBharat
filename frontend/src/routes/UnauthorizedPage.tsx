import type React from 'react'
import { Link } from 'react-router-dom'
import { Alert, Button, Card } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { useLanguage } from '../i18n'

interface UnauthorizedPageProps {
  message: string
}

export const UnauthorizedPage: React.FC<UnauthorizedPageProps> = ({ message }) => {
  const { t } = useLanguage()
  const { openAuthModal, currentUser } = useAppState()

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
