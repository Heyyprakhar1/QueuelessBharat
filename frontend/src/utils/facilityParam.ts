/**
 * Strict shared parser for explicit `?facility=<id>` URL parameters.
 * Distinguishes absent parameters from empty, whitespace-only, invalid-encoded,
 * and conflicting duplicate parameters so no screen silently falls back to an
 * unintended facility or record.
 */
export interface ExplicitFacilityParam {
  present: boolean
  id: string
  malformed: boolean
  errorCode: 'none' | 'empty' | 'conflict' | 'invalid_encoding'
  rawValues: string[]
}

export function parseExplicitFacilityParam(search: string): ExplicitFacilityParam {
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search)
  } catch {
    return {
      present: true,
      id: '',
      malformed: true,
      errorCode: 'invalid_encoding',
      rawValues: [],
    }
  }

  // Guard against raw `%` sequences that URLSearchParams silently turns into U+FFFD
  // when a caller passes malformed percent-encoding like `?facility=%E0%A4%A`.
  const rawMatch = search.match(/(?:^|[?&])facility=([^&]*)/gi) ?? []
  for (const part of rawMatch) {
    const val = part.slice(part.indexOf('=') + 1)
    try {
      decodeURIComponent(val.replace(/\+/g, ' '))
    } catch {
      return {
        present: true,
        id: '',
        malformed: true,
        errorCode: 'invalid_encoding',
        rawValues: rawMatch.map((p) => p.slice(p.indexOf('=') + 1)),
      }
    }
  }

  const rawValues = params.getAll('facility')
  if (rawValues.length === 0) {
    return { present: false, id: '', malformed: false, errorCode: 'none', rawValues: [] }
  }
  const trimmed = rawValues.map((v) => v.trim())
  if (trimmed.some((v) => v.length === 0)) {
    return { present: true, id: '', malformed: true, errorCode: 'empty', rawValues }
  }
  const unique = new Set(trimmed)
  if (unique.size > 1) {
    return { present: true, id: '', malformed: true, errorCode: 'conflict', rawValues }
  }
  return { present: true, id: [...unique][0], malformed: false, errorCode: 'none', rawValues }
}
