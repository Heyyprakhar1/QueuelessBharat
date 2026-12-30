import type React from 'react'
import { useEffect, useState } from 'react'
import { setAdminFacilityPublication } from '../../api/adminDirectory'
import { useControlToast } from '../../context/ControlToastContext'
import { usePortalText } from '../../i18n'
import type { AdminFacility } from '../../types/adminDirectory'
import type { PublicationStatus } from '../../types/directory'
import { Dialog } from '../ui'
import {
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  PublicationBadge,
  VerificationBadge,
} from './ControlPrimitives'

interface PublicationModalProps {
  facility: AdminFacility | null
  onClose: () => void
  onUpdated: (updated: AdminFacility) => void
}

export const PublicationModal: React.FC<PublicationModalProps> = ({
  facility,
  onClose,
  onUpdated,
}) => {
  const { notify } = useControlToast()
  const { pt, isHi } = usePortalText()
  const [target, setTarget] = useState<PublicationStatus>('draft')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (facility) {
      const pub = facility.publication_status
      setTarget(pub === 'published' || pub === 'archived' ? pub : 'published')
      setNote('')
      setError(null)
    }
  }, [facility])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!facility) return
    setSaving(true)
    setError(null)
    try {
      const updated = await setAdminFacilityPublication(facility.id, {
        publication_status: target,
        note: note.trim() || null,
      })
      notify(
        isHi
          ? `"${updated.name}" को ${formatLabel(updated.publication_status)} पर अपडेट किया गया।`
          : `Updated "${updated.name}" to ${formatLabel(updated.publication_status)}.`
      )
      onUpdated(updated)
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'प्रकाशन स्थिति अपडेट नहीं हो सकी'
            : 'Unable to update publication status'
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      isOpen={Boolean(facility)}
      onClose={onClose}
      titleId="pub-modal-title"
      maxWidthClass="max-w-lg"
    >
      {facility && (
        <form onSubmit={(e) => void submit(e)}>
          <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2 bg-[var(--qb-surface)]">
            <h2 id="pub-modal-title" className="text-[15px] font-semibold text-[var(--qb-text)] truncate">
              {pt('Publication')} — {facility.name}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={pt('Close dialog')}
              className="w-8 h-8 rounded-md border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
            >
              {CtrlIcon.x('w-4 h-4')}
            </button>
          </div>

          <div className="p-5 space-y-4 bg-[var(--qb-surface)] text-[13px]">
            <div className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] flex items-start gap-2.5 text-[12.5px] leading-snug">
              <span className="mt-0.5 shrink-0">{CtrlIcon.alert('w-4 h-4')}</span>
              <span>
                {isHi ? 'प्रकाशन से यह सूची नागरिकों को दिखाई देने लगेगी।' : 'Publishing makes this listing visible to citizens.'}{' '}
                <strong>{pt('Online queues remain unavailable')}</strong>{' '}
                {isHi
                  ? `जब तक साझेदारी स्थिति ${pt(formatLabel(facility.partnership_status))} है।`
                  : `while partnership status is ${formatLabel(facility.partnership_status)}.`}
              </span>
            </div>

            {facility.data_provenance === 'simulated' && (
              <div
                role="status"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[12px] leading-snug"
              >
                <strong>{pt('Simulated fixture restriction:')}</strong>{' '}
                {pt('Simulated records cannot be published as real-world public listings in staging or production and can never be activated as operational partnerships.')}
              </div>
            )}

            {facility.data_provenance !== 'simulated' &&
              facility.verification_status !== 'verified' && (
                <div
                  role="status"
                  className="p-3 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12px] leading-snug"
                >
                  <strong>{pt('Unverified listing notice:')}</strong>{' '}
                  {isHi
                    ? `इस केंद्र की सत्यापन स्थिति ${formatLabel(facility.verification_status)} है। प्रकाशन के लिए सर्वर-स्तरीय सत्यापन आवश्यक है।`
                    : `This facility's directory verification status is ${formatLabel(facility.verification_status)}. Publishing requires passing server-side verification checks and never implies operational partnership.`}
                </div>
              )}

            <dl className="grid grid-cols-[140px_1fr] gap-y-2 gap-x-3 text-[13px]">
              <dt className="text-[var(--qb-text-muted)]">{pt('Current visibility')}</dt>
              <dd>
                <PublicationBadge status={facility.publication_status} isArchived={facility.is_archived} />
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Verification')}</dt>
              <dd>
                <VerificationBadge status={facility.verification_status} />
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Source readiness')}</dt>
              <dd className="text-[var(--qb-text-secondary)]">
                {facility.source_title && facility.source_url
                  ? isHi
                    ? 'स्रोत शीर्षक व URL संलग्न हैं'
                    : 'Source title & URL attached'
                  : isHi
                    ? 'स्रोत शीर्षक या URL अनुपलब्ध है'
                    : 'Source title or URL missing'}
              </dd>
            </dl>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
              >
                {error}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="pub-target-select" className="block text-[12.5px] font-semibold">
                {pt('New visibility')}
              </label>
              <select
                id="pub-target-select"
                value={target}
                onChange={(e) => setTarget(e.target.value as PublicationStatus)}
                className={`${ctrlSelect} w-full h-[38px]`}
              >
                <option value="draft">{pt('Draft — hidden from public directory')}</option>
                <option value="published">{pt('Published — visible info listing')}</option>
                <option value="archived">{pt('Archived — non-destructively hidden')}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="pub-note-input" className="block text-[12.5px] font-semibold">
                {pt('Note for audit log')}
              </label>
              <input
                id="pub-note-input"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={pt('Reason for publication state change')}
                className={ctrlInput}
              />
            </div>
          </div>

          <div className="px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/50 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={saving} className={ctrlBtn}>
              {pt('Cancel')}
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                (target === 'published' &&
                  (facility.data_provenance === 'simulated' ||
                    facility.verification_status !== 'verified'))
              }
              className={ctrlBtnPrimary}
            >
              {saving
                ? isHi ? 'अपडेट हो रहा है…' : 'Updating…'
                : isHi ? 'अपडेट की पुष्टि करें' : 'Confirm update'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
