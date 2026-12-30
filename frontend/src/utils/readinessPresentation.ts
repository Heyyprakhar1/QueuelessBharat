import type { ReadinessCheckItem } from '../types/operations'

/**
 * Authoritative readiness check codes emitted by
 * `backend/app/services/partnership_service.py::PartnershipService.evaluate_readiness`.
 */
export type OperationalReadinessCode =
  | 'non_simulated_facility'
  | 'facility_active_not_archived'
  | 'verified_representative'
  | 'active_facility_membership'
  | 'available_real_service'
  | 'active_counter_and_assignment'

export type PublicVisibilityReadinessCode =
  | 'facility_published'
  | 'city_allowlisted'
  | 'published_service_available'

export type CanonicalReadinessCode = OperationalReadinessCode | PublicVisibilityReadinessCode

const KNOWN_READINESS_CODES: ReadonlySet<string> = new Set<CanonicalReadinessCode>([
  'non_simulated_facility',
  'facility_active_not_archived',
  'verified_representative',
  'active_facility_membership',
  'available_real_service',
  'active_counter_and_assignment',
  'facility_published',
  'city_allowlisted',
  'published_service_available',
])

export interface ReadinessRemediationLink {
  label: string
  to: string
}

export interface ReadinessPresentation {
  label: string
  detail: string
  remediation: ReadinessRemediationLink | null
  isKnownCode: boolean
}

export interface ReadinessPresentationOptions {
  isHi?: boolean
  facilityId?: string
  /** True only when the current user can access `/control/*` routes (platform ADMIN). */
  isAdmin?: boolean
  /** True when the current user can manage facility operations (`/partner/*`). */
  canManageFacility?: boolean
}

function parseKeyValue(detail: string, key: string): string | null {
  const re = new RegExp(`(?:^|[,;\\s])${key}=([^,\\s;]+)`)
  const match = detail.match(re)
  return match ? match[1] : null
}

function localizeProvenanceValue(raw: string, isHi: boolean): string {
  if (!isHi) return raw
  switch (raw) {
    case 'simulated':
      return 'सिमुलेटेड'
    case 'unverified':
      return 'असत्यापित'
    case 'official':
      return 'आधिकारिक'
    case 'verified':
      return 'सत्यापित'
    case 'manually_maintained':
      return 'मैनुअल रूप से संधारित'
    default:
      return raw
  }
}

function localizePublicationStatus(raw: string, isHi: boolean): string {
  if (!isHi) return raw
  switch (raw) {
    case 'draft':
      return 'ड्राफ़्ट'
    case 'published':
      return 'प्रकाशित'
    case 'archived':
      return 'संग्रहीत'
    default:
      return raw
  }
}

export function isKnownReadinessCode(code: string): code is CanonicalReadinessCode {
  return KNOWN_READINESS_CODES.has(code)
}

export function formatReadinessLabel(
  item: Pick<ReadinessCheckItem, 'code' | 'label'>,
  isHi = false
): string {
  if (!isHi) return item.label || item.code

  switch (item.code) {
    case 'non_simulated_facility':
      return 'गैर-सिमुलेटेड केंद्र डेटा स्रोत'
    case 'facility_active_not_archived':
      return 'केंद्र सक्रिय और असंग्रहीत'
    case 'verified_representative':
      return 'प्रशासक द्वारा सत्यापित अधिकृत प्रतिनिधि'
    case 'active_facility_membership':
      return 'कम से कम एक सक्रिय केंद्र सदस्यता'
    case 'available_real_service':
      return 'कम से कम एक उपलब्ध गैर-सिमुलेटेड सेवा'
    case 'active_counter_and_assignment':
      return 'अधिकृत ऑपरेटर नियुक्ति वाला सक्रिय काउंटर'
    case 'facility_published':
      return 'निर्देशिका में प्रकाशित केंद्र'
    case 'city_allowlisted':
      return 'सार्वजनिक अनुमत सूची में शहर'
    case 'published_service_available':
      return 'प्रकाशित उपलब्ध गैर-सिमुलेटेड सेवा'
    default:
      // Safe fallback for unknown future backend codes: preserve backend label honestly.
      return item.label || item.code
  }
}

