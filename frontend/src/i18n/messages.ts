import { ApiError } from '../api/client'
import type { Language } from './types'

export type EnumDomain =
  | 'availability'
  | 'queue_status'
  | 'operational_status'
  | 'location_status'
  | 'counter_status'
  | 'verification'
  | 'checklist_verification'
  | 'provenance'
  | 'publication'
  | 'partnership'
  | 'ownership'
  | 'category'
  | 'confidence'
  | 'role'
  | 'facility_role'

/**
 * Presentation labels aligned strictly to canonical backend enums
 * (`backend/app/domain/enums.py`). API payloads & stored values are never altered.
 */
const ENUM_LABELS: Record<EnumDomain, Record<string, { en: string; hi: string }>> = {
  availability: {
    AVAILABLE: { en: 'Available', hi: 'उपलब्ध' },
    TEMPORARILY_UNAVAILABLE: {
      en: 'Temporarily unavailable',
      hi: 'अस्थायी रूप से अनुपलब्ध',
    },
    PAUSED: { en: 'Paused', hi: 'रुका हुआ' },
    DISCONTINUED: { en: 'Discontinued', hi: 'बंद की गई' },
    UNKNOWN: { en: 'Unknown', hi: 'अज्ञात' },
  },
  queue_status: {
    WAITING: { en: 'Waiting', hi: 'प्रतीक्षा में' },
    CALLED: { en: 'Called', hi: 'बुलाया गया' },
    IN_SERVICE: { en: 'In service', hi: 'सेवा में' },
    COMPLETED: { en: 'Completed', hi: 'पूर्ण' },
    CANCELLED: { en: 'Cancelled', hi: 'रद्द' },
    NO_SHOW: { en: 'No-show', hi: 'अनुपस्थित' },
  },
  operational_status: {
    IMMEDIATE_SERVICE_AVAILABLE: {
      en: 'Immediate service available',
      hi: 'तुरंत सेवा उपलब्ध',
    },
    ALL_COUNTERS_OCCUPIED: {
      en: 'All counters occupied',
      hi: 'सभी काउंटर व्यस्त',
    },
    COUNTER_AVAILABILITY_UNVERIFIED: {
      en: 'Counter availability unverified',
      hi: 'काउंटर उपलब्धता अपुष्ट',
    },
    QUEUE_ACTIVE: { en: 'Queue active', hi: 'कतार चालू है' },
    COUNTERS_HALTED: { en: 'Counters halted', hi: 'काउंटर रुके हुए हैं' },
    CALLED: { en: 'Called', hi: 'बुलाया गया' },
    IN_SERVICE: { en: 'In service', hi: 'सेवा जारी' },
    COMPLETED: { en: 'Completed', hi: 'पूर्ण' },
    CANCELLED: { en: 'Cancelled', hi: 'रद्द' },
    NO_SHOW: { en: 'No-show', hi: 'अनुपस्थित' },
  },
  location_status: {
    ACTIVE: { en: 'Active', hi: 'सक्रिय' },
    OPEN: { en: 'Open', hi: 'खुला है' },
    OPERATIONAL: { en: 'Operational', hi: 'चालू' },
    PAUSED: { en: 'Paused', hi: 'रुका हुआ' },
    LIMITED: { en: 'Limited', hi: 'सीमित' },
    MAINTENANCE: { en: 'Maintenance', hi: 'रखरखाव' },
    CLOSED: { en: 'Closed', hi: 'बंद' },
    INACTIVE: { en: 'Inactive', hi: 'निष्क्रिय' },
  },
  counter_status: {
    ACTIVE: { en: 'Active', hi: 'सक्रिय' },
    PAUSED: { en: 'Paused', hi: 'रुका हुआ' },
    MAINTENANCE: { en: 'Maintenance', hi: 'रखरखाव' },
    INACTIVE: { en: 'Inactive', hi: 'निष्क्रिय' },
  },
  verification: {
    VERIFIED: { en: 'Verified source', hi: 'सत्यापित स्रोत' },
    VERIFIED_SOURCE: { en: 'Verified source', hi: 'सत्यापित स्रोत' },
    IN_REVIEW: { en: 'In review', hi: 'समीक्षा में' },
    NEEDS_REVERIFICATION: { en: 'Needs review', hi: 'पुनः समीक्षा आवश्यक' },
    REJECTED: { en: 'Rejected', hi: 'अस्वीकृत' },
    UNVERIFIED: { en: 'Unverified', hi: 'असत्यापित' },
  },
  checklist_verification: {
    VERIFIED: { en: 'Official source verified', hi: 'आधिकारिक स्रोत से सत्यापित' },
    PARTIALLY_VERIFIED: {
      en: 'Partially verified',
      hi: 'आंशिक सत्यापित',
    },
    UNVERIFIED: { en: 'Unverified', hi: 'असत्यापित' },
  },
  provenance: {
    SIMULATED: { en: 'Simulated (dev)', hi: 'सिमुलेटेड (डेव)' },
    VERIFIED_SOURCE: { en: 'Verified source', hi: 'सत्यापित स्रोत' },
    MANUALLY_MAINTAINED: { en: 'Manually maintained', hi: 'मैनुअल रूप से संधारित' },
    UNVERIFIED: { en: 'Unverified', hi: 'असत्यापित' },
  },
  publication: {
    PUBLISHED: { en: 'Published', hi: 'प्रकाशित' },
    DRAFT: { en: 'Draft', hi: 'ड्राफ़्ट' },
    ARCHIVED: { en: 'Archived', hi: 'संग्रहीत' },
  },
  partnership: {
    ACTIVE_PARTNER: { en: 'Active partner', hi: 'सक्रिय पार्टनर' },
    ONBOARDING: { en: 'Onboarding', hi: 'ऑनबोर्डिंग' },
    PARTNER_REQUESTED: { en: 'Partner requested', hi: 'साझेदारी अनुरोधित' },
    SUSPENDED: { en: 'Suspended', hi: 'निलंबित' },
    UNPARTNERED: { en: 'Not partnered', hi: 'गैर-पार्टनर' },
  },
  ownership: {
    GOVERNMENT: { en: 'Government', hi: 'सरकारी' },
    PRIVATE: { en: 'Private', hi: 'निजी' },
    PPP: { en: 'Public-Private', hi: 'सार्वजनिक-निजी' },
    UNKNOWN: { en: 'Ownership unknown', hi: 'स्वामित्व अज्ञात' },
  },
  category: {
    hospital: { en: 'Hospital', hi: 'अस्पताल' },
    government_office: { en: 'Government office', hi: 'सरकारी दफ़्तर' },
    rto: { en: 'Transport / RTO', hi: 'परिवहन / RTO' },
    municipal_service_centre: { en: 'Municipal center', hi: 'नगर निगम केंद्र' },
    university: { en: 'University', hi: 'विश्वविद्यालय' },
    college: { en: 'College', hi: 'कॉलेज' },
    diagnostic_centre: { en: 'Diagnostic center', hi: 'जाँच केंद्र' },
    bank: { en: 'Bank', hi: 'बैंक' },
    restaurant: { en: 'Restaurant', hi: 'रेस्तरां' },
    cafeteria: { en: 'Cafeteria', hi: 'कैफ़ेटेरिया' },
    hotel: { en: 'Hotel', hi: 'होटल' },
    public_service_centre: { en: 'Public service center', hi: 'जन सेवा केंद्र' },
  },
  confidence: {
    HIGH: { en: 'High', hi: 'उच्च' },
    MEDIUM: { en: 'Medium', hi: 'मध्यम' },
    LOW: { en: 'Low', hi: 'कम' },
    UNAVAILABLE: { en: 'Unavailable', hi: 'अनुपलब्ध' },
  },
  role: {
    CITIZEN: { en: 'Citizen', hi: 'नागरिक' },
    OPERATOR: { en: 'Operator', hi: 'ऑपरेटर' },
    FACILITY_MANAGER: { en: 'Facility Manager', hi: 'केंद्र प्रबंधक' },
    ADMIN: { en: 'Platform Admin', hi: 'प्रशासक' },
  },
  facility_role: {
    FACILITY_MANAGER: { en: 'Facility Manager', hi: 'केंद्र प्रबंधक' },
    OPERATOR: { en: 'Operator', hi: 'ऑपरेटर' },
  },
}

