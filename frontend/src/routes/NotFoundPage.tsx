import type React from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { useLanguage } from '../i18n'

export const NotFoundPage: React.FC = () => {
  const { t } = useLanguage()

  return (
    <Card className="max-w-lg mx-auto my-12 text-center space-y-4">
      <div className="text-sm font-mono-num font-semibold text-[var(--qb-text-muted)]">404</div>
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl font-medium text-[var(--qb-text)]">
          {t('routing.notFoundTitle')}
        </h1>
        <p className="text-sm text-[var(--qb-text-secondary)] max-w-sm mx-auto leading-relaxed">
          {t('routing.notFoundDesc')}
        </p>
      </div>
      <div className="pt-1">
        <Link
          to="/"
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] text-sm font-semibold bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] transition-colors duration-[var(--qb-motion-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-ring-offset)]"
        >
          {t('routing.backToCitizen')}
        </Link>
      </div>
    </Card>
  )
}