export function formatReadinessDetail(
  code: string,
  detail: string,
  isHi = false,
  passed?: boolean
): string {
  const safeDetail = detail || ''

  switch (code) {
    case 'non_simulated_facility': {
      const prov = parseKeyValue(safeDetail, 'data_provenance')
      if (passed === false || prov === 'simulated' || /simulated records can never/i.test(safeDetail)) {
        return isHi
          ? 'सिमुलेटेड रिकॉर्ड कभी भी वास्तविक संचालन पार्टनर नहीं बन सकते।'
          : 'Simulated records can never become operational partners.'
      }
      if (prov) {
        return isHi
          ? `केंद्र स्रोत रिकॉर्ड गैर-सिमुलेटेड है (डेटा स्रोत: ${localizeProvenanceValue(prov, true)})।`
          : `Facility source record is non-simulated (data_provenance=${prov}).`
      }
      return safeDetail
    }

    case 'facility_active_not_archived': {
      if (passed === true || /active and not archived/i.test(safeDetail)) {
        return isHi
          ? 'केंद्र सक्रिय स्थिति में है और संग्रहीत नहीं है।'
          : 'Facility status is active and not archived.'
      }
      const status = parseKeyValue(safeDetail, 'status')
      const archivedRaw = parseKeyValue(safeDetail, 'is_archived')
      if (status !== null || archivedRaw !== null) {
        const archivedText =
          archivedRaw === 'True' || archivedRaw === 'true'
            ? isHi ? 'हाँ' : 'true'
            : archivedRaw === 'False' || archivedRaw === 'false'
              ? isHi ? 'नहीं' : 'false'
              : archivedRaw ?? (isHi ? 'अज्ञात' : 'unknown')
        return isHi
          ? `केंद्र सक्रिय नहीं है या संग्रहीत है (स्थिति: ${status ?? 'अज्ञात'}, संग्रहीत: ${archivedText})।`
          : safeDetail
      }
      return safeDetail
    }

    case 'verified_representative':
      if (passed === true || /verified representative record found/i.test(safeDetail)) {
        return isHi
          ? 'सत्यापित प्रतिनिधि रिकॉर्ड उपलब्ध है।'
          : 'Verified representative record found.'
      }
      return isHi
        ? 'सत्यापित साझेदारी आवेदन प्रतिनिधि आवश्यक है।'
        : 'Requires a verified partnership application representative.'

    case 'active_facility_membership':
      if (passed === true || /membership present/i.test(safeDetail)) {
        return isHi
          ? 'सक्रिय स्टाफ़ या प्रबंधक सदस्यता उपलब्ध है।'
          : 'Active staff/manager membership present.'
      }
      return isHi
        ? 'कम से कम एक सक्रिय केंद्र सदस्यता जोड़ें।'
        : 'Provision at least one active facility membership.'

    case 'available_real_service': {
      const countMatch = safeDetail.match(/^(\d+)\s+available non-simulated service\(s\)\.?$/i)
      if (countMatch) {
        const count = Number(countMatch[1])
        return isHi
          ? `${count} उपलब्ध गैर-सिमुलेटेड सेवा${count === 1 ? '' : 'एँ'}।`
          : safeDetail
      }
      if (passed === true && !/configure an active/i.test(safeDetail)) {
        return safeDetail
      }
      return isHi
        ? 'एक सक्रिय और उपलब्ध गैर-सिमुलेटेड सेवा कॉन्फ़िगर करें।'
        : 'Configure an active, available non-simulated service.'
    }

    case 'active_counter_and_assignment':
      if (passed === true || /assigned to an active facility member/i.test(safeDetail)) {
        return isHi
          ? 'एक सक्रिय काउंटर सक्रिय केंद्र सदस्य को नियुक्त है।'
          : 'Active counter assigned to an active facility member.'
      }
      return isHi
        ? 'एक सक्रिय काउंटर पर सक्रिय केंद्र सदस्य नियुक्त करें।'
        : 'Assign an active facility member to an active counter.'

    case 'facility_published': {
      const pub = parseKeyValue(safeDetail, 'publication_status')
      if (pub === 'draft') {
        return isHi
          ? 'अभी सार्वजनिक निर्देशिका में प्रकाशित नहीं है (ड्राफ़्ट)।'
          : 'Not yet published in the public directory (Draft).'
      }
      if (pub === 'archived') {
        return isHi
          ? 'सूची संग्रहीत है और सार्वजनिक निर्देशिका से छिपी है।'
          : 'Listing is archived and hidden from the public directory.'
      }
      if (pub === 'published') {
        return isHi
          ? 'सार्वजनिक निर्देशिका में प्रकाशित है।'
          : 'Published in the public directory.'
      }
      if (pub) {
        return isHi
          ? `प्रकाशन स्थिति: ${localizePublicationStatus(pub, true)}।`
          : safeDetail
      }
      return safeDetail
    }

    case 'city_allowlisted': {
      const cityCode = parseKeyValue(safeDetail, 'city_code')
      if (passed === true || /is permitted\.?$/i.test(safeDetail)) {
        return isHi
          ? cityCode
            ? `शहर कोड ${cityCode} सार्वजनिक अनुमति सूची में शामिल है।`
            : 'शहर सार्वजनिक अनुमति सूची में शामिल है।'
          : safeDetail
      }
      if (cityCode) {
        return isHi
          ? `शहर कोड ${cityCode} अभी DIRECTORY_PUBLIC_CITIES अनुमति सूची में नहीं है।`
          : safeDetail
      }
      return safeDetail
    }

    case 'published_service_available':
      if (passed === true || /at least one available service is published/i.test(safeDetail)) {
        return isHi
          ? 'कम से कम एक उपलब्ध सेवा प्रकाशित है।'
          : 'At least one available service is published.'
      }
      return isHi
        ? 'अभी कोई उपलब्ध सेवा प्रकाशित नहीं है।'
        : 'No available service is published yet.'

    default:
      // Unknown future backend code: return server detail verbatim without fabricating meaning.
      if (safeDetail) return safeDetail
      return isHi
        ? 'अतिरिक्त सर्वर जाँच (कोई विवरण उपलब्ध नहीं)।'
        : 'Additional server check (no detail provided).'
  }
}