/**
 * Returns a localized presentation label for a canonical backend enum value.
 * Never alters API payloads or stored enum identifiers.
 */
export function localizeEnum(
  domain: EnumDomain,
  rawValue: string | null | undefined,
  lang: Language
): string {
  if (!rawValue) return lang === 'hi' ? 'अज्ञात' : 'Unknown'
  const domainMap = ENUM_LABELS[domain]
  const key = domain === 'category' ? rawValue.trim().toLowerCase() : rawValue.trim().toUpperCase()
  const entry = domainMap[key]
  if (entry) return entry[lang]
  return rawValue.replace(/_/g, ' ')
}

export interface OperationalMessageContext {
  status?: string | null
  peopleAhead?: number | null
  openCounters?: number | null
  occupiedCounters?: number | null
  availableCounters?: number | null
  counterCapacityVerified?: boolean | null
  sessionStatus?: string | null
  rawMessage?: string | null
}

/**
 * Formats canonical `QueueOperationalStatus` strictly in line with
 * `backend/app/services/estimation_service.py::_build_operational_status`.
 * Uses structured counts and NEVER implies verified staffing or ongoing service
 * when only active/inferred counter counts are present.
 */
export function localizeOperationalMessage(
  ctx: OperationalMessageContext,
  lang: Language
): string {
  if (lang !== 'hi') return ctx.rawMessage || ''
  const code = (ctx.status || '').trim().toUpperCase()
  const waiting = typeof ctx.peopleAhead === 'number' ? ctx.peopleAhead : null
  const open = typeof ctx.openCounters === 'number' ? ctx.openCounters : null
  const occupied = typeof ctx.occupiedCounters === 'number' ? ctx.occupiedCounters : null
  const avail = typeof ctx.availableCounters === 'number' ? ctx.availableCounters : null
  const verified = ctx.counterCapacityVerified
  const isWaitingSession = ctx.sessionStatus === 'WAITING'

  switch (code) {
    case 'IMMEDIATE_SERVICE_AVAILABLE': {
      const target = isWaitingSession ? 'आप अगली बारी में हैं' : 'प्रतीक्षा कतार खाली है'
      if (avail !== null && open !== null) {
        return `${open} में से ${avail} सक्रिय काउंटर उपलब्ध हैं और ${target}; तुरंत सेवा उपलब्ध है।`
      }
      return `सक्रिय काउंटर उपलब्ध है और ${target}; तुरंत सेवा उपलब्ध है।`
    }
    case 'ALL_COUNTERS_OCCUPIED': {
      if (occupied !== null && open !== null && occupied > open) {
        return 'सभी सक्रिय काउंटर व्यस्त हैं (सक्रिय सत्र खुले काउंटर क्षमता से अधिक हैं); तुरंत सेवा उपलब्ध नहीं है।'
      }
      if (open !== null) {
        return `सभी ${open} सक्रिय काउंटर अभी व्यस्त हैं; तुरंत सेवा उपलब्ध नहीं है।`
      }
      return 'सभी सक्रिय काउंटर अभी व्यस्त हैं; तुरंत सेवा उपलब्ध नहीं है।'
    }
    case 'COUNTER_AVAILABILITY_UNVERIFIED': {
      if (open !== null) {
        return `${open} सक्रिय काउंटर की संख्या लोगों की रिपोर्ट पर आधारित है; बिना पंजीकृत काउंटर डेटा के खाली काउंटर की पुष्टि नहीं हो सकती।`
      }
      return 'सक्रिय काउंटर संख्या लोगों की रिपोर्ट पर आधारित है; बिना पंजीकृत काउंटर डेटा के खाली काउंटर की पुष्टि नहीं हो सकती।'
    }
    case 'QUEUE_ACTIVE': {
      const peoplePart =
        waiting === null
          ? 'कतार में लोग प्रतीक्षा कर रहे हैं'
          : isWaitingSession
            ? `आपसे आगे ${waiting} लोग हैं`
            : waiting === 1
              ? '1 व्यक्ति कतार में है'
              : `${waiting} लोग कतार में हैं`
      const counterPart =
        open === null ? 'काउंटर सक्रिय हैं' : `${open} काउंटर सक्रिय हैं`
      const base = `${peoplePart} और ${counterPart}।`
      if (verified === false) {
        return `${base} (काउंटर संख्या लोगों की रिपोर्ट पर आधारित है; इसकी स्वतंत्र पुष्टि नहीं हुई है।)`
      }
      return base
    }
    case 'COUNTERS_HALTED':
      return 'सभी सेवा काउंटर अभी बंद या रुके हुए हैं।'
    case 'CALLED':
      return 'आपका टोकन बुलाया गया है। कृपया निर्धारित काउंटर पर पहुँचें।'
    case 'IN_SERVICE':
      return 'अभी एक सक्रिय काउंटर पर सेवा चल रही है।'
    case 'COMPLETED':
      return 'सेवा सत्र पूरा हो चुका है।'
    case 'CANCELLED':
      return 'यह कतार सत्र रद्द कर दिया गया है।'
    case 'NO_SHOW':
      return 'बुलावे के बाद काउंटर पर उपस्थित न होने के कारण यह सत्र बंद कर दिया गया।'
    default:
      if (ctx.rawMessage && /[\u0900-\u097F]/.test(ctx.rawMessage)) return ctx.rawMessage
      return 'अभी कतार की स्थिति देखी जा रही है।'
  }
}

