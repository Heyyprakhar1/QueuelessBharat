import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import {
  fetchFacilityReadinessScoped,
  fetchFacilitySettings,
  updateFacilitySettings,
} from '../api/operations'
import {
  formatProvenanceLabel,
  formatReadinessDetail,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnPrimary,
  partnerInput,
  PartnershipStateBadge,
} from '../components/partner/PartnerPrimitives'
import { usePartner } from '../context/PartnerContext'
import type {
  OperatingWindow,
  PartnershipReadinessResponse,
} from '../types/operations'

const DAYS = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
] as const

export const PartnerSettingsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const { selectedFacilityId, canManageFacility, summary, refreshSummary } = usePartner()

  const [readiness, setReadiness] = useState<PartnershipReadinessResponse | null>(null)
  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [advisoryMinutes, setAdvisoryMinutes] = useState('')
  const [supportContact, setSupportContact] = useState('')
  const [hours, setHours] = useState<Record<string, { open: string; close: string }>>({})

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ msg: string; isError: boolean } | null>(null)

  const loadAll = useCallback(async () => {
    if (!selectedFacilityId || !canManageFacility) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [settings, ready] = await Promise.all([
        fetchFacilitySettings(selectedFacilityId),
        fetchFacilityReadinessScoped(selectedFacilityId),
      ])
      setTimezone(settings.timezone || 'Asia/Kolkata')
      setAdvisoryMinutes(
        settings.advisory_no_show_minutes != null ? String(settings.advisory_no_show_minutes) : ''
      )
      setSupportContact(settings.operational_support_contact || '')
      const mapped: Record<string, { open: string; close: string }> = {}
      if (settings.operating_hours) {
        for (const d of DAYS) {
          const wins = settings.operating_hours[d.key]
          if (wins && wins.length > 0) {
            mapped[d.key] = { open: wins[0].open, close: wins[0].close }
          }
        }
      }
      setHours(mapped)
      setReadiness(ready)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load facility settings')
    } finally {
      setLoading(false)
    }
  }, [selectedFacilityId, canManageFacility])

  useEffect(() => {
    document.title = 'Settings — Partner Portal — QueuelessBharat'
    void loadAll()
  }, [loadAll])

  if (!canManageFacility) {
    return (
      <div
        role="alert"
        className="p-5 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px]"
      >
        Facility manager or platform administrator permissions are required to view or update
        operational settings.
      </div>
    )
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFacilityId || saving) return
    setSaving(true)
    setNotice(null)

    const operatingHoursPayload: Record<string, OperatingWindow[]> = {}
    for (const d of DAYS) {
      const win = hours[d.key]
      if (win && win.open && win.close) {
        operatingHoursPayload[d.key] = [{ open: win.open, close: win.close }]
      }
    }

    try {
      await updateFacilitySettings(selectedFacilityId, {
        timezone: timezone.trim() || undefined,
        advisory_no_show_minutes: advisoryMinutes.trim() ? Number(advisoryMinutes) : null,
        operational_support_contact: supportContact.trim() || null,
        operating_hours:
          Object.keys(operatingHoursPayload).length > 0 ? operatingHoursPayload : null,
      })
      setNotice({
        msg: 'Operational settings saved. Timezone changes apply strictly to future issued tokens.',
        isError: false,
      })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to save operational settings',
        isError: true,
      })
    } finally {
      setSaving(false)
    }
  }

  const pendingPublicChecks =
    readiness?.public_visibility_checks.filter((c) => !c.passed) || []

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
          {wc.settingsTitle}
        </h1>
        <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
          {wc.settingsSubtitle}
        </p>
      </div>

      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] ${
            notice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {loading ? (
        <PartnerPanel className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
          {pt('Loading operational settings…')}
        </PartnerPanel>
      ) : error ? (
        <PartnerPanel className="p-5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--qb-err-ink)]">
          <span>{error}</span>
          <button type="button" onClick={() => void loadAll()} className={partnerBtn}>
            {pt('Retry')}
          </button>
        </PartnerPanel>
      ) : (
        <>
          {/* Partnership Status & Readiness (Read-only for managers) */}
          <PartnerPanel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
                  {pt('Operational partnership status')}
                </h2>
                <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                  {isHi
                    ? `स्रोत: ${formatProvenanceLabel(summary?.facility.data_provenance || 'unverified')}। सक्रियण, निलंबन और समाप्ति केवल प्लेटफ़ॉर्म प्रशासकों के नियंत्रण में हैं।`
                    : `Source: ${formatProvenanceLabel(summary?.facility.data_provenance || 'unverified')}. Activation, suspension, and termination are exclusively controlled by Platform Administrators.`}
                </p>
              </div>
              <PartnershipStateBadge
                status={
                  readiness?.partnership_status ||
                  summary?.facility.partnership_status ||
                  'unpartnered'
                }
              />
            </div>

            {readiness && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <PartnerBadge tone={readiness.ready_for_activation ? 'ok' : 'warn'} dot>
                    {readiness.ready_for_activation
                      ? isHi
                        ? 'सभी संचालन तैयारी जाँच पूरी हैं'
                        : 'All operational readiness checks pass'
                      : isHi
                        ? `${readiness.failed_checks.length} तैयारी आवश्यकताएँ लंबित`
                        : `${readiness.failed_checks.length} readiness requirement(s) pending`}
                  </PartnerBadge>
                  <PartnerBadge tone={readiness.is_live_queue_eligible ? 'ok' : 'neutral'}>
                    {readiness.is_live_queue_eligible
                      ? isHi
                        ? 'सार्वजनिक लाइव कतार हेतु पात्र'
                        : 'Public live queues eligible'
                      : isHi
                        ? 'सार्वजनिक लाइव कतार हेतु अपात्र'
                        : 'Public live queues not eligible'}
                  </PartnerBadge>
                </div>

                {!readiness.is_live_queue_eligible &&
                  readiness.partnership_status === 'active_partner' &&
                  pendingPublicChecks.length > 0 && (
                    <div
                      role="status"
                      className="p-3 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12px] space-y-1"
                    >
                      <div className="font-semibold">
                        {pt('Why this active partner is not yet eligible for public citizen live queues:')}
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {pendingPublicChecks.map((pc) => (
                          <li key={pc.code}>
                            {pc.label} — {formatReadinessDetail(pc.code, pc.detail)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                <ul className="divide-y divide-[var(--qb-border)] border border-[var(--qb-border)] rounded-lg overflow-hidden">
                  {readiness.checks.map((chk) => (
                    <li
                      key={chk.code}
                      className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-[12.5px] bg-[var(--qb-surface)]"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--qb-text)]">{chk.label}</div>
                        <div className="text-[11.5px] text-[var(--qb-text-muted)] mt-0.5">
                          {formatReadinessDetail(chk.code, chk.detail)}
                        </div>
                      </div>
                      <PartnerBadge tone={chk.passed ? 'ok' : 'warn'} className="shrink-0">
                        {chk.passed ? (isHi ? 'पूर्ण' : 'Pass') : isHi ? 'लंबित' : 'Pending'}
                      </PartnerBadge>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </PartnerPanel>

          {/* Editable Operational Settings */}
          <PartnerPanel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)]">
              <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
                {pt('Facility configuration')}
              </h2>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label htmlFor="settings-timezone" className="block text-[12.5px] font-semibold">
                    {pt('IANA Timezone')}
                  </label>
                  <input
                    id="settings-timezone"
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Asia/Kolkata"
                    className={`${partnerInput} font-mono-num`}
                  />
                  <p className="text-[11px] text-[var(--qb-text-muted)]">
                    {pt('Applies strictly to future issued tokens and daily sequence rollovers.')}
                  </p>
                </div>

                <div className="space-y-1">
                  <label htmlFor="settings-support-contact" className="block text-[12.5px] font-semibold">
                    {pt('Operational support contact')}
                  </label>
                  <input
                    id="settings-support-contact"
                    type="text"
                    maxLength={255}
                    value={supportContact}
                    onChange={(e) => setSupportContact(e.target.value)}
                    placeholder={pt('desk-support@example.org or helpdesk extension')}
                    className={partnerInput}
                  />
                </div>
              </div>

              <div className="space-y-1 max-w-md">
                <label htmlFor="settings-advisory-noshow" className="block text-[12.5px] font-semibold">
                  {pt('Advisory no-show grace period (minutes)')}
                </label>
                <input
                  id="settings-advisory-noshow"
                  type="number"
                  min={1}
                  max={120}
                  value={advisoryMinutes}
                  onChange={(e) => setAdvisoryMinutes(e.target.value)}
                  placeholder={pt('Optional (1–120)')}
                  className={`${partnerInput} font-mono-num`}
                />
                <p className="text-[11.5px] text-[var(--qb-warn-ink)] bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] rounded-md px-2.5 py-1.5 mt-1.5 flex items-start gap-1.5">
                  <span className="mt-0.5 shrink-0">{PartnerIcon.clock('w-3.5 h-3.5')}</span>
                  <span>
                    <span className="font-semibold">{pt('Advisory only:')}</span>{' '}
                    {pt('No automatic no-show timer or automatic queue cancellation runs. Operators must explicitly confirm every no-show.')}
                  </span>
                </p>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-[var(--qb-border)]">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-[12.5px] font-semibold text-[var(--qb-text)]">
                    {pt('Operating hours (24-hour local HH:MM)')}
                  </div>
                  <span className="text-[11.5px] text-[var(--qb-text-muted)]">
                    {pt('Advisory display guidance — queues are not automatically closed outside these windows.')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DAYS.map((d) => {
                    const val = hours[d.key]
                    const isClosed = !val || (!val.open && !val.close)
                    return (
                      <div
                        key={d.key}
                        className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-[var(--qb-border)] bg-[var(--qb-bg)]/60"
                      >
                        <div className="w-24 flex items-center gap-2 shrink-0">
                          <span className="text-[12px] font-medium text-[var(--qb-text)]">
                            {d.label}
                          </span>
                        </div>
                        {isClosed ? (
                          <div className="flex items-center justify-between flex-1 min-w-0 gap-2">
                            <PartnerBadge tone="neutral">{pt('Closed')}</PartnerBadge>
                            <button
                              type="button"
                              onClick={() =>
                                setHours((prev) => ({
                                  ...prev,
                                  [d.key]: { open: '09:30', close: '17:30' },
                                }))
                              }
                              className="text-[11.5px] font-medium text-[var(--qb-accent)] hover:underline cursor-pointer"
                            >
                              {pt('Add hours')}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <input
                              type="time"
                              aria-label={`${d.label} open time`}
                              value={val.open}
                              onChange={(e) =>
                                setHours((prev) => ({
                                  ...prev,
                                  [d.key]: { ...val, open: e.target.value },
                                }))
                              }
                              className="h-8 px-2 rounded border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[12px] font-mono-num text-[var(--qb-text)] flex-1 min-w-0"
                            />
                            <span className="text-[11px] text-[var(--qb-text-muted)]">{pt('to')}</span>
                            <input
                              type="time"
                              aria-label={`${d.label} close time`}
                              value={val.close}
                              onChange={(e) =>
                                setHours((prev) => ({
                                  ...prev,
                                  [d.key]: { ...val, close: e.target.value },
                                }))
                              }
                              className="h-8 px-2 rounded border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[12px] font-mono-num text-[var(--qb-text)] flex-1 min-w-0"
                            />
                            <button
                              type="button"
                              aria-label={`Mark ${d.label} closed`}
                              onClick={() =>
                                setHours((prev) => {
                                  const next = { ...prev }
                                  delete next[d.key]
                                  return next
                                })
                              }
                              className="text-[11px] text-[var(--qb-text-muted)] hover:text-[var(--qb-err-ink)] cursor-pointer shrink-0"
                            >
                              {pt('Close')}
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-[var(--qb-border)]">
                <button
                  id="btn-save-facility-settings"
                  type="submit"
                  disabled={saving}
                  className={partnerBtnPrimary}
                >
                  {saving ? (isHi ? 'सहेजा जा रहा है…' : 'Saving…') : isHi ? 'सेटिंग्स सहेजें' : 'Save settings'}
                </button>
              </div>
            </form>
          </PartnerPanel>
        </>
      )}
    </div>
  )
}

export default PartnerSettingsPage