export function getReadinessRemediationLink(
  code: string,
  options: ReadinessPresentationOptions = {}
): ReadinessRemediationLink | null {
  const { isHi = false, facilityId = '', isAdmin = false, canManageFacility = false } = options
  const facilityQuery = facilityId ? `?facility=${encodeURIComponent(facilityId)}` : ''

  switch (code) {
    case 'active_facility_membership':
      if (!canManageFacility) return null
      return {
        label: isHi ? 'स्टाफ़ खोलें' : 'Open Staff',
        to: `/partner/staff${facilityQuery}`,
      }
    case 'available_real_service':
      if (!canManageFacility) return null
      return {
        label: isHi ? 'सेवाएँ खोलें' : 'Open Services',
        to: `/partner/services${facilityQuery}`,
      }
    case 'active_counter_and_assignment':
      if (!canManageFacility) return null
      return {
        label: isHi ? 'काउंटर खोलें' : 'Open Counters',
        to: `/partner/counters${facilityQuery}`,
      }
    case 'facility_active_not_archived':
      if (!isAdmin || !facilityId) return null
      return {
        label: isHi ? 'निर्देशिका रिकॉर्ड खोलें' : 'Open Directory record',
        to: `/control/directory/facilities/${encodeURIComponent(facilityId)}`,
      }
    case 'facility_published':
      if (!isAdmin) return null
      return {
        label: isHi ? 'प्रकाशन प्रबंधित करें' : 'Open Publication',
        to: `/control/directory/publication${facilityQuery}`,
      }
    case 'published_service_available':
      if (!isAdmin || !facilityId) return null
      return {
        label: isHi ? 'केंद्र सेवाएँ खोलें' : 'Open Control Services',
        to: `/control/directory/services${facilityQuery}`,
      }
    // Handled in-page on ControlPartnershipsPage or controlled by server/env policy.
    case 'verified_representative':
    case 'non_simulated_facility':
    case 'city_allowlisted':
    default:
      return null
  }
}

export function presentReadinessCheck(
  item: ReadinessCheckItem,
  options: ReadinessPresentationOptions = {}
): ReadinessPresentation {
  const isHi = Boolean(options.isHi)
  return {
    label: formatReadinessLabel(item, isHi),
    detail: formatReadinessDetail(item.code, item.detail, isHi, item.passed),
    remediation: item.passed ? null : getReadinessRemediationLink(item.code, options),
    isKnownCode: isKnownReadinessCode(item.code),
  }
}