/**
 * Localizes planner `suggested_arrival_text` using structured minute bounds
 * from `backend/app/services/planner_service.py`. Preserves exact numeric values
 * and never fabricates a recommendation when bounds are absent.
 */
export function localizeSuggestedArrivalText(
  windowStartMinutes: number | null | undefined,
  windowEndMinutes: number | null | undefined,
  rawText: string | null | undefined,
  lang: Language
): string {
  const hasStructuredBounds =
    typeof windowStartMinutes === 'number' &&
    Number.isFinite(windowStartMinutes) &&
    windowStartMinutes >= 0 &&
    typeof windowEndMinutes === 'number' &&
    Number.isFinite(windowEndMinutes) &&
    windowEndMinutes >= 0

  if (lang !== 'hi') {
    if (rawText && rawText.trim()) return rawText
    if (hasStructuredBounds) {
      return `Within ${windowStartMinutes}–${windowEndMinutes} minutes`
    }
    return ''
  }

  if (hasStructuredBounds) {
    return `अगले ${windowStartMinutes}–${windowEndMinutes} मिनट में पहुँचें।`
  }

  if (rawText) {
    const match = rawText.trim().match(/^Within\s+(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s+minutes?$/i)
    if (match) {
      return `अगले ${match[1]}–${match[2]} मिनट में पहुँचें।`
    }
    if (/[\u0900-\u097F]/.test(rawText)) return rawText
  }

  return ''
}

/**
 * Localizes every backend-generated planner assumption from
 * `backend/app/services/planner_service.py::_calculate_arrival_window`.
 * Preserves exact dynamic numeric values and gives each assumption a distinct meaning.
 */
export function localizePlannerAssumption(raw: string, lang: Language): string {
  if (lang !== 'hi') return raw
  if (/[\u0900-\u097F]/.test(raw)) return raw
  const text = raw.trim()

  // 1. Active counter count consistency:
  //    "Assumes active counter count ({n} open desks) remains consistent."
  const counterMatch = text.match(/active counter count\s*\(\s*(\d+)\s*open desks?\s*\)/i)
  if (counterMatch) {
    return `यह अनुमान मानता है कि अभी खुले ${counterMatch[1]} सक्रिय काउंटर लगातार चालू रहेंगे।`
  }
  if (/active counter count/i.test(text)) {
    return 'यह अनुमान मानता है कि अभी खुले सक्रिय काउंटरों की संख्या लगातार बनी रहेगी।'
  }

  // 2. Occupied counters and expected turnover:
  //    "All active counters are currently occupied; wait estimate reflects expected counter turnover."
  if (/all active counters are currently occupied/i.test(text) || /counter turnover/i.test(text)) {
    return 'सभी सक्रिय काउंटर अभी व्यस्त हैं; अनुमानित प्रतीक्षा समय काउंटर खाली होने की संभावित गति पर आधारित है।'
  }

  // 3. Empirical average service duration per citizen:
  //    "Based on recent empirical service throughput (~{avg} minutes per citizen)."
  const avgDurationMatch = text.match(/~?\s*(\d+(?:\.\d+)?)\s*minutes?\s+per\s+(?:citizen|person|visitor)/i)
  if (avgDurationMatch) {
    return `हाल के सेवा अनुभव के आधार पर प्रति व्यक्ति औसतन लगभग ${avgDurationMatch[1]} मिनट लगते हैं।`
  }
  if (/empirical service throughput/i.test(text)) {
    return 'यह अनुमान हाल की वास्तविक सेवा गति के आधार पर लगाया गया है।'
  }

  // 4. Emergency or priority-case interruptions:
  //    "Assumes steady queue clearance without unforeseen high-priority emergency cases."
  if (/emergency|high[- ]priority|unforeseen/i.test(text)) {
    return 'यह अनुमान सामान्य गति से कतार आगे बढ़ने पर आधारित है, बिना किसी अचानक आपात या प्राथमिकता मामले के।'
  }

  // 5. Operating hours and scheduled staff lunch/tea breaks:
  //    "Subject to facility operating hours and scheduled staff lunch/tea breaks."
  if (/operating hours|lunch|tea break|scheduled staff/i.test(text)) {
    return 'यह समय केंद्र के खुलने के समय और कर्मचारियों के तय लंच या चाय ब्रेक के अधीन है।'
  }

  if (/fifo|first[- ]in/i.test(text)) {
    return 'टोकन पहले आओ-पहले पाओ (FIFO) क्रम में आगे बढ़ते हैं।'
  }
  if (/no[- ]show|cancel|leave/i.test(text)) {
    return 'कतार छोड़ने या अनुपस्थित होने पर समय बदल सकता है।'
  }
  if (/completed session|historical|sample/i.test(text)) {
    return 'गणना हाल के पूरे हुए सेवा सत्रों के समय पर आधारित है।'
  }
  if (/buffer|travel|arrive|early/i.test(text)) {
    return 'आगमन समय में थोड़ा सुरक्षा अंतराल रखा गया है।'
  }
  return 'यह अनुमान हाल के उपलब्ध कतार आँकड़ों पर आधारित है; वास्तविक समय बदल सकता है।'
}

/**
 * Localizes backend estimate/arrival unavailability reasons without inventing estimates.
 */
export function localizeEstimateReason(
  rawReason: string | null | undefined,
  lang: Language
): string {
  if (!rawReason) {
    return lang === 'hi'
      ? 'पर्याप्त हालिया डेटा उपलब्ध नहीं होने के कारण अभी अनुमान नहीं दिया जा सकता।'
      : 'An estimate is unavailable because sufficient recent data is not available.'
  }
  if (lang !== 'hi') return rawReason
  if (/[\u0900-\u097F]/.test(rawReason)) return rawReason
  if (/stale|outdated|old|freshness/i.test(rawReason)) {
    return 'कतार की ताज़ा जानकारी उपलब्ध नहीं है। निकलने से पहले कृपया सेवा केंद्र से पुष्टि करें।'
  }
  if (/occupied sessions exceed/i.test(rawReason)) {
    return 'सक्रिय सत्रों की संख्या खुले काउंटरों से अधिक दिख रही है, इसलिए आगमन समय अभी उपलब्ध नहीं है।'
  }
  if (/occupied without a non-zero/i.test(rawReason)) {
    return 'सभी सक्रिय काउंटर व्यस्त हैं और अभी मान्य प्रतीक्षा अनुमान उपलब्ध नहीं है।'
  }
  if (/counter.*unverified|crowd observation|registered counter/i.test(rawReason)) {
    return 'बिना पंजीकृत काउंटर डेटा के खाली काउंटर की पुष्टि नहीं हो सकती, इसलिए आगमन समय अभी उपलब्ध नहीं है।'
  }
  if (/throughput variance|sample baseline is small|reliably projected/i.test(rawReason)) {
    return 'पिछले सेवा समय में अधिक उतार-चढ़ाव या कम डेटा होने से भरोसेमंद आगमन समय अभी नहीं बताया जा सकता।'
  }
  if (/live queue telemetry is currently unavailable/i.test(rawReason)) {
    return 'लाइव कतार जानकारी अभी उपलब्ध नहीं है।'
  }
  if (/no active counter|no open counter|closed or halted|halted|no staffed|0 counter|counter.*unavailable/i.test(rawReason)) {
    return 'अभी सभी सेवा काउंटर बंद या रुके हुए हैं, इसलिए प्रतीक्षा समय का अनुमान उपलब्ध नहीं है।'
  }
  if (/insufficient|sample|baseline|not enough|few observation|no observation|no completed/i.test(rawReason)) {
    return 'अनुमान देने के लिए अभी पर्याप्त पिछले सेवा रिकॉर्ड उपलब्ध नहीं हैं।'
  }
  if (/simulat/i.test(rawReason)) {
    return 'यह केवल परीक्षण के लिए सिमुलेटेड डेटा है — वास्तविक केंद्र की लाइव स्थिति नहीं है।'
  }
  return 'पर्याप्त ताज़ा डेटा उपलब्ध नहीं होने के कारण अभी अनुमान नहीं दिया जा सकता।'
}

/**
 * Formats an ISO timestamp or date string using Arabic numerals (`latn`) and locale formatting.
 * Preserves facility-specific IANA timezone when provided.
 */
export function formatLocaleDateTime(
  value: string | number | Date | null | undefined,
  lang: Language,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!value) return lang === 'hi' ? 'उपलब्ध नहीं' : 'Unavailable'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return lang === 'hi' ? 'उपलब्ध नहीं' : 'Unavailable'
  const locale = lang === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN'
  const hasExplicitStyle = Boolean(
    options &&
      (options.dateStyle || options.timeStyle || options.year || options.month || options.day || options.hour)
  )
  return new Intl.DateTimeFormat(
    locale,
    hasExplicitStyle ? options : { dateStyle: 'medium', timeStyle: 'short', ...options }
  ).format(date)
}

