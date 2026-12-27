import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import {
  buildDisplayShareUrl,
  createDisplayToken,
  fetchDisplayTokens,
  isLocalOnlyDisplayUrl,
  maskDisplayShareUrl,
  revokeDisplayToken,
  rotateDisplayToken,
} from '../api/display'
import {
  formatClockTime,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnDanger,
  partnerBtnPrimary,
  partnerBtnSm,
  partnerInput,
  partnerSelect,
} from '../components/partner/PartnerPrimitives'
import { usePartner } from '../context/PartnerContext'
import type {
  DisplayMode,
  DisplayTokenInventoryResponse,
  DisplayTokenItem,
} from '../types/display'

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

function statusBadge(status: DisplayTokenItem['status']) {
  if (status === 'active') {
    return (
      <PartnerBadge tone="ok" dot>
        Active
      </PartnerBadge>
    )
  }
  if (status === 'expired') {
    return <PartnerBadge tone="warn">Expired</PartnerBadge>
  }
  return <PartnerBadge tone="err">Revoked</PartnerBadge>
}

export const PartnerDisplaysPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const { selectedFacilityId, canManageFacility, scopeLoading } = usePartner()

  const [inventory, setInventory] = useState<DisplayTokenInventoryResponse | null>(null)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ msg: string; isError: boolean } | null>(null)

  // Creation form state
  const [label, setLabel] = useState('')
  const [mode, setMode] = useState<DisplayMode>('live')
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([])
  const [expiresInDays, setExpiresInDays] = useState<number>(7)
  const [creating, setCreating] = useState(false)

  // One-time secret reveal modal / banner state (held in memory only, masked by default)
  const [oneTimeSecret, setOneTimeSecret] = useState<{
    action: 'created' | 'rotated'
    label: string
    mode: DisplayMode
    expiresAt: string
    url: string
    originWarning: string | null
  } | null>(null)
  const [secretRevealed, setSecretRevealed] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)

  // Confirmations
  const [pendingAction, setPendingAction] = useState<{
    kind: 'rotate' | 'revoke'
    item: DisplayTokenItem
  } | null>(null)
  const [revokeReason, setRevokeReason] = useState('')
  const [acting, setActing] = useState(false)

  const seqRef = useRef(0)

  useEffect(() => {
    document.title = 'Displays — Partner Portal — QueuelessBharat'
  }, [])

  // Clear one-time secrets and facility-specific form state when facility changes or unmounts.
  useEffect(() => {
    setInventory(null)
    setSelectedServiceIds([])
    setOneTimeSecret(null)
    setSecretRevealed(false)
    setCopiedUrl(false)
    setPendingAction(null)
    setNotice(null)
    setError(null)
    return () => {
      setOneTimeSecret(null)
      setSecretRevealed(false)
    }
  }, [selectedFacilityId])

  const loadInventory = useCallback(async () => {
    if (!selectedFacilityId || !canManageFacility) return
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await fetchDisplayTokens(selectedFacilityId, includeInactive)
      if (seq !== seqRef.current) return
      setInventory(res)
      // Default creation mode sensibly to the mode eligible for this facility.
      setMode((prev) => {
        if (prev === 'live' && !res.live_eligible && res.preview_eligible) return 'preview'
        if (prev === 'preview' && !res.preview_eligible && res.live_eligible) return 'live'
        return prev
      })
    } catch (err) {
      if (seq !== seqRef.current) return
      if (err instanceof ApiError) {
        setError(err.detail || err.message)
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load display credentials.')
      }
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [selectedFacilityId, canManageFacility, includeInactive])

  useEffect(() => {
    void loadInventory()
  }, [loadInventory])

  const toggleService = (serviceId: string) => {
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId) ? prev.filter((id) => id !== serviceId) : [...prev, serviceId]
    )
  }

  const handleModeChange = (nextMode: DisplayMode) => {
    setMode(nextMode)
    setSelectedServiceIds([])
  }

  const canCreateForMode =
    !!inventory &&
    inventory.active_count < inventory.max_active_tokens &&
    (mode === 'live' ? inventory.live_eligible : inventory.preview_eligible)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFacilityId || !inventory || !canCreateForMode || creating) return
    const trimmed = label.trim()
    if (!trimmed) {
      setNotice({ msg: 'Enter a clear screen label (for example, Main Lobby TV).', isError: true })
      return
    }
    setCreating(true)
    setNotice(null)
    try {
      const res = await createDisplayToken(selectedFacilityId, {
        label: trimmed,
        mode,
        allowed_service_ids: selectedServiceIds,
        expires_in_days: expiresInDays,
      })
      setOneTimeSecret({
        action: 'created',
        label: res.credential.label,
        mode: res.credential.mode,
        expiresAt: res.credential.expires_at,
        url: buildDisplayShareUrl(res.token, res.display_base_url),
        originWarning: res.display_origin_warning,
      })
      setSecretRevealed(false)
      setCopiedUrl(false)
      setLabel('')
      setSelectedServiceIds([])
      setExpiresInDays(inventory.default_expiry_days)
      setNotice({
        msg: `Created display credential for "${res.credential.label}". Copy the display link now — it cannot be viewed again.`,
        isError: false,
      })
      await loadInventory()
    } catch (err) {
      setNotice({
        msg: err instanceof ApiError ? err.detail || err.message : 'Unable to create display screen.',
        isError: true,
      })
    } finally {
      setCreating(false)
    }
  }

  const handleConfirmAction = async () => {
    if (!selectedFacilityId || !pendingAction || acting) return
    setActing(true)
    setNotice(null)
    try {
      if (pendingAction.kind === 'rotate') {
        const res = await rotateDisplayToken(selectedFacilityId, pendingAction.item.id, {
          expires_in_days: inventory?.default_expiry_days ?? 7,
        })
        setOneTimeSecret({
          action: 'rotated',
          label: res.credential.label,
          mode: res.credential.mode,
          expiresAt: res.credential.expires_at,
          url: buildDisplayShareUrl(res.token, res.display_base_url),
          originWarning: res.display_origin_warning,
        })
        setSecretRevealed(false)
        setCopiedUrl(false)
        setNotice({
          msg: `Rotated "${res.credential.label}". The previous screen link is now revoked immediately.`,
          isError: false,
        })
      } else {
        await revokeDisplayToken(
          selectedFacilityId,
          pendingAction.item.id,
          revokeReason.trim() || undefined
        )
        setNotice({
          msg: `Revoked "${pendingAction.item.label}". Any connected screen will clear its queue on the next refresh.`,
          isError: false,
        })
      }
      setPendingAction(null)
      setRevokeReason('')
      await loadInventory()
    } catch (err) {
      setNotice({
        msg:
          err instanceof ApiError
            ? err.detail || err.message
            : 'Unable to complete screen credential action.',
        isError: true,
      })
    } finally {
      setActing(false)
    }
  }

  const handleCopyUrl = async () => {
    if (!oneTimeSecret) return
    try {
      await navigator.clipboard.writeText(oneTimeSecret.url)
      setCopiedUrl(true)
    } catch {
      setNotice({
        msg: 'Clipboard copy was blocked by the browser. Select the URL field and copy it manually.',
        isError: true,
      })
    }
  }

  if (scopeLoading) {
    return (
      <PartnerPanel className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
        Checking authorized facility scope…
      </PartnerPanel>
    )
  }

  if (!canManageFacility) {
    return (
      <PartnerPanel className="p-8 max-w-[620px] mx-auto text-center space-y-3">
        <div
          data-testid="displays-unauthorized"
          className="w-10 h-10 rounded-full bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] grid place-items-center mx-auto"
        >
          {PartnerIcon.lock('w-5 h-5')}
        </div>
        <h1 className="font-display text-[18px] font-semibold text-[var(--qb-text)]">
          {pt('Manager Access Required')}
        </h1>
        <p className="text-[13px] text-[var(--qb-text-secondary)] leading-relaxed">
          {pt('Public queue display credentials can only be issued, rotated, or revoked by authorized Facility Managers and Platform Administrators.')}
        </p>
      </PartnerPanel>
    )
  }

  if (!selectedFacilityId) {
    return (
      <PartnerPanel className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
        {pt('Select an authorized facility to manage public display screens.')}
      </PartnerPanel>
    )
  }

  const modeServices = (inventory?.services || []).filter((s) =>
    mode === 'live' ? s.live_eligible : s.preview_eligible
  )

  return (
    <div className="space-y-5 min-w-0" data-testid="partner-displays-page">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-tight text-[var(--qb-text)]">
              {wc.displaysTitle}
            </h1>
            {inventory && (
              <>
                <PartnerBadge tone={inventory.live_eligible ? 'ok' : 'warn'} dot>
                  {inventory.live_eligible ? pt('Live eligible') : isHi ? 'लाइव अवरुद्ध' : 'Live blocked'}
                </PartnerBadge>
                {inventory.preview_environment_allowed && inventory.preview_eligible && (
                  <PartnerBadge tone="warn">{pt('Preview available')}</PartnerBadge>
                )}
              </>
            )}
          </div>
          <p className="text-[12.5px] text-[var(--qb-text-secondary)]">
            {isHi
              ? 'प्रतीक्षा कक्ष TV और कियोस्क के लिए केवल पढ़ने योग्य डिस्प्ले लिंक प्रबंधित करें। इन लिंक पर केवल टोकन नंबर और काउंटर नाम दिखते हैं — कोई व्यक्तिगत नागरिक डेटा नहीं।'
              : 'Manage dedicated, read-only display links for waiting-room TVs and kiosks. Display credentials show only token codes and counter labels — never personal citizen data.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadInventory()}
          disabled={loading}
          className={partnerBtn}
        >
          {PartnerIcon.refresh('w-3.5 h-3.5')}
          {pt('Refresh')}
        </button>
      </div>

      {/* Notices */}
      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          data-testid="displays-notice"
          className={`px-3.5 py-2.5 rounded-[8px] border text-[12.5px] ${
            notice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {/* One-Time Copyable Display URL Reveal */}
      {oneTimeSecret && (
        <PartnerPanel
          className="p-4 sm:p-5 border-[var(--qb-ok-line)] bg-[var(--qb-ok-bg)]/50 space-y-3"
        >
          <div data-testid="display-onetime-secret" className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-[var(--qb-text)]">
                    One-time display link {oneTimeSecret.action}: {oneTimeSecret.label}
                  </span>
                  <PartnerBadge tone={oneTimeSecret.mode === 'preview' ? 'warn' : 'ok'}>
                    {oneTimeSecret.mode === 'preview' ? 'Simulated Preview' : 'Live Display'}
                  </PartnerBadge>
                </div>
                <p className="text-[12px] text-[var(--qb-text-secondary)]">
                  Copy this link now and open it on the display device. For security, only a
                  cryptographic hash is stored and this link will never be shown again. Reloading a
                  display screen clears the in-memory credential and requires reopening this link.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOneTimeSecret(null)
                  setSecretRevealed(false)
                  setCopiedUrl(false)
                }}
                aria-label="Dismiss one-time display link"
                className={partnerBtnSm}
              >
                Dismiss
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <label htmlFor="onetime-display-url" className="sr-only">
                One-time copyable display URL
              </label>
              <input
                id="onetime-display-url"
                data-testid="onetime-display-url"
                type="text"
                readOnly
                value={secretRevealed ? oneTimeSecret.url : maskDisplayShareUrl(oneTimeSecret.url)}
                onFocus={(e) => {
                  if (secretRevealed) e.currentTarget.select()
                }}
                className={`${partnerInput} font-mono-num text-[12px] flex-1 bg-[var(--qb-surface)]`}
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="btn-toggle-display-url"
                  onClick={() => setSecretRevealed((prev) => !prev)}
                  className={partnerBtn}
                >
                  {secretRevealed ? 'Hide' : 'Reveal'}
                </button>
                <button
                  type="button"
                  data-testid="btn-copy-display-url"
                  onClick={() => void handleCopyUrl()}
                  className={partnerBtnPrimary}
                >
                  {copiedUrl ? PartnerIcon.check('w-4 h-4') : PartnerIcon.copy('w-4 h-4')}
                  {copiedUrl ? 'Copied' : 'Copy link'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              {isLocalOnlyDisplayUrl(oneTimeSecret.url) ? (
                <PartnerBadge tone="warn">Local-only link</PartnerBadge>
              ) : oneTimeSecret.url.startsWith('https://') ? (
                <PartnerBadge tone="ok">Shareable HTTPS link</PartnerBadge>
              ) : (
                <PartnerBadge tone="warn">Unencrypted HTTP link</PartnerBadge>
              )}
              <span className="text-[var(--qb-text-muted)]">
                {isLocalOnlyDisplayUrl(oneTimeSecret.url)
                  ? 'Works only on this machine — configure DISPLAY_BASE_URL with HTTPS to open on waiting-room TVs or tablets.'
                  : oneTimeSecret.originWarning ||
                    `Expires ${formatDateTime(oneTimeSecret.expiresAt)}. Uses URL fragment (#) so browsers omit it from HTTP requests and referrers.`}
              </span>
            </div>
            {!isLocalOnlyDisplayUrl(oneTimeSecret.url) && oneTimeSecret.originWarning && (
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                Expires {formatDateTime(oneTimeSecret.expiresAt)}. Uses URL fragment (
                <code>#</code>) so browsers do not send it in HTTP requests or referrers.
              </p>
            )}
            {isLocalOnlyDisplayUrl(oneTimeSecret.url) && (
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                Expires {formatDateTime(oneTimeSecret.expiresAt)}. Hidden by default to prevent
                accidental screen exposure.
              </p>
            )}
          </div>
        </PartnerPanel>
      )}

      {error && (
        <PartnerPanel className="p-5 border-[var(--qb-err-line)] bg-[var(--qb-err-bg)]/40">
          <div role="alert" className="text-[13px] text-[var(--qb-err-ink)]">
            {error}
          </div>
        </PartnerPanel>
      )}

      {/* Eligibility Status Summary */}
      {inventory && (
        <PartnerPanel className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
              {pt('Display Eligibility & Quota')}
            </h2>
            <span
              data-testid="displays-quota"
              className="font-mono-num text-[12px] font-semibold text-[var(--qb-text-secondary)]"
            >
              {isHi
                ? `${inventory.active_count} / ${inventory.max_active_tokens} सक्रिय स्क्रीन`
                : `${inventory.active_count} / ${inventory.max_active_tokens} active screens`}
            </span>
          </div>

          {!inventory.live_eligible && inventory.live_blockers.length > 0 && (
            <div
              role="status"
              data-testid="displays-live-blockers"
              className="rounded-[8px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] px-3.5 py-2.5 text-[12px] text-[var(--qb-warn-ink)] space-y-1.5"
            >
              <div className="font-semibold flex items-center gap-1.5">
                {PartnerIcon.alert('w-4 h-4 shrink-0')}
                {isHi ? 'लाइव सार्वजनिक डिस्प्ले अभी अवरुद्ध है' : 'Live public display is currently blocked'}
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {inventory.live_blockers.map((b) => (
                  <li key={b.code}>{b.message}</li>
                ))}
              </ul>
            </div>
          )}

          {inventory.live_eligible && (
            <div className="rounded-[8px] border border-[var(--qb-ok-line)] bg-[var(--qb-ok-bg)] px-3.5 py-2 text-[12px] text-[var(--qb-ok-ink)] flex items-center gap-2">
              {PartnerIcon.check('w-4 h-4 shrink-0')}
              <span>
                {isHi
                  ? 'यह केंद्र लाइव सार्वजनिक डिस्प्ले के लिए सक्रिय साझेदारी, प्रकाशन और निर्देशिका पात्रता शर्तों को पूरा करता है। हर रिफ्रेश पर पात्रता पुनः जाँची जाती है।'
                  : 'This facility meets active partnership, publication, and directory eligibility requirements for live public displays. Eligibility is revalidated on every screen refresh.'}
              </span>
            </div>
          )}
        </PartnerPanel>
      )}

      {/* Create Screen Credential */}
      {inventory && (
        <PartnerPanel className="p-4 sm:p-5 space-y-4">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
              {pt('Create Screen Credential')}
            </h2>
            <p className="text-[12px] text-[var(--qb-text-muted)]">
              {isHi
                ? `एक लॉबी स्क्रीन या कियोस्क के लिए अलग लिंक बनाएँ। डिफ़ॉल्ट वैधता ${inventory.default_expiry_days} दिन (अधिकतम ${inventory.max_expiry_days} दिन)।`
                : `Issue a dedicated link for one lobby screen or kiosk. Default expiration is ${inventory.default_expiry_days} days (maximum ${inventory.max_expiry_days} days).`}
            </p>
          </div>

          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1 md:col-span-2">
                <label
                  htmlFor="display-label-input"
                  className="block text-[12px] font-medium text-[var(--qb-text-secondary)]"
                >
                  Screen label
                </label>
                <input
                  id="display-label-input"
                  data-testid="input-display-label"
                  type="text"
                  maxLength={120}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g., Main Lobby TV or OPD Waiting Room"
                  className={partnerInput}
                  required
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="display-expiry-select"
                  className="block text-[12px] font-medium text-[var(--qb-text-secondary)]"
                >
                  Validity
                </label>
                <select
                  id="display-expiry-select"
                  data-testid="select-display-expiry"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  className={`${partnerSelect} w-full min-h-[38px]`}
                >
                  <option value={1}>1 day</option>
                  <option value={7}>7 days (recommended)</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days (maximum)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-[var(--qb-text-secondary)]">
                Display mode
              </span>
              <div className="flex flex-wrap gap-2">
                <label
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-[8px] border text-[12.5px] cursor-pointer ${
                    mode === 'live'
                      ? 'border-[var(--qb-ok-line)] bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] font-semibold'
                      : 'border-[var(--qb-border)] bg-[var(--qb-surface)] text-[var(--qb-text-secondary)]'
                  } ${!inventory.live_eligible ? 'opacity-60' : ''}`}
                >
                  <input
                    type="radio"
                    name="display-mode"
                    data-testid="radio-mode-live"
                    value="live"
                    checked={mode === 'live'}
                    onChange={() => handleModeChange('live')}
                  />
                  Live queue display
                </label>

                {inventory.preview_environment_allowed && (
                  <label
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-[8px] border text-[12.5px] cursor-pointer ${
                      mode === 'preview'
                        ? 'border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] font-semibold'
                        : 'border-[var(--qb-border)] bg-[var(--qb-surface)] text-[var(--qb-text-secondary)]'
                    } ${!inventory.preview_eligible ? 'opacity-60' : ''}`}
                  >
                    <input
                      type="radio"
                      name="display-mode"
                      data-testid="radio-mode-preview"
                      value="preview"
                      checked={mode === 'preview'}
                      onChange={() => handleModeChange('preview')}
                    />
                    Simulated preview (dev/test only)
                  </label>
                )}
              </div>
              {mode === 'preview' && !inventory.preview_eligible && inventory.preview_blockers[0] && (
                <p className="text-[11.5px] text-[var(--qb-warn-ink)]">
                  {inventory.preview_blockers[0].message}
                </p>
              )}
              {mode === 'live' && !inventory.live_eligible && (
                <p className="text-[11.5px] text-[var(--qb-warn-ink)]">
                  Resolve the live eligibility blockers above before creating a live screen.
                </p>
              )}
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-[12px] font-medium text-[var(--qb-text-secondary)]">
                Services shown on this screen (optional)
              </legend>
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                Leave all unchecked to display every eligible service in this facility.
              </p>
              {modeServices.length === 0 ? (
                <p className="text-[12px] text-[var(--qb-text-muted)] italic">
                  No eligible {mode === 'preview' ? 'simulated preview' : 'live'} services available
                  for this facility yet.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {modeServices.map((svc) => {
                    const checked = selectedServiceIds.includes(svc.id)
                    return (
                      <label
                        key={svc.id}
                        className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] border text-[12px] cursor-pointer ${
                          checked
                            ? 'border-[var(--qb-ok-line)] bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] font-medium'
                            : 'border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/50 text-[var(--qb-text-secondary)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleService(svc.id)}
                        />
                        {svc.name}
                      </label>
                    )
                  })}
                </div>
              )}
            </fieldset>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                data-testid="btn-create-display"
                disabled={!canCreateForMode || creating}
                className={partnerBtnPrimary}
              >
                {PartnerIcon.plus('w-4 h-4')}
                {creating ? 'Creating…' : 'Create display link'}
              </button>
              {inventory.active_count >= inventory.max_active_tokens && (
                <span className="text-[12px] text-[var(--qb-warn-ink)]">
                  Active limit reached ({inventory.max_active_tokens}). Revoke or rotate a screen
                  first.
                </span>
              )}
            </div>
          </form>
        </PartnerPanel>
      )}

      {/* Confirmation Dialog for Rotation / Revocation */}
      {pendingAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="display-confirm-title"
          className="fixed inset-0 z-50 bg-[#0A0E11]/60 grid place-items-center p-4"
        >
          <div className="w-full max-w-[440px] rounded-[12px] bg-[var(--qb-surface)] border border-[var(--qb-border-strong)] p-5 shadow-xl space-y-4">
            <h3
              id="display-confirm-title"
              className="font-display text-[17px] font-semibold text-[var(--qb-text)]"
            >
              {pendingAction.kind === 'rotate'
                ? `Rotate "${pendingAction.item.label}"?`
                : `Revoke "${pendingAction.item.label}"?`}
            </h3>
            <p className="text-[13px] text-[var(--qb-text-secondary)] leading-relaxed">
              {pendingAction.kind === 'rotate'
                ? 'The current display link will stop working immediately and a new one-time link will be issued. Reopen the new link on the screen device.'
                : 'This screen link will be permanently disabled. Any connected TV or tablet will clear its queue data on the next refresh.'}
            </p>
            {pendingAction.kind === 'revoke' && (
              <div className="space-y-1">
                <label
                  htmlFor="revoke-reason-input"
                  className="block text-[12px] font-medium text-[var(--qb-text-secondary)]"
                >
                  Reason (optional)
                </label>
                <input
                  id="revoke-reason-input"
                  type="text"
                  maxLength={255}
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="e.g., Screen replaced or link shared unintentionally"
                  className={partnerInput}
                />
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={acting}
                onClick={() => {
                  setPendingAction(null)
                  setRevokeReason('')
                }}
                className={partnerBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="btn-confirm-display-action"
                disabled={acting}
                onClick={() => void handleConfirmAction()}
                className={pendingAction.kind === 'revoke' ? partnerBtnDanger : partnerBtnPrimary}
              >
                {acting
                  ? 'Working…'
                  : pendingAction.kind === 'rotate'
                    ? 'Rotate & issue new link'
                    : 'Revoke credential'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen Inventory */}
      <PartnerPanel className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">Screen Inventory</h2>
            <p className="text-[12px] text-[var(--qb-text-muted)]">
              Issued display links cannot be viewed again after creation. Rotate any screen whose
              link needs replacement.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-[12px] text-[var(--qb-text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            Show expired &amp; revoked
          </label>
        </div>

        {loading && !inventory ? (
          <div className="py-8 text-center text-[13px] text-[var(--qb-text-muted)]">
            Loading display screens…
          </div>
        ) : !inventory || inventory.items.length === 0 ? (
          <div
            data-testid="displays-empty"
            className="py-8 text-center text-[13px] text-[var(--qb-text-muted)] border border-dashed border-[var(--qb-border)] rounded-[8px]"
          >
            No {includeInactive ? '' : 'active '}display credentials issued for this facility yet.
          </div>
        ) : (
          <div className="space-y-2.5" data-testid="displays-inventory-list">
            {inventory.items.map((item) => (
              <article
                key={item.id}
                data-testid={`display-item-${item.label}`}
                className="p-3.5 rounded-[9px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/35 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                      {item.label}
                    </span>
                    <PartnerBadge tone={item.mode === 'preview' ? 'warn' : 'info'}>
                      {item.mode === 'preview' ? 'Preview · Simulated' : 'Live'}
                    </PartnerBadge>
                    {statusBadge(item.status)}
                  </div>
                  <div className="text-[12px] text-[var(--qb-text-secondary)]">
                    Services:{' '}
                    {item.allowed_service_names.length > 0
                      ? item.allowed_service_names.join(', ')
                      : 'All eligible facility services'}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[var(--qb-text-muted)] font-mono-num">
                    <span>Expires: {formatDateTime(item.expires_at)}</span>
                    <span>
                      Last seen:{' '}
                      {item.last_seen_at
                        ? `${formatDateTime(item.last_seen_at)} (${formatClockTime(item.last_seen_at)})`
                        : 'Never'}
                    </span>
                    {item.revoked_at && <span>Revoked: {formatDateTime(item.revoked_at)}</span>}
                  </div>
                </div>

                {item.status === 'active' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`btn-rotate-${item.label}`}
                      onClick={() => setPendingAction({ kind: 'rotate', item })}
                      className={partnerBtnSm}
                    >
                      {PartnerIcon.swap('w-3.5 h-3.5')}
                      Rotate
                    </button>
                    <button
                      type="button"
                      data-testid={`btn-revoke-${item.label}`}
                      onClick={() => setPendingAction({ kind: 'revoke', item })}
                      className={`${partnerBtnSm} border-[var(--qb-err-line)] text-[var(--qb-err-ink)] hover:bg-[var(--qb-err-bg)]`}
                    >
                      Revoke
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </PartnerPanel>
    </div>
  )
}

export default PartnerDisplaysPage
