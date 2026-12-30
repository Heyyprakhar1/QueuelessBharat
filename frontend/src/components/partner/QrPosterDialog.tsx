import { useMemo, useState } from 'react'
import type React from 'react'
import qrcode from 'qrcode-generator'
import { usePortalText } from '../../i18n'
import {
  buildPublicFacilityQrUrl,
  buildPublicServiceQrUrl,
  isLocalOnlyOrigin,
} from '../../utils/qrUrls'
import { Dialog } from '../ui'
import { PartnerBadge, PartnerIcon, partnerBtn, partnerBtnPrimary } from './PartnerPrimitives'

export interface QrPosterTarget {
  kind: 'facility' | 'service'
  facilityName: string
  facilitySlug: string
  facilityCity: string
  serviceId?: string
  serviceName?: string
  isSimulated: boolean
  isLiveQueueOpen: boolean
  isPublished: boolean
  isVerified: boolean
  partnershipStatus: string
  publicAppBaseUrl?: string | null
  publicAppOriginStatus?: string
  publicAppOriginWarning?: string | null
}

interface QrPosterDialogProps {
  target: QrPosterTarget | null
  onClose: () => void
}

/**
 * Pure React SVG QR renderer using qrcode-generator (zero dangerouslySetInnerHTML,
 * zero external QR APIs, CSP-safe, crisp vector print output).
 */
const QrVectorMatrix: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const { size, pathD } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()
    const count = qr.getModuleCount()
    const parts: string[] = []
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (qr.isDark(r, c)) {
          parts.push(`M${c},${r}h1v1h-1z`)
        }
      }
    }
    return { size: count, pathD: parts.join('') }
  }, [value])

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      className="w-52 h-52 sm:w-56 sm:h-56 mx-auto bg-white rounded-lg border border-neutral-200"
      shapeRendering="crispEdges"
    >
      <rect x={-2} y={-2} width={size + 4} height={size + 4} fill="#ffffff" />
      <path d={pathD} fill="#0f172a" />
    </svg>
  )
}