const DEMO_SERVICE_DESCRIPTIONS_HI: Record<string, string> = {
  'Document verification and academic admission seat clearance':
    'दस्तावेज़ों की जाँच और प्रवेश के लिए सीट की पुष्टि',
  'Semester fee collection and scholarship documentation clearance':
    'सेमेस्टर शुल्क जमा करना और छात्रवृत्ति दस्तावेज़ों की जाँच',
  'Civil registration certificate and municipal trade tax clearance':
    'नागरिक पंजीकरण प्रमाण-पत्र और नगर व्यापार कर निपटारा',
  'Renewal of existing permanent driving licence':
    'मौजूदा स्थायी ड्राइविंग लाइसेंस का नवीनीकरण',
  'Fresh application for learner licence test':
    'लर्नर लाइसेंस परीक्षा के लिए नया आवेदन',
  'Issuance and verification of civic vital records':
    'जन्म/मृत्यु जैसे नागरिक अभिलेखों का सत्यापन और निर्गमन',
}

/**
 * Localizes known application-controlled demo service descriptions in Hindi mode.
 * Preserves English and any external/official descriptions verbatim.
 */
export function localizeDemoServiceDescription(
  raw: string | null | undefined,
  lang: Language
): string {
  if (!raw) return ''
  if (lang !== 'hi') return raw
  return DEMO_SERVICE_DESCRIPTIONS_HI[raw.trim()] || raw
}

