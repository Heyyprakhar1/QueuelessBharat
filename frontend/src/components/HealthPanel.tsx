import type React from 'react'
import { useLanguage } from '../i18n'
import type { HealthResponse } from '../types/health'
import { Alert, Button, Card } from './ui'

interface HealthPanelProps {
  health: HealthResponse | null
  healthLoading: boolean
  healthError: string | null
  lastChecked: Date | null
  onCheckHealth: () => void
}

export const HealthPanel: React.FC<HealthPanelProps> = ({
  health,
  healthLoading,
  healthError,
  lastChecked,
  onCheckHealth,
}) => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const isHealthy = health?.status === 'ok' && health?.database === 'connected'

  return (
    <Card className="space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
            {t('health.title')}
          </h2>
          <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] mt-0.5">
            {t('health.subtitle')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCheckHealth}
          disabled={healthLoading}
        >
          {healthLoading ? t('health.checkingBtn') : t('health.refreshBtn')}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 rounded-lg p-4 border border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8] block">
            {t('health.apiService')}
          </span>
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                isHealthy
                  ? 'bg-[#079455]'
                  : healthError
                    ? 'bg-[#D92D20]'
                    : 'bg-[#D99B45]'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {healthError
                ? t('health.unreachable')
                : health?.status === 'ok'
                  ? t('health.healthy')
                  : t('health.degraded')}
            </span>
          </div>
        </div>

        <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 rounded-lg p-4 border border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8] block">
            {t('health.dbService')}
          </span>
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                health?.database === 'connected' ? 'bg-[#079455]' : 'bg-[#D92D20]'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
              {health?.database === 'connected' ? t('health.connected') : t('health.unreachable')}
            </span>
          </div>
        </div>

        <div className="bg-[#F8FAF7] dark:bg-[#12273D]/60 rounded-lg p-4 border border-[#D8E0DC] dark:border-[#1E354D] space-y-1.5">
          <span className="text-xs font-medium text-[#5A6778] dark:text-[#8EA3B8] block">
            {t('health.env')}
          </span>
          <div className="text-sm font-semibold text-[#0B2035] dark:text-[#EDF2F6] capitalize">
            {health?.environment || (isHi ? 'अज्ञात' : 'Unknown')}
          </div>
        </div>
      </div>

      {healthError && (
        <Alert
          variant="error"
          title={isHi ? 'कनेक्शन समस्या' : 'Connection error'}
        >
          {isHi
            ? 'सर्वर से संपर्क नहीं हो पाया। कृपया जाँचें कि बैकएंड सेवा चालू है।'
            : `${healthError}. Ensure backend is running.`}
        </Alert>
      )}

      <div className="text-xs text-[#5A6778] dark:text-[#8EA3B8] flex flex-wrap items-center justify-between gap-2 tabular-nums">
        <span>{t('health.autoPolling')}</span>
        {lastChecked && (
          <span>{t('health.lastChecked', { time: lastChecked.toLocaleTimeString() })}</span>
        )}
      </div>
    </Card>
  )
}