export const QrPosterDialog: React.FC<QrPosterDialogProps> = ({ target, onClose }) => {
  const { pt, isHi } = usePortalText()
  const [copied, setCopied] = useState(false)

  const qrData = useMemo(() => {
    if (!target) return null
    try {
      const serverBase =
        target.publicAppBaseUrl && target.publicAppBaseUrl.trim() !== ''
          ? target.publicAppBaseUrl.trim()
          : null
      const browserOrigin = typeof window !== 'undefined' ? window.location.origin : ''
      if (!serverBase && !isLocalOnlyOrigin(browserOrigin)) {
        return {
          url: null,
          error:
            target.publicAppOriginWarning ||
            'Trusted PUBLIC_APP_BASE_URL is not configured on the server. Printable QR posters are disabled until a validated HTTPS origin is configured.',
          localOnly: false,
        }
      }
      const url =
        target.kind === 'service' && target.serviceId
          ? buildPublicServiceQrUrl({
              slug: target.facilitySlug,
              serviceId: target.serviceId,
              serverBaseUrl: serverBase,
              isSimulated: target.isSimulated,
              includeEntryHint: true,
            })
          : buildPublicFacilityQrUrl({
              slug: target.facilitySlug,
              serverBaseUrl: serverBase,
              isSimulated: target.isSimulated,
              includeEntryHint: true,
            })
      return { url, error: null, localOnly: isLocalOnlyOrigin(url) }
    } catch (err) {
      return {
        url: null,
        error: err instanceof Error ? err.message : 'Unable to build QR URL',
        localOnly: true,
      }
    }
  }, [target])

  const handleCopy = async () => {
    if (!qrData?.url) return
    try {
      await navigator.clipboard.writeText(qrData.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked; plain readable URL fallback remains visible below.
    }
  }

  const isLiveParticipating =
    target != null &&
    !target.isSimulated &&
    target.isPublished &&
    target.isVerified &&
    target.partnershipStatus === 'active_partner' &&
    target.isLiveQueueOpen

  return (
    <Dialog
      isOpen={Boolean(target)}
      onClose={onClose}
      titleId="qr-poster-dialog-title"
      maxWidthClass="max-w-lg"
    >
      {target && (
        <div className="p-5 sm:p-6 space-y-4 bg-[var(--qb-surface)] max-h-[90vh] overflow-y-auto qb-qr-dialog-body">
          <div className="flex items-start justify-between gap-3 qb-no-print">
            <div>
              <h2
                id="qr-poster-dialog-title"
                className="text-[16px] font-semibold text-[var(--qb-text)]"
              >
                {target.kind === 'service'
                  ? pt('Printable Service QR Poster')
                  : pt('Printable Facility QR Poster')}
              </h2>
              <p className="text-[12.5px] text-[var(--qb-text-muted)] mt-0.5">
                {pt('Public link only — contains no credentials, tokens, or personal data.')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={pt('Close')}
              className="min-h-[36px] min-w-[36px] rounded-lg border border-[var(--qb-border)] text-[var(--qb-text-muted)] hover:text-[var(--qb-text)] cursor-pointer"
            >
              ×
            </button>
          </div>

          {qrData?.error ? (
            <div
              role="alert"
              className="p-4 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[13px]"
            >
              {qrData.error}
            </div>
          ) : (
            qrData?.url && (
              <>
                {(target.publicAppOriginWarning || qrData.localOnly) && (
                  <div
                    role="status"
                    className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12px] qb-no-print"
                  >
                    <span className="font-semibold">{pt('Origin notice:')}</span>{' '}
                    {target.publicAppOriginWarning ||
                      pt('Local-only URL: visitors on other phones cannot open localhost links.')}
                  </div>
                )}

                {/* Printable poster card */}
                <div className="qb-qr-print-root rounded-xl border-2 border-neutral-900/15 bg-white text-neutral-900 p-5 sm:p-6 text-center space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#1A5F52]">
                    QueuelessBharat
                  </div>

                  {target.isSimulated && (
                    <div className="inline-block px-3 py-1 rounded-full bg-amber-100 border border-amber-400 text-amber-900 text-[11px] font-bold">
                      {isHi
                        ? 'नमूना / परीक्षण डेटा — वास्तविक केंद्र नहीं'
                        : 'SAMPLE / TEST DATA — NOT A LIVE INSTITUTION'}
                    </div>
                  )}

                  {!target.isSimulated && !isLiveParticipating && (
                    <div className="inline-block px-3 py-1 rounded-full bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-semibold">
                      {isHi
                        ? 'केवल जानकारी व तैयारी — ऑनलाइन कतार अभी बंद है'
                        : 'INFORMATION & PREPARATION ONLY — ONLINE QUEUE NOT OPEN'}
                    </div>
                  )}

                  {isLiveParticipating && (
                    <div className="inline-block">
                      <PartnerBadge tone="ok" dot>
                        {isHi ? 'ऑनलाइन कतार उपलब्ध' : 'Online Queue Available'}
                      </PartnerBadge>
                    </div>
                  )}

                  <div>
                    <div className="text-[18px] sm:text-[20px] font-bold leading-snug text-neutral-900">
                      {target.serviceName || target.facilityName}
                    </div>
                    <div className="text-[13px] text-neutral-600 mt-0.5">
                      {target.serviceName ? `${target.facilityName} · ` : ''}
                      {target.facilityCity}
                    </div>
                  </div>

                  <div className="py-1">
                    <QrVectorMatrix
                      value={qrData.url}
                      label={
                        isHi
                          ? `${target.serviceName || target.facilityName} के लिए QR कोड`
                          : `QR code for ${target.serviceName || target.facilityName}`
                      }
                    />
                  </div>

                  <div className="space-y-1 text-[12.5px] leading-relaxed text-neutral-800">
                    <p className="font-semibold">
                      {/* i18n-ignore-next-line: bilingual printable public QR poster intentionally shows English and Hindi together */}
                      Scan with your phone camera to view details and check in
                    </p>
                    <p className="text-neutral-700" lang="hi">
                      विवरण देखने और कतार में जुड़ने के लिए फ़ोन कैमरे से स्कैन करें
                    </p>
                    <p className="text-[11px] text-neutral-600 pt-1">
                      {/* i18n-ignore-next-line: bilingual printable public QR poster intentionally shows English and Hindi together */}
                      Scanning never issues a token automatically — review details, sign in, and confirm explicitly.
                    </p>
                    <p className="text-[11px] text-neutral-600" lang="hi">
                      स्कैन करने से अपने आप टोकन नहीं बनता — विवरण देखें, साइन इन करें और पुष्टि करें।
                    </p>
                  </div>

                  <div className="pt-2 border-t border-neutral-200 space-y-1">
                    <div className="text-[10.5px] font-semibold text-neutral-500 uppercase tracking-wider">
                      Or open this address / या यह लिंक खोलें
                    </div>
                    <code className="block text-[11px] break-all font-mono bg-neutral-100 text-neutral-800 rounded px-2.5 py-1.5 select-all">
                      {qrData.url}
                    </code>
                    <p className="text-[11px] text-neutral-600 pt-1">
                      No smartphone? Please visit the counter desk for walk-in assistance. · फ़ोन नहीं है? काउंटर पर सहायता लें।
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1 qb-no-print">
                  <button type="button" onClick={() => void handleCopy()} className={partnerBtn}>
                    <span>{copied ? pt('Copied link') : pt('Copy link')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className={partnerBtnPrimary}
                  >
                    {PartnerIcon.tv('w-3.5 h-3.5')}
                    <span>{pt('Print poster')}</span>
                  </button>
                </div>
              </>
            )
          )}
        </div>
      )}
    </Dialog>
  )
}