function sanitizeText(raw: string): string {
  if (
    /traceback|sqlstate|sqlalchemy|psycopg|asyncpg|syntax error|constraint|exception:|stack trace/i.test(
      raw
    )
  ) {
    return ''
  }
  return raw.trim()
}

export type ErrorContextKind = 'general' | 'auth_login' | 'auth_register' | 'queue'

export interface ErrorLocalizationOptions {
  fallback?: string
  retryAfterSeconds?: number
  context?: ErrorContextKind
}

/**
 * Converts structured ApiError objects, HTTP statuses, or network/timeout errors into
 * polite, citizen-friendly English or Hindi without discarding status semantics or leaking
 * internal backend details.
 */
export function localizeError(
  error: unknown,
  lang: Language,
  options: ErrorLocalizationOptions = {}
): string {
  const isHi = lang === 'hi'
  const ctx = options.context ?? 'general'
  const retrySec =
    options.retryAfterSeconds ??
    (error instanceof ApiError ? error.retryAfterSeconds : undefined)

  if (error instanceof ApiError) {
    const detailClean = error.detail ? sanitizeText(error.detail) : ''
    if (error.status === 401) {
      if (ctx === 'auth_login') {
        if (/pending approval|pending activation/i.test(detailClean)) {
          return isHi
            ? 'आपका खाता अभी प्रशासक की मंजूरी के लिए लंबित है।'
            : 'Your account is pending administrator approval.'
        }
        return isHi
          ? 'ईमेल या पासवर्ड सही नहीं है। कृपया जाँच कर फिर कोशिश करें।'
          : 'Incorrect email or password. Please check and try again.'
      }
      return isHi
        ? 'आपका सत्र समाप्त हो गया है। कृपया दोबारा साइन इन करें।'
        : 'Your session has expired. Please sign in again.'
    }
    if (error.status === 403) {
      if (ctx === 'auth_login' && /pending|inactive|approval/i.test(detailClean)) {
        return isHi
          ? 'आपका खाता अभी प्रशासक की मंजूरी के लिए लंबित है।'
          : 'Your account is pending administrator approval.'
      }
      return isHi
        ? 'आपको यह काम करने की अनुमति नहीं है।'
        : 'You do not have permission to perform this action.'
    }
    if (error.status === 404) {
      return isHi
        ? 'माँगी गई जानकारी अभी उपलब्ध नहीं है।'
        : 'The requested information could not be found.'
    }
    if (error.status === 409) {
      if (ctx === 'auth_register' || /already exists|already registered|duplicate/i.test(detailClean)) {
        return isHi
          ? 'यह ईमेल या जानकारी पहले से दर्ज है। कृपया साइन इन करें या दूसरा ईमेल उपयोग करें।'
          : 'This account or record already exists. Please sign in or use a different email.'
      }
      return isHi
        ? 'यह बदलाव अभी पूरा नहीं हो सका क्योंकि जानकारी बदल चुकी है। कृपया पेज रिफ्रेश करके फिर कोशिश करें।'
        : 'This action conflicted with updated information. Please refresh and try again.'
    }
    if (error.status === 429) {
      if (retrySec && retrySec > 0) {
        return isHi
          ? `बहुत अधिक अनुरोध किए गए हैं। कृपया ${retrySec} सेकंड बाद फिर से कोशिश करें।`
          : `Too many requests. Please wait ${retrySec} seconds and try again.`
      }
      return isHi
        ? 'बहुत अधिक अनुरोध किए गए हैं। कृपया कुछ देर बाद फिर से कोशिश करें।'
        : 'Too many requests. Please wait a moment and try again.'
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
      return isHi
        ? 'सेवा अभी अस्थायी रूप से उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर कोशिश करें।'
        : 'The service is temporarily unavailable. Please try again shortly.'
    }
    if (error.status >= 500) {
      return isHi
        ? 'जानकारी प्राप्त करने में समस्या हुई। कृपया कुछ देर बाद फिर से कोशिश करें।'
        : 'A server error occurred while processing your request. Please try again shortly.'
    }
    if (error.status === 400 || error.status === 422) {
      if (!isHi && detailClean) return detailClean
      if (/password/i.test(detailClean)) {
        return 'कृपया सही पासवर्ड दर्ज करें (कम से कम 8 अक्षर)।'
      }
      if (/email/i.test(detailClean)) {
        return 'कृपया एक मान्य ईमेल पता दर्ज करें।'
      }
      if (/already/i.test(detailClean)) {
        return 'यह अनुरोध पहले ही दर्ज हो चुका है।'
      }
      return 'दर्ज की गई जानकारी सही नहीं है। कृपया जाँच कर फिर कोशिश करें।'
    }
  }

  const rawMsg =
    error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const cleaned = sanitizeText(rawMsg)

  if (!cleaned) {
    if (options.fallback) return options.fallback
    return isHi
      ? 'जानकारी प्राप्त करने में समस्या हुई। कृपया कुछ देर बाद फिर से कोशिश करें।'
      : 'Something went wrong. Please try again shortly.'
  }

  // Distinguish true HTTP 500 text strings if an error was serialized earlier
  if (/\bHTTP\s*5\d\d\b|internal server error/i.test(cleaned)) {
    return isHi
      ? 'जानकारी प्राप्त करने में समस्या हुई। कृपया कुछ देर बाद फिर से कोशिश करें।'
      : 'A server error occurred while processing your request. Please try again shortly.'
  }

  if (/invalid email or password|invalid credentials|incorrect password/i.test(cleaned)) {
    return isHi
      ? 'ईमेल या पासवर्ड सही नहीं है। कृपया जाँच कर फिर कोशिश करें।'
      : 'Incorrect email or password. Please check and try again.'
  }

  if (/pending approval|pending activation/i.test(cleaned)) {
    return isHi
      ? 'आपका खाता अभी प्रशासक की मंजूरी के लिए लंबित है।'
      : 'Your account is still pending administrator approval.'
  }

  if (/failed to fetch|networkerror|network error|load failed|offline/i.test(cleaned)) {
    return isHi
      ? 'इंटरनेट कनेक्शन की जाँच करें और फिर से कोशिश करें।'
      : 'Please check your internet connection and try again.'
  }

  if (/timed out|timeout/i.test(cleaned)) {
    return isHi
      ? 'सर्वर से जवाब आने में समय लग रहा है। कृपया फिर से कोशिश करें।'
      : 'The request took too long. Please try again.'
  }

  if (/rate limit/i.test(cleaned)) {
    const match = cleaned.match(/(\d+)\s*(?:second|sec|s\b)/i)
    const sec = retrySec ?? (match ? Number(match[1]) : undefined)
    if (sec && sec > 0) {
      return isHi
        ? `बहुत अधिक अनुरोध किए गए हैं। कृपया ${sec} सेकंड बाद फिर से कोशिश करें।`
        : `Too many requests. Please wait ${sec} seconds and try again.`
    }
    return isHi
      ? 'बहुत अधिक अनुरोध किए गए हैं। कृपया कुछ देर बाद फिर से कोशिश करें।'
      : 'Too many requests. Please wait a moment and try again.'
  }

  if (/session.*expired|unauthorized|not authenticated/i.test(cleaned)) {
    if (ctx === 'auth_login') {
      return isHi
        ? 'ईमेल या पासवर्ड सही नहीं है। कृपया जाँच कर फिर कोशिश करें।'
        : 'Incorrect email or password. Please check and try again.'
    }
    return isHi
      ? 'आपका सत्र समाप्त हो गया है। कृपया दोबारा साइन इन करें।'
      : 'Your session has expired. Please sign in again.'
  }

  if (/forbidden|permission|access denied/i.test(cleaned)) {
    return isHi
      ? 'आपको यह काम करने की अनुमति नहीं है।'
      : 'You do not have permission to perform this action.'
  }

  if (/already exists|already registered|duplicate/i.test(cleaned)) {
    return isHi
      ? 'यह जानकारी पहले से दर्ज है। कृपया जाँच कर फिर कोशिश करें।'
      : 'This record already exists. Please check and try again.'
  }

  if (/no active session|token not found/i.test(cleaned)) {
    return isHi
      ? 'यह टोकन अभी उपलब्ध नहीं है।'
      : 'This token is no longer available.'
  }

  if (isHi && /[A-Za-z]{4,}/.test(cleaned) && !/[\u0900-\u097F]/.test(cleaned)) {
    return (
      options.fallback ??
      'जानकारी प्राप्त करने में समस्या हुई। कृपया कुछ देर बाद फिर से कोशिश करें।'
    )
  }

  return cleaned
}

