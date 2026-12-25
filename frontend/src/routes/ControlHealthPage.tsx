import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { fetchHealth } from '../api/health'
import { CtrlBadge, ctrlBtn, Panel } from '../components/control/ControlPrimitives'
import type { HealthResponse } from '../types/health'

export const ControlHealthPage: React.FC = () => {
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
      setError(err instanceof Error ? err.message : 'Unable to connect to backend')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    document.title = 'System Health — Startup Control Center — QueuelessBharat'
    void checkHealth()
  }, [checkHealth])

  useEffect(() => {
    if (!autoPoll) return
    const timer = window.setInterval(() => void checkHealth(), 15000)
    return () => window.clearInterval(timer)
  }, [autoPoll, checkHealth])

  const apiOk = !error && health?.status === 'ok'
  const dbOk = !error && health?.database === 'connected'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            System Health
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-0.5">
            Live checks exposed by <code className="font-mono-num">/api/v1/health</code> (API
            liveness and PostgreSQL connectivity only).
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
            <span>Auto-refresh (15s)</span>
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void checkHealth()}
            className={ctrlBtn}
          >
            {loading ? 'Checking…' : 'Check now'}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[13px]"
        >
          <strong>Connection error:</strong> {error}. Verify the backend API service is reachable.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">API service</div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-lg font-semibold text-[var(--qb-text)]">
              {error ? 'Unreachable' : apiOk ? 'Healthy' : loading ? 'Checking…' : 'Degraded'}
            </span>
            <CtrlBadge tone={error ? 'err' : apiOk ? 'ok' : 'warn'}>
              {error ? 'Down' : apiOk ? 'OK' : 'Check'}
            </CtrlBadge>
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            Liveness response only; does not verify cache or full deployment.
          </p>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">PostgreSQL database</div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-lg font-semibold text-[var(--qb-text)]">
              {dbOk ? 'Connected' : error ? 'Unknown' : loading ? 'Checking…' : 'Unavailable'}
            </span>
            <CtrlBadge tone={dbOk ? 'ok' : 'err'}>{dbOk ? 'Connected' : 'Down'}</CtrlBadge>
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            Reported by the backend connectivity check.
          </p>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="text-xs font-medium text-[var(--qb-text-muted)]">Environment</div>
          <div className="font-mono-num text-lg font-semibold text-[var(--qb-text)]">
            {health?.environment || 'Unknown'}
          </div>
          <p className="text-[11.5px] text-[var(--qb-text-muted)]">
            Runtime mode declared by API configuration.
          </p>
        </Panel>
      </div>

      <Panel>
        <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13.5px] font-semibold">Telemetry Coverage</h2>
            <p className="text-[11.5px] text-[var(--qb-text-muted)]">
              Items below are not checked by <code className="font-mono-num">/api/v1/health</code>{' '}
              and are not implied by the API &ldquo;Healthy&rdquo; status.
            </p>
          </div>
          <span className="font-mono-num text-xs text-[var(--qb-text-muted)]">
            {lastChecked ? `Last checked ${lastChecked.toLocaleTimeString()}` : 'Not checked yet'}
          </span>
        </div>
        <div className="divide-y divide-[var(--qb-border)] text-[13px]">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">Distributed rate limiter (Valkey)</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                Detailed cache telemetry is not yet exposed on the public health endpoint.
              </div>
            </div>
            <CtrlBadge tone="neutral">Not Configured Yet</CtrlBadge>
          </div>
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">Request latency &amp; error-rate metrics</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                No time-series observability backend is connected in this environment.
              </div>
            </div>
            <CtrlBadge tone="neutral">Not Configured Yet</CtrlBadge>
          </div>
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">Historical uptime &amp; incident timeline</div>
              <div className="text-xs text-[var(--qb-text-muted)]">
                No fabricated uptime percentages or incident logs are displayed.
              </div>
            </div>
            <CtrlBadge tone="neutral">Not Configured Yet</CtrlBadge>
          </div>
        </div>
      </Panel>
    </div>
  )
}

export default ControlHealthPage
