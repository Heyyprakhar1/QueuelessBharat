import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { fetchHealth } from '../api/health'
import { CtrlBadge, ctrlBtn, Panel } from '../components/control/ControlPrimitives'
import type { HealthResponse } from '../types/health'

export const ControlHealthPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastChecked, setLastChecked] = useState<Date | null>(null)
  const [autoPoll, setAutoPoll] = useState(true)

  const checkHealth = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchHealth()
      setHealth(data)
      setLastChecked(new Date())
    } catch (err) {
      setHealth(null)
      setError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'बैकएंड से कनेक्ट नहीं हो सका'
            : 'Unable to connect to backend'
      )
    } finally {
      setLoading(false)
    }
  }, [isHi])

  useEffect(() => {
    document.title = isHi
      ? 'सिस्टम स्वास्थ्य — कंट्रोल सेंटर — QueuelessBharat'
      : 'System Health — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    void checkHealth()
  }, [checkHealth])

  useEffect(() => {
    if (!autoPoll) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkHealth()
      }
    }, 15000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkHealth()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [autoPoll, checkHealth])

  const apiOk = !error && health?.status === 'ok'
  const dbOk = !error && health?.database === 'connected'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.healthTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            {wc.healthSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--qb-text-secondary)] px-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={(e) => setAutoPoll(e.target.checked)}
              className="accent-[var(--qb-accent)]"
            />
            <span>{pt('Auto-refresh (15s)')}</span>
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void checkHealth()}
            className={ctrlBtn}
          >
            {loading ? (isHi ? 'जाँचा जा रहा है…' : 'Checking…') : pt('Check now')}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[13px]"
        >
          <strong>{isHi ? 'कनेक्शन त्रुटि:' : 'Connection error:'}</strong> {error}.{' '}
          {isHi ? 'कृपया जाँचें कि बैकएंड API सेवा उपलब्ध है।' : 'Verify the backend API service is reachable.'}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('API service')}</div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-lg font-semibold text-[var(--qb-text)]">
              {error ? (isHi ? 'अनुपलब्ध' : 'Unreachable') : apiOk ? pt('Healthy') : loading ? (isHi ? 'जाँचा जा रहा है…' : 'Checking…') : pt('Degraded')}
            </span>
            <CtrlBadge tone={error ? 'err' : apiOk ? 'ok' : 'warn'}>
              {error ? (isHi ? 'बंद' : 'Down') : apiOk ? 'OK' : isHi ? 'जाँचें' : 'Check'}
            </CtrlBadge>
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            {isHi ? 'केवल लाइवनेस जाँच; यह कैश या संपूर्ण परिनियोजन की पुष्टि नहीं करती।' : 'Liveness response only; does not verify cache or full deployment.'}
          </p>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('PostgreSQL database')}</div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-lg font-semibold text-[var(--qb-text)]">
              {dbOk ? pt('Connected') : error ? pt('Unknown') : loading ? (isHi ? 'जाँचा जा रहा है…' : 'Checking…') : pt('Unavailable')}
            </span>
            <CtrlBadge tone={dbOk ? 'ok' : 'err'}>{dbOk ? pt('Connected') : isHi ? 'बंद' : 'Down'}</CtrlBadge>
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            {isHi ? 'बैकएंड कनेक्टिविटी जाँच द्वारा रिपोर्ट किया गया।' : 'Reported by the backend connectivity check.'}
          </p>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('Environment')}</div>
          <div className="font-mono-num text-lg font-semibold text-[var(--qb-text)]">
            {health?.environment || pt('Unknown')}
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            {isHi ? 'API कॉन्फ़िगरेशन द्वारा घोषित रनटाइम मोड।' : 'Runtime mode declared by API configuration.'}
          </p>
        </Panel>
      </div>

      <Panel>
        <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13.5px] font-semibold">{isHi ? 'निगरानी कवरेज' : 'Telemetry Coverage'}</h2>
            <p className="text-[11.5px] text-[var(--qb-text-muted)]">
              {isHi
                ? 'नीचे दिए गए आइटम /api/v1/health द्वारा जाँचे नहीं जाते।'
                : 'Items below are not checked by /api/v1/health and are not implied by the API "Healthy" status.'}
            </p>
          </div>
          <span className="font-mono-num text-xs text-[var(--qb-text-muted)]">
            {lastChecked
              ? isHi
                ? `अंतिम जाँच ${lastChecked.toLocaleTimeString('hi-IN')}`
                : `Last checked ${lastChecked.toLocaleTimeString()}`
              : isHi
                ? 'अभी तक जाँचा नहीं गया'
                : 'Not checked yet'}
          </span>
        </div>
        <div className="divide-y divide-[var(--qb-border)] text-[13px]">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">{isHi ? 'वितरित रेट लिमिटर (Valkey)' : 'Distributed rate limiter (Valkey)'}</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                {isHi ? 'विस्तृत कैश जानकारी अभी सार्वजनिक हेल्थ एंडपॉइंट पर उपलब्ध नहीं है।' : 'Detailed cache telemetry is not yet exposed on the public health endpoint.'}
              </div>
            </div>
            <CtrlBadge tone="neutral">{isHi ? 'अभी कॉन्फ़िगर नहीं' : 'Not Configured Yet'}</CtrlBadge>
          </div>
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">{isHi ? 'अनुरोध विलंबता और त्रुटि-दर आँकड़े' : 'Request latency & error-rate metrics'}</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                {isHi ? 'इस वातावरण में कोई टाइम-सीरीज़ निगरानी बैकएंड जुड़ा नहीं है।' : 'No time-series observability backend is connected in this environment.'}
              </div>
            </div>
            <CtrlBadge tone="neutral">{isHi ? 'अभी कॉन्फ़िगर नहीं' : 'Not Configured Yet'}</CtrlBadge>
          </div>
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">{isHi ? 'ऐतिहासिक अपटाइम और घटना समयरेखा' : 'Historical uptime & incident timeline'}</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                {isHi ? 'कोई अनुमानित अपटाइम प्रतिशत या घटना लॉग नहीं दिखाए जाते।' : 'No fabricated uptime percentages or incident logs are displayed.'}
              </div>
            </div>
            <CtrlBadge tone="neutral">{isHi ? 'अभी कॉन्फ़िगर नहीं' : 'Not Configured Yet'}</CtrlBadge>
          </div>
        </div>
      </Panel>
    </div>
  )
}

export default ControlHealthPage