/**
 * Localizes PartnerContext summary status messages without putting `language`
 * in polling effect dependency arrays (preserving QB-010 stability).
 */
export function localizeSummaryError(
  kind: 'none' | 'auth' | 'rate_limited' | 'unavailable' | 'network',
  rawError: unknown,
  lang: Language,
  retrySeconds?: number | null
): string | null {
  if (kind === 'none' || rawError === null || rawError === undefined) return null
  if (kind === 'rate_limited') {
    if (retrySeconds && retrySeconds > 0) {
      return lang === 'hi'
        ? `बहुत अधिक अनुरोध किए गए हैं। कृपया ${retrySeconds} सेकंड बाद फिर से कोशिश करें।`
        : `Rate limit reached. Please retry in ${retrySeconds}s.`
    }
    return lang === 'hi'
      ? 'बहुत अधिक अनुरोध किए गए हैं। कृपया थोड़ी प्रतीक्षा करें।'
      : 'Rate limit reached for facility summary. Waiting for cooldown.'
  }
  if (kind === 'unavailable') {
    return lang === 'hi'
      ? 'केंद्र सारांश सेवा अभी अस्थायी रूप से उपलब्ध नहीं है।'
      : 'Facility summary service is temporarily unavailable.'
  }
  if (kind === 'auth') {
    return localizeError(rawError, lang, {
      fallback:
        lang === 'hi'
          ? 'आपका सत्र समाप्त हो गया है या अनुमति नहीं है। कृपया दोबारा साइन इन करें।'
          : 'Your session expired or you lack permission.',
    })
  }
  return localizeError(rawError, lang, {
    fallback:
      lang === 'hi'
        ? 'केंद्र सारांश अभी अपडेट नहीं हो पाया। कृपया फिर कोशिश करें।'
        : 'Unable to refresh facility summary',
  })
}
