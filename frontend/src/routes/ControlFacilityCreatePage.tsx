import type React from 'react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createAdminFacility } from '../api/adminDirectory'
import {
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  Panel,
} from '../components/control/ControlPrimitives'
import { Dialog } from '../components/ui'
import { useControlToast } from '../context/ControlToastContext'
import { usePortalText } from '../i18n'
import type { DataProvenance, FacilityOwnership, LocationCategory } from '../types/directory'

const CATEGORIES: LocationCategory[] = [
  'government_office',
  'hospital',
  'rto',
  'municipal_service_centre',
  'university',
  'college',
  'diagnostic_centre',
  'bank',
  'public_service_centre',
]

export const ControlFacilityCreatePage: React.FC = () => {
  const navigate = useNavigate()
  const { notify } = useControlToast()
  const { pt, isHi } = usePortalText()

  const [name, setName] = useState('')
  const [category, setCategory] = useState<LocationCategory>('government_office')
  const [ownership, setOwnership] = useState<FacilityOwnership>('unknown')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [stateName, setStateName] = useState('')
  const [provenance, setProvenance] = useState<DataProvenance>('unverified')
  const [sourceTitle, setSourceTitle] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [note, setNote] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [slug, setSlug] = useState('')
  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [websiteUrl, setWebsiteUrl] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')

  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)

  useEffect(() => {
    document.title = isHi
      ? 'नया केंद्र जोड़ें — कंट्रोल सेंटर — QueuelessBharat'
      : 'Create Facility — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  const mark = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v)
    setDirty(true)
  }

  const validate = (): boolean => {
    const errs: Record<string, string> = {}
    if (!name.trim()) errs.name = 'Facility name is required.'
    if (!address.trim()) errs.address = 'Street address is required.'
    if (!city.trim()) errs.city = 'City is required.'
    if (!stateName.trim()) errs.state = 'State is required.'
    if (slug.trim() && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) {
      errs.slug = 'Use lowercase letters, digits, and single hyphens.'
    }
    if (sourceUrl.trim() && !/^https?:\/\/\S+/.test(sourceUrl.trim())) {
      errs.source_url = 'URL must start with http:// or https://'
    }
    if (websiteUrl.trim() && !/^https?:\/\/\S+/.test(websiteUrl.trim())) {
      errs.website_url = 'URL must start with http:// or https://'
    }
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setServerError(null)
    if (!validate()) return

    setSubmitting(true)
    try {
      const created = await createAdminFacility({
        name: name.trim(),
        slug: slug.trim() || null,
        category,
        ownership_type: ownership,
        address: address.trim(),
        city: city.trim(),
        state: stateName.trim(),
        timezone: timezone.trim() || 'Asia/Kolkata',
        data_provenance: provenance,
        source_title: sourceTitle.trim() || null,
        source_url: sourceUrl.trim() || null,
        website_url: websiteUrl.trim() || null,
        contact_phone: contactPhone.trim() || null,
        contact_email: contactEmail.trim() || null,
        note: note.trim() || null,
      })
      setDirty(false)
      notify(isHi ? `ड्राफ़्ट "${created.name}" सहेजा गया।` : `Saved draft "${created.name}".`)
      navigate(`/control/directory/facilities/${encodeURIComponent(created.id)}`, {
        state: { justCreated: true },
      })
    } catch (err) {
      setServerError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'केंद्र ड्राफ़्ट सहेजा नहीं जा सका'
            : 'Unable to save facility draft'
      )
    } finally {
      setSubmitting(false)
    }
  }

  const onCancelClick = () => {
    if (dirty) setConfirmDiscardOpen(true)
    else navigate('/control/directory/facilities')
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {pt('Create facility')}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {isHi
              ? 'नए केंद्र सत्यापन की प्रतीक्षा में ड्राफ़्ट के रूप में शुरू होते हैं। निर्माण से प्रकाशन या साझेदारी स्वतः सक्रिय नहीं होती।'
              : 'New facilities start as drafts awaiting verification. Creation never publishes or activates partnerships.'}
          </p>
        </div>
        <Link to="/control/directory/facilities" className={ctrlBtn}>
          {pt('Back to directory')}
        </Link>
      </div>

      <form onSubmit={(e) => void onSubmit(e)} noValidate>
        <Panel>
          {serverError && (
            <div
              role="alert"
              className="mx-5 mt-5 p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[13px]"
            >
              {serverError}
            </div>
          )}

          <div className="p-5 border-b border-[var(--qb-border)] space-y-3.5">
            <div>
              <h2 className="text-sm font-semibold">{isHi ? 'मूल विवरण' : 'Basic Identity'}</h2>
              <p className="text-xs text-[var(--qb-text-muted)]">
                {isHi ? 'नागरिकों और समीक्षकों को दिखाया जाने वाला नाम और श्रेणी।' : 'Name and classification shown to citizens and reviewers.'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="md:col-span-2 space-y-1">
                <label htmlFor="cf-name" className="block text-[12.5px] font-semibold">
                  {isHi ? 'केंद्र का नाम *' : 'Facility name *'}
                </label>
                <input
                  id="cf-name"
                  value={name}
                  aria-invalid={Boolean(errors.name)}
                  onChange={(e) => mark(setName)(e.target.value)}
                  placeholder={
                    isHi ? 'उदा. जिला नागरिक सेवा केंद्र' : 'e.g. District Civic Service Center'
                  }
                  className={`${ctrlInput} ${errors.name ? '!border-[var(--qb-err-ink)]' : ''}`}
                />
                {errors.name && (
                  <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.name}</p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-category" className="block text-[12.5px] font-semibold">
                  {isHi ? 'श्रेणी *' : 'Category *'}
                </label>
                <select
                  id="cf-category"
                  value={category}
                  onChange={(e) => mark(setCategory)(e.target.value as LocationCategory)}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {formatLabel(c)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-ownership" className="block text-[12.5px] font-semibold">
                  {isHi ? 'स्वामित्व प्रकार *' : 'Ownership type *'}
                </label>
                <select
                  id="cf-ownership"
                  value={ownership}
                  onChange={(e) => mark(setOwnership)(e.target.value as FacilityOwnership)}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  <option value="unknown">{pt('Unknown')}</option>
                  <option value="government">{pt('Government')}</option>
                  <option value="private">{pt('Private')}</option>
                  <option value="ppp">{pt('PPP')}</option>
                </select>
              </div>
            </div>
          </div>

          <div className="p-5 border-b border-[var(--qb-border)] space-y-3.5">
            <div>
              <h2 className="text-sm font-semibold">{isHi ? 'स्थान व पता' : 'Location & Address'}</h2>
              <p className="text-xs text-[var(--qb-text-muted)]">
                {isHi ? 'किसी भी कॉन्फ़िगर शहर या राज्य में भौतिक पता।' : 'Physical location in any configured city or state.'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="md:col-span-2 space-y-1">
                <label htmlFor="cf-address" className="block text-[12.5px] font-semibold">
                  {isHi ? 'सड़क पता *' : 'Street address *'}
                </label>
                <input
                  id="cf-address"
                  value={address}
                  aria-invalid={Boolean(errors.address)}
                  onChange={(e) => mark(setAddress)(e.target.value)}
                  placeholder={isHi ? 'भवन, सड़क, क्षेत्र' : 'Building, road, locality'}
                  className={`${ctrlInput} ${errors.address ? '!border-[var(--qb-err-ink)]' : ''}`}
                />
                {errors.address && (
                  <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.address}</p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-city" className="block text-[12.5px] font-semibold">
                  {isHi ? 'शहर *' : 'City *'}
                </label>
                <input
                  id="cf-city"
                  value={city}
                  aria-invalid={Boolean(errors.city)}
                  onChange={(e) => mark(setCity)(e.target.value)}
                  placeholder={isHi ? 'शहर का नाम' : 'City name'}
                  className={`${ctrlInput} ${errors.city ? '!border-[var(--qb-err-ink)]' : ''}`}
                />
                {errors.city && (
                  <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.city}</p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-state" className="block text-[12.5px] font-semibold">
                  {isHi ? 'राज्य *' : 'State *'}
                </label>
                <input
                  id="cf-state"
                  value={stateName}
                  aria-invalid={Boolean(errors.state)}
                  onChange={(e) => mark(setStateName)(e.target.value)}
                  placeholder={
                    isHi ? 'राज्य या केंद्र शासित प्रदेश' : 'State or union territory'
                  }
                  className={`${ctrlInput} ${errors.state ? '!border-[var(--qb-err-ink)]' : ''}`}
                />
                {errors.state && (
                  <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.state}</p>
                )}
              </div>
            </div>
          </div>

          <div className="p-5 border-b border-[var(--qb-border)] space-y-3.5">
            <div>
              <h2 className="text-sm font-semibold">
                {isHi ? 'स्रोत व उत्पत्ति' : 'Source & Provenance'}
              </h2>
              <p className="text-xs text-[var(--qb-text-muted)]">
                {isHi
                  ? 'इस सूची का समर्थन करने वाला आधिकारिक संदर्भ संलग्न करें।'
                  : 'Attach the official reference supporting this listing.'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label htmlFor="cf-source-title" className="block text-[12.5px] font-semibold">
                  {isHi ? 'स्रोत शीर्षक' : 'Source title'}
                </label>
                <input
                  id="cf-source-title"
                  value={sourceTitle}
                  onChange={(e) => mark(setSourceTitle)(e.target.value)}
                  placeholder={isHi ? 'आधिकारिक सूचना या निर्देशिका' : 'Official notice or directory'}
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-source-url" className="block text-[12.5px] font-semibold">
                  {isHi ? 'स्रोत URL' : 'Source URL'}
                </label>
                <input
                  id="cf-source-url"
                  value={sourceUrl}
                  aria-invalid={Boolean(errors.source_url)}
                  onChange={(e) => mark(setSourceUrl)(e.target.value)}
                  placeholder="https://..."
                  className={`${ctrlInput} ${errors.source_url ? '!border-[var(--qb-err-ink)]' : ''}`}
                />
                {errors.source_url && (
                  <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.source_url}</p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-provenance" className="block text-[12.5px] font-semibold">
                  {isHi ? 'जानकारी का स्रोत' : 'Information origin'}
                </label>
                <select
                  id="cf-provenance"
                  value={provenance}
                  onChange={(e) => mark(setProvenance)(e.target.value as DataProvenance)}
                  className={`${ctrlSelect} w-full h-[38px]`}
                >
                  <option value="unverified">{pt('Unverified')}</option>
                  <option value="manually_maintained">{pt('Manually maintained')}</option>
                  <option value="verified_source">{pt('Verified source')}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="cf-note" className="block text-[12.5px] font-semibold">
                  {isHi ? 'ऑडिट इतिहास के लिए टिप्पणी' : 'Note for audit history'}
                </label>
                <input
                  id="cf-note"
                  value={note}
                  onChange={(e) => mark(setNote)(e.target.value)}
                  placeholder={isHi ? 'समीक्षकों के लिए संदर्भ' : 'Context for reviewers'}
                  className={ctrlInput}
                />
              </div>
            </div>
          </div>

          <div className="p-5 space-y-3.5">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--qb-accent)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded"
            >
              <span className={`transition-transform ${showAdvanced ? 'rotate-90' : ''}`}>
                {CtrlIcon.chevronRight()}
              </span>
              <span>{isHi ? 'अतिरिक्त वैकल्पिक विवरण' : 'Advanced optional details'}</span>
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label htmlFor="cf-slug" className="block text-[12.5px] font-semibold">
                    {isHi ? 'कस्टम URL स्लग' : 'Custom URL slug'}
                  </label>
                  <input
                    id="cf-slug"
                    value={slug}
                    aria-invalid={Boolean(errors.slug)}
                    onChange={(e) => mark(setSlug)(e.target.value)}
                    placeholder="auto-generated-from-name"
                    className={`${ctrlInput} font-mono-num ${errors.slug ? '!border-[var(--qb-err-ink)]' : ''}`}
                  />
                  {errors.slug && (
                    <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.slug}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor="cf-tz" className="block text-[12.5px] font-semibold">
                    {pt('Timezone')}
                  </label>
                  <input
                    id="cf-tz"
                    value={timezone}
                    onChange={(e) => mark(setTimezone)(e.target.value)}
                    className={`${ctrlInput} font-mono-num`}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="cf-web" className="block text-[12.5px] font-semibold">
                    {isHi ? 'आधिकारिक वेबसाइट' : 'Official website'}
                  </label>
                  <input
                    id="cf-web"
                    value={websiteUrl}
                    aria-invalid={Boolean(errors.website_url)}
                    onChange={(e) => mark(setWebsiteUrl)(e.target.value)}
                    placeholder="https://..."
                    className={`${ctrlInput} ${errors.website_url ? '!border-[var(--qb-err-ink)]' : ''}`}
                  />
                  {errors.website_url && (
                    <p className="text-[11.5px] text-[var(--qb-err-ink)]">{errors.website_url}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor="cf-phone" className="block text-[12.5px] font-semibold">
                    {isHi ? 'संपर्क फ़ोन' : 'Contact phone'}
                  </label>
                  <input
                    id="cf-phone"
                    value={contactPhone}
                    onChange={(e) => mark(setContactPhone)(e.target.value)}
                    placeholder="+91-..."
                    className={ctrlInput}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="cf-email" className="block text-[12.5px] font-semibold">
                    {isHi ? 'संपर्क ईमेल' : 'Contact email'}
                  </label>
                  <input
                    id="cf-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => mark(setContactEmail)(e.target.value)}
                    placeholder="office@example.org"
                    className={ctrlInput}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 z-10 px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface)]/95 backdrop-blur-sm rounded-b-[10px] flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--qb-text-muted)]">
              {dirty ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#B87B18]" aria-hidden="true" />
                  {isHi ? 'असहेजे गए बदलाव' : 'Unsaved changes'}
                </span>
              ) : (
                <span>
                  {isHi ? (
                    <>
                      प्रारंभिक स्थिति:{' '}
                      <strong className="text-[var(--qb-text)]">ड्राफ़्ट · असत्यापित · गैर-पार्टनर</strong>
                    </>
                  ) : (
                    <>
                      Starts as{' '}
                      <strong className="text-[var(--qb-text)]">Draft · Unverified · Unpartnered</strong>
                    </>
                  )}
                </span>
              )}
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={onCancelClick} className={ctrlBtn}>
                {pt('Cancel')}
              </button>
              <button type="submit" disabled={submitting} className={ctrlBtnPrimary}>
                {submitting
                  ? isHi ? 'सहेजा जा रहा है…' : 'Saving…'
                  : isHi ? 'ड्राफ़्ट के रूप में सहेजें' : 'Save as draft'}
              </button>
            </div>
          </div>
        </Panel>
      </form>

      <Dialog
        isOpen={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        titleId="discard-create-title"
        maxWidthClass="max-w-sm"
      >
        <div className="p-5 space-y-4 bg-[var(--qb-surface)]">
          <h2 id="discard-create-title" className="text-[15px] font-semibold">
            {isHi ? 'असहेजा गया ड्राफ़्ट छोड़ दें?' : 'Discard unsaved draft?'}
          </h2>
          <p className="text-[13px] text-[var(--qb-text-secondary)]">
            {isHi
              ? 'केंद्र बनाएँ फ़ॉर्म में दर्ज आपके बदलाव खो जाएँगे।'
              : 'Changes you entered in the Create Facility form will be lost.'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmDiscardOpen(false)} className={ctrlBtn}>
              {isHi ? 'संपादन जारी रखें' : 'Keep editing'}
            </button>
            <button
              type="button"
              onClick={() => {
                setDirty(false)
                setConfirmDiscardOpen(false)
                navigate('/control/directory/facilities')
              }}
              className={ctrlBtnPrimary}
            >
              {isHi ? 'बदलाव छोड़ें' : 'Discard'}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

export default ControlFacilityCreatePage
