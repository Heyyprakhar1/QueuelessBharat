#!/usr/bin/env node
/**
 * AST-based i18n verification script for QueuelessBharat.
 *
 * Uses the repository's installed TypeScript Compiler API (no new dependencies)
 * to inspect TSX/TS files and enforce:
 *   1. `en.ts` <-> `hi.ts` nested translation key parity (AST-parsed)
 *   2. Zero duplicate keys in `PORTAL_HI` (AST-parsed)
 *   3. Every literal `pt('...')` / `ptFmt('...')` call exists in `PORTAL_HI`
 *   4. Every literal `t('...')` call exists in `en.ts` & `hi.ts`
 *   5. Zero misleading "सटीक" wording or Devanagari digits (०-९) in `src/i18n/`
 *   6. Zero fragile copy-based language checks (e.g. `t(...) === 'बंद करें'`)
 *   7. Zero untranslated application-controlled English UI strings across `src/`:
 *      - Single-line & multiline JSX text (including text around embedded expressions)
 *      - User-facing JSX attributes (literal, template, conditional, fallback)
 *      - User-facing JSX expression children (modals, confirmations, inline branches)
 *      - User-facing object literal properties (action menus, table headers, dialogs)
 *      - User-facing call arguments (toasts, confirm/alert, error/message setters)
 *      - User-facing return values in clearly named UI-label helper functions
 *
 * Flags:
 *   --report-only   Print findings without exiting non-zero for unwrapped UI strings
 *                   (dictionary/quality/key errors still fail).
 *   --json          Output machine-readable JSON summary.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_ROOT = path.resolve(__dirname, '..')
const SRC_ROOT = path.join(FRONTEND_ROOT, 'src')

/**
 * Narrow, documented allowlist for legitimate non-translatable tokens:
 * product/brand names, acronyms, technical formats, IANA timezones,
 * URL/email format placeholders, and legal/official proper identifiers.
 */
export const ALLOWLIST_EXACT = new Set([
  'QueuelessBharat',
  'QueuelessBharat — Live Queue',
  'API',
  'CSV',
  'URL',
  'UUID',
  'IANA',
  'UTC',
  'DST',
  'FIFO',
  'QR',
  'OPD',
  'RTO',
  'PPP',
  'OK',
  'TV',
  'HTTP',
  'HTTPS',
  'ID',
  'SQL',
  'SLA',
  'PDF',
  'JSON',
  'UAT',
  'Valkey',
  'PostgreSQL',
  'Aadhaar',
  'PAN',
  'UIDAI',
  'ABHA',
  'Google',
  'OPERATOR',
  'CITIZEN',
  'ADMIN',
  'FACILITY_MANAGER',
  'Asia/Kolkata',
  'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
  'https://',
  'https://...',
  '+91-...',
  'auto-generated-from-name',
  'office@example.org',
  'officer@example.org',
  'you@example.com',
  'staff@queless.gov.in',
  'staff@department.gov.in',
  'priya@example.com',
  'officer@morth.gov.in',
  'system',
  'en',
  'hi',
  'en-IN',
  'hi-IN',
  'n=',
  'W /',
  'e.g.',
  'Ctrl',
  'Cmd',
  'Enter',
  'Esc',
  'px',
  'ms',
  'min',
  'avg',
  'p50',
  'p90',
  'p95',
  'p99',
  'v1',
  'IST',
  'GMT',
  'DMV',
  'N/A',
  'SHA-256',
  'TLS',
  'SMS',
  'OTP',
  'CORS',
  'CSRF',
  'RBAC',
  'URLs',
  'IDs',
  'UUIDs',
  'APIs',
  'CSV/JSON',
  'PNG',
  'SVG',
  'A4',
  'A3',
  'Wi-Fi',
  'WiFi',
  'kHz',
  'MHz',
  'GB',
  'MB',
  'KB',
  'kB',
  'UTC+05:30',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'HEAD',
  'display_base_url',
  'DISPLAY_BASE_URL',
])

export const ALLOWLIST_PATTERNS = [
  /^[A-Z0-9_.:/\-–—]+$/, // pure enum, acronym, code, or token pattern (no lowercase words)
  /^[0-9.:,–\-—+/()%×÷=<>#•·*!?'"\s]+$/, // pure numeric/punctuation formatting
  /^https?:\/\//i,
  /^\/api\//i,
  /^\/[a-z0-9/_:-]*$/i, // route path literals like /partner/staff
  /^mailto:/i,
  /^tel:/i,
  /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i, // email literals
  /^--[a-z0-9-]+$/i, // CSS custom properties
  /^[a-z]+_[a-z0-9_]+$/i, // snake_case identifiers
  /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9.]*$/, // dotted technical keys
  /^[A-Z]{1,4}-?\d{1,5}$/, // token code examples like A-042, OPD-101
  /^#[0-9a-f]{3,8}$/i, // hex color codes
  /^&[a-z#0-9]+;$/i, // HTML entities
  /^\+?91[\s-]?\d[\d\s-]*$/, // phone format examples
  /^v\d+\.\d+(\.\d+)?$/i, // version numbers
  /^\d+(\.\d+)?\s*(ms|s|m|h|d|px|rem|em|%|KB|MB|GB)$/i, // numeric with unit
  /^YYYY|HH:MM|DD\/MM/i, // date/time format tokens
  /^UTC[+-]\d/i,
  /^Asia\/[A-Za-z_]+$/,
  /^\{[a-zA-Z0-9_]+\}$/, // standalone placeholder token
  /^(tabular-nums|monospace|sans-serif)$/i,
]

const USER_FACING_JSX_ATTRS = new Set([
  'placeholder',
  'aria-label',
  'aria-description',
  'aria-roledescription',
  'aria-placeholder',
  'title',
  'alt',
  'label',
  'helpText',
  'helperText',
  'description',
  'subtitle',
  'heading',
  'caption',
  'emptyTitle',
  'emptyMessage',
  'emptyDescription',
  'confirmLabel',
  'cancelLabel',
  'confirmText',
  'cancelText',
  'submitLabel',
  'actionLabel',
  'tooltip',
  'hint',
  'summary',
  'message',
  'error',
  'errorMessage',
  'warning',
  'note',
  'badge',
  'valueLabel',
  'emptyText',
  'loadingText',
  'fallbackLabel',
  'text',
  'sublabel',
  'eyebrow',
  'ctaLabel',
  'statusLabel',
  'buttonLabel',
  'linkLabel',
  'ariaLabel',
])

const USER_FACING_OBJECT_PROPS = new Set([
  'label',
  'title',
  'description',
  'subtitle',
  'heading',
  'caption',
  'message',
  'placeholder',
  'aria-label',
  'ariaLabel',
  'emptyTitle',
  'emptyMessage',
  'emptyDescription',
  'confirmLabel',
  'cancelLabel',
  'confirmText',
  'cancelText',
  'submitLabel',
  'actionLabel',
  'tooltip',
  'hint',
  'summary',
  'helperText',
  'helpText',
  'warning',
  'note',
  'badge',
  'valueLabel',
  'emptyText',
  'loadingText',
  'fallbackLabel',
  'errorTitle',
  'statusLabel',
  'ctaLabel',
  'shortLabel',
  'detail',
  'reason',
  'sublabel',
  'eyebrow',
])

const USER_FACING_CALL_NAMES = new Set([
  'toast',
  'showToast',
  'pushToast',
  'addToast',
  'notify',
  'confirm',
  'alert',
  'setError',
  'setMessage',
  'setNotice',
  'setWarning',
  'setSuccess',
  'setFeedback',
  'setActionError',
  'setActionMessage',
  'setActionSuccess',
  'setSubmitError',
  'setFormError',
  'setSaveError',
  'setLoadError',
  'setValidationError',
  'setBanner',
  'setStatusMessage',
  'setToast',
  'setCopyMessage',
  'setEditError',
  'setCreateError',
  'setDeleteError',
  'setRevokeError',
  'setAssignError',
  'setHandoffError',
  'setTransitionError',
])

const LOCALIZATION_HELPER_NAMES = new Set([
  't',
  'pt',
  'ptFmt',
  'localizeEnum',
  'localizeError',
  'localizeEstimateReason',
  'localizeOperationalMessage',
  'localizePlannerAssumption',
  'localizeSuggestedArrivalText',
  'localizeSummaryError',
  'formatLocaleDateTime',
])

const UI_HELPER_FUNCTION_RE =
  /(Label|Title|Message|Description|Summary|Text|Hint|Placeholder|Tooltip|Warning|Notice|Caption|Subtitle|Heading|Copy|Feedback|Blocker|Banner)$/

const NON_UI_FUNC_RE = /(Icon|Class|Color|Tone|Style|Key|Id|Url|Path|Href|Route|Slug|Query)$/

function walk(dir, exts) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walk(full, exts))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full)
    }
  }
  return out
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&rarr;|&#8594;/gi, '→')
    .replace(/&larr;|&#8592;/gi, '←')
    .replace(/&mdash;|&#8212;/gi, '—')
    .replace(/&ndash;|&#8211;/gi, '–')
    .replace(/&hellip;|&#8230;/gi, '…')
    .replace(/&times;|&#215;/gi, '×')
    .replace(/&middot;|&#183;/gi, '·')
    .replace(/&deg;|&#176;/gi, '°')
}

function looksLikeTailwindClasses(s) {
  const tokens = s.trim().split(/\s+/)
  if (tokens.length === 0) return false
  const twTokenRe = /^(?:[a-z0-9-]+:)*-?(?:bg|text|border|ring|shadow|fill|stroke|outline|divide|from|to|via|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h|min-w|min-h|max-w|max-h|flex|grid|gap|rounded|font|leading|tracking|opacity|z|cursor|overflow|display|items|justify|self|col|row|inset|top|left|right|bottom|space-x|space-y|duration|transition)(?:-\S+)?$/
  return tokens.every((tok) => twTokenRe.test(tok))
}

function normalizeJsxText(raw) {
  return decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim()
}

/**
 * Returns true if the given string looks like non-translatable technical content,
 * empty/punctuation, Devanagari text, or an exact allowlisted token.
 */
export function isAllowedLiteral(raw) {
  const s = decodeHtmlEntities(String(raw)).replace(/\s+/g, ' ').trim()
  if (!s) return true
  if (ALLOWLIST_EXACT.has(s)) return true
  if (ALLOWLIST_PATTERNS.some((re) => re.test(s))) return true
  // If string contains Devanagari characters, consider it localized Hindi.
  if (/[\u0900-\u097F]/.test(s)) return true
  // Must contain at least one Latin word with a lowercase letter (length >= 2)
  // or a standalone English word commonly untranslated ("No", "Go", "To", "At", "Of", "In", "On", "By", "Or", "Up", "All", "Day").
  if (!/[a-z]{2,}/.test(s)) {
    return true
  }
  // Strip embedded punctuation/arrows/symbols and check exact allowlist again
  const stripped = s.replace(/^[→←—–•·*():,.;!?'"/\s]+|[→←—–•·*():,.;!?'"/\s]+$/g, '').trim()
  if (!stripped) return true
  if (ALLOWLIST_EXACT.has(stripped)) return true
  if (ALLOWLIST_PATTERNS.some((re) => re.test(stripped))) return true
  return false
}

/**
 * Determine whether a template literal's static chunks contain untranslated English.
 */
function extractTemplateStaticText(node) {
  if (ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text
  }
  if (!ts.isTemplateExpression(node)) return ''
  const parts = [node.head.text]
  for (const span of node.templateSpans) {
    parts.push(' ')
    parts.push(span.literal.text)
  }
  return parts.join('').replace(/\s+/g, ' ').trim()
}

/**
 * Checks whether an expression evaluates to a language check condition
 * and returns which branch is Hindi ('then' | 'else' | null).
 */
function classifyLanguageCondition(expr) {
  if (!expr) return null
  while (ts.isParenthesizedExpression(expr)) {
    expr = expr.expression
  }

  // Identifier forms: isHi, isHindi, !isHi, !isHindi
  if (ts.isIdentifier(expr)) {
    if (expr.text === 'isHi' || expr.text === 'isHindi') return 'then'
    if (expr.text === 'isEn' || expr.text === 'isEnglish') return 'else'
    return null
  }
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = classifyLanguageCondition(expr.operand)
    if (inner === 'then') return 'else'
    if (inner === 'else') return 'then'
    return null
  }

  // Binary forms: language === 'hi', lang !== 'en', ctx?.language === 'hi', etc.
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind
    const isEq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken
    const isNeq =
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsToken

    if (isEq || isNeq) {
      const checkPair = (a, b) => {
        if (!ts.isStringLiteralLike(b)) return null
        const val = b.text
        const isLangIdent =
          (ts.isIdentifier(a) && /^(language|lang|locale|currentLanguage|selectedLanguage)$/.test(a.text)) ||
          (ts.isPropertyAccessExpression(a) && /^(language|lang|locale)$/.test(a.name.text)) ||
          (ts.isPropertyAccessChain?.(a) && /^(language|lang|locale)$/.test(a.name.text))
        if (!isLangIdent) return null
        if (val === 'hi') return isEq ? 'then' : 'else'
        if (val === 'en') return isEq ? 'else' : 'then'
        return null
      }
      return checkPair(expr.left, expr.right) || checkPair(expr.right, expr.left)
    }
  }

  return null
}

function getPropertyNameText(name) {
  if (!name) return null
  if (ts.isIdentifier(name)) return name.text
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text
  if (ts.isNumericLiteral(name)) return name.text
  return null
}

function isLocalizationCall(node) {
  if (!ts.isCallExpression(node)) return false
  const expr = node.expression
  if (ts.isIdentifier(expr) && LOCALIZATION_HELPER_NAMES.has(expr.text)) return true
  if (ts.isPropertyAccessExpression(expr) && LOCALIZATION_HELPER_NAMES.has(expr.name.text)) return true
  return false
}

function getCallName(node) {
  if (!ts.isCallExpression(node)) return null
  const expr = node.expression
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) {
    if (ts.isIdentifier(expr.expression) && expr.expression.text === 'window') {
      return expr.name.text
    }
    return expr.name.text
  }
  return null
}

function isInsideJsxCodeTag(node) {
  let cur = node.parent
  while (cur) {
    if (ts.isJsxElement(cur)) {
      const tag = cur.openingElement.tagName.getText()
      if (tag === 'code' || tag === 'pre' || tag === 'kbd' || tag === 'samp') return true
    }
    cur = cur.parent
  }
  return false
}

/**
 * Parses `i18n-ignore` directives from comments on the source file.
 * Accepts:
 *   // i18n-ignore: <reason>
 *   // i18n-ignore-next-line: <reason>
 *   {/* i18n-ignore: <reason> *\/}
 * Flags bare `i18n-ignore` comments without a reason so they cannot silently hide findings.
 */
function parseIgnoreDirectives(source, fileLabel) {
  const lines = source.split('\n')
  const ignoredLines = new Map() // lineNum (1-based) -> reason
  const invalidDirectives = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/i18n-ignore(-next-line)?\b(?:\s*:\s*(.*?)(?:\s*\*\/|\s*\}|\s*$))?/)
    if (!match) continue
    const isNextLine = Boolean(match[1])
    const reason = (match[2] || '').replace(/\*\/\s*\}?\s*$/, '').trim()
    const targetLine = isNextLine ? i + 2 : i + 1
    if (!reason || reason.length < 4) {
      invalidDirectives.push({
        file: fileLabel,
        line: i + 1,
        column: (match.index || 0) + 1,
        kind: 'invalid-ignore',
        text: line.trim(),
        message: 'i18n-ignore directive requires a specific reason (e.g. `// i18n-ignore: technical identifier`)',
      })
    } else {
      ignoredLines.set(targetLine, reason)
    }
  }

  return { ignoredLines, invalidDirectives }
}

/**
 * AST-scans a single TypeScript/TSX file source string for untranslated user-facing strings.
 * Returns `{ findings, exceptions, invalidDirectives }`.
 */
export function scanSourceText(source, filePath = 'unknown.tsx') {
  const scriptKind = filePath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : filePath.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS

  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    scriptKind
  )

  const { ignoredLines, invalidDirectives } = parseIgnoreDirectives(source, filePath)
  const findings = []
  const exceptions = []
  const seenKeys = new Set()

  function posOf(node) {
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    return { line: line + 1, column: character + 1 }
  }

  function record(node, kind, rawText, context = '') {
    const text = decodeHtmlEntities(String(rawText)).replace(/\s+/g, ' ').trim()
    if (!text) return
    if (isAllowedLiteral(text)) return
    const { line, column } = posOf(node)
    const dedupeKey = `${line}:${column}:${kind}:${text}`
    if (seenKeys.has(dedupeKey)) return
    seenKeys.add(dedupeKey)

    const ignoreReason = ignoredLines.get(line)
    if (ignoreReason) {
      exceptions.push({ file: filePath, line, column, kind, text, reason: ignoreReason })
      return
    }

    findings.push({
      file: filePath,
      line,
      column,
      kind,
      text: text.length > 140 ? `${text.slice(0, 137)}...` : text,
      context,
    })
  }

  /**
   * Inspects an expression that sits in a user-facing slot (JSX child, UI prop, toast arg, etc.).
   */
  function checkUiExpression(expr, kind, context = '') {
    if (!expr) return
    while (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
      expr = expr.expression
    }
    if (isLocalizationCall(expr)) return

    if (ts.isStringLiteral(expr)) {
      record(expr, kind, expr.text, context)
      return
    }
    if (ts.isNoSubstitutionTemplateLiteral(expr)) {
      record(expr, kind, expr.text, context)
      return
    }
    if (ts.isTemplateExpression(expr)) {
      // Check static portions of the template literal
      const staticText = extractTemplateStaticText(expr)
      if (!isAllowedLiteral(staticText)) {
        // Also check that there are actual static words (at least one chunk with lowercase letters >= 2)
        const chunks = [expr.head.text, ...expr.templateSpans.map((s) => s.literal.text)]
        const hasStaticWord = chunks.some((chunk) => !isAllowedLiteral(chunk))
        if (hasStaticWord) {
          record(expr, kind, `\`${staticText}\``, context)
        }
      }
      // Recurse into dynamic expressions inside ${...} in case there's a nested ternary like `${cond ? 'checks' : 'check'}`
      for (const span of expr.templateSpans) {
        checkUiExpression(span.expression, kind, `${context || kind} (template expr)`)
      }
      return
    }
    if (ts.isConditionalExpression(expr)) {
      const langBranch = classifyLanguageCondition(expr.condition)
      if (langBranch === 'then') {
        // Legitimate Hindi/English branch: `isHi ? hi : en` -> do not flag English branch.
        // Only ensure the Hindi branch itself isn't accidentally leaking unwrapped English?
        // Actually leave both branches alone if it's an explicit language ternary.
        return
      }
      if (langBranch === 'else') {
        return
      }
      checkUiExpression(expr.whenTrue, kind, context)
      checkUiExpression(expr.whenFalse, kind, context)
      return
    }
    if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind
      if (
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.PlusToken
      ) {
        checkUiExpression(expr.left, kind, context)
        checkUiExpression(expr.right, kind, context)
        return
      }
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        // e.g. `hasError && 'Something failed'` or `cond && <div/>`
        if (classifyLanguageCondition(expr.left) !== null) return
        checkUiExpression(expr.right, kind, context)
        return
      }
    }
    // Note: if expression is a JSX element (e.g. `cond ? <span>Foo</span> : null`),
    // the normal AST walk visits those JSX elements anyway.
  }

  function isInsideExplicitLanguageBranch(node) {
    let cur = node
    while (cur && cur.parent) {
      const parent = cur.parent
      if (ts.isConditionalExpression(parent) && classifyLanguageCondition(parent.condition) !== null) {
        if (cur === parent.whenTrue || cur === parent.whenFalse) return true
      }
      if (ts.isIfStatement(parent) && classifyLanguageCondition(parent.expression) !== null) {
        return true
      }
      // Early-return language guard in the same block:
      // `if (isHi) return '...'; return '...';`
      if (ts.isReturnStatement(parent) && ts.isBlock(parent.parent)) {
        const stmts = parent.parent.statements
        const idx = stmts.indexOf(parent)
        if (idx > 0) {
          const prev = stmts[idx - 1]
          if (ts.isIfStatement(prev) && classifyLanguageCondition(prev.expression) !== null) {
            return true
          }
        }
      }
      cur = parent
    }
    return false
  }

  function isInsideLocalizationCallArg(node) {
    let cur = node.parent
    while (cur) {
      if (ts.isCallExpression(cur) && isLocalizationCall(cur)) return true
      cur = cur.parent
    }
    return false
  }

  function isInsidePortalOrTranslationObject(node) {
    // Skip `key: value` objects whose name is clearly a map of translations or API payloads
    let cur = node.parent
    while (cur) {
      if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) {
        if (/^(PORTAL_HI|CITIZEN_COPY|DISPLAY_COPY|WORKSPACE_COPY|TRANSLATIONS|EN|HI)$/.test(cur.name.text)) {
          return true
        }
      }
      cur = cur.parent
    }
    return false
  }

  function isInsideObjectPropOfInterest(objProp) {
    if (!ts.isPropertyAssignment(objProp)) return false
    const propName = getPropertyNameText(objProp.name)
    if (!propName || !USER_FACING_OBJECT_PROPS.has(propName)) return false

    // Skip `title` / `label` / `detail` on obvious non-UI objects (e.g. JSON-schema, API mocks, tests)
    // Skip `reason` or `detail` inside API request payloads (`body: JSON.stringify({ reason: ... })` or `fetch` args)
    if (propName === 'reason' || propName === 'detail') {
      let cur = objProp.parent
      let depth = 0
      while (cur && depth < 6) {
        if (ts.isCallExpression(cur)) {
          const callName = getCallName(cur)
          if (callName === 'stringify' || callName === 'fetch' || /api|submit|create|update|revoke|cancel|transition|handoff/i.test(callName || '')) {
            return false
          }
        }
        cur = cur.parent
        depth++
      }
    }

    // Skip `warning` when its value is purely Tailwind CSS utility classes (e.g. Badge/Alert variant style maps)
    if (propName === 'warning' && ts.isStringLiteralLike(objProp.initializer) && looksLikeTailwindClasses(objProp.initializer.text)) {
      return false
    }

    // Also skip object property if its value is inside a language check
    if (isInsideExplicitLanguageBranch(objProp)) return false
    // Skip if inside localization call
    if (isInsideLocalizationCallArg(objProp)) return false
    return true
  }

  function isInsideUiReturnFunction(returnNode) {
    let cur = returnNode.parent
    while (cur) {
      if (
        ts.isFunctionDeclaration(cur) ||
        ts.isFunctionExpression(cur) ||
        ts.isArrowFunction(cur) ||
        ts.isMethodDeclaration(cur)
      ) {
        let name = ''
        if (ts.isFunctionDeclaration(cur) && cur.name) {
          name = cur.name.text
        } else if (ts.isMethodDeclaration(cur) && cur.name) {
          name = getPropertyNameText(cur.name) || ''
        } else if (cur.parent && ts.isVariableDeclaration(cur.parent) && ts.isIdentifier(cur.parent.name)) {
          name = cur.parent.name.text
        }
        if (!name) return null
        if (NON_UI_FUNC_RE.test(name)) return null
        if (UI_HELPER_FUNCTION_RE.test(name)) return name
        return null
      }
      cur = cur.parent
    }
    return null
  }

  function visit(node) {
    // 1. JSX Text (single-line, multiline, surrounding embedded expressions)
    if (ts.isJsxText(node)) {
      if (!node.containsOnlyTriviaWhiteSpaces && !isInsideJsxCodeTag(node)) {
        const cleaned = normalizeJsxText(node.text)
        if (cleaned) {
          // If inside an explicit language-switching ternary/if branch, skip
          let inLangTernary = false
          let cur = node.parent
          while (cur) {
            if (ts.isConditionalExpression(cur) && classifyLanguageCondition(cur.condition) !== null) {
              inLangTernary = true
              break
            }
            if (ts.isIfStatement(cur) && classifyLanguageCondition(cur.expression) !== null) {
              inLangTernary = true
              break
            }
            cur = cur.parent
          }
          if (!inLangTernary) {
            record(node, 'jsx-text', cleaned)
          }
        }
      }
      return
    }

    // 2. JSX Attribute (user-facing props: placeholder, aria-label, title, label, description, etc.)
    if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sf)
      if (USER_FACING_JSX_ATTRS.has(attrName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          record(node.initializer, 'jsx-attr', node.initializer.text, attrName)
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          checkUiExpression(node.initializer.expression, 'jsx-attr', attrName)
        }
        return
      }
      // Still visit non-user-facing attribute expressions if they render JSX (e.g. `icon={<Foo title="Bar"/>}` or `render={(x) => <div>...</div>}`)
      if (node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        // Avoid walking raw className/style/id/data-*/value strings
        ts.forEachChild(node.initializer.expression, visit)
      }
      return
    }

    // 3. JSX Expression inside JSX children (e.g. `{cond ? 'Active' : 'Paused'}`, `{'Submit'}`, `{`Expires ${d}`}`)
    if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      const expr = node.expression
      // Only treat direct text/conditional/template expressions as UI strings here;
      // nested JSX elements and callback renders will be visited by recursion below.
      if (
        ts.isStringLiteral(expr) ||
        ts.isNoSubstitutionTemplateLiteral(expr) ||
        ts.isTemplateExpression(expr) ||
        ts.isConditionalExpression(expr) ||
        ts.isBinaryExpression(expr)
      ) {
        if (!isInsideExplicitLanguageBranch(expr)) {
          checkUiExpression(expr, 'jsx-expr', 'jsx-child')
        }
      }
      // Also recurse into any nested JSX inside this expression (e.g. `cond && <p>Text</p>` or `items.map(() => <li>Text</li>)`)
      ts.forEachChild(expr, visit)
      return
    }

    // 4. User-facing object literal properties (action menu items, table configs, dialog specs)
    if (ts.isPropertyAssignment(node) && !isInsidePortalOrTranslationObject(node)) {
      if (isInsideObjectPropOfInterest(node)) {
        const propName = getPropertyNameText(node.name) || ''
        const val = node.initializer
        if (
          ts.isStringLiteral(val) ||
          ts.isNoSubstitutionTemplateLiteral(val) ||
          ts.isTemplateExpression(val) ||
          ts.isConditionalExpression(val) ||
          ts.isBinaryExpression(val)
        ) {
          checkUiExpression(val, 'ui-prop', propName)
        }
      }
      ts.forEachChild(node.initializer, visit)
      return
    }

    // 5. User-facing function calls (toast, confirm, alert, setError, setMessage, etc.)
    if (ts.isCallExpression(node)) {
      if (isLocalizationCall(node)) {
        // Skip checking the key/fallback arguments of localization helpers
        return
      }
      const callName = getCallName(node)
      if (callName && USER_FACING_CALL_NAMES.has(callName)) {
        // Skip `setError('')` or `setError(null)` or `setError(localizeError(...))`
        // Check first argument (and for toast/notify objects, property visitor handles object fields)
        const firstArg = node.arguments[0]
        if (firstArg) {
          if (
            ts.isStringLiteral(firstArg) ||
            ts.isNoSubstitutionTemplateLiteral(firstArg) ||
            ts.isTemplateExpression(firstArg) ||
            ts.isConditionalExpression(firstArg) ||
            ts.isBinaryExpression(firstArg)
          ) {
            checkUiExpression(firstArg, 'ui-call', callName)
          }
        }
        // Still visit arguments for JSX or objects (e.g. `toast({ title: '...', description: '...' })`)
        for (const arg of node.arguments) {
          ts.forEachChild(arg, visit)
        }
        return
      }
    }

    // 6. Return statements inside UI-label helper functions
    if (ts.isReturnStatement(node) && node.expression) {
      const fnName = isInsideUiReturnFunction(node)
      if (fnName && !isInsideExplicitLanguageBranch(node.expression)) {
        const expr = node.expression
        if (
          ts.isStringLiteral(expr) ||
          ts.isNoSubstitutionTemplateLiteral(expr) ||
          ts.isTemplateExpression(expr) ||
          ts.isConditionalExpression(expr) ||
          ts.isBinaryExpression(expr)
        ) {
          checkUiExpression(expr, 'ui-return', fnName)
        }
      }
    }

    // 7. Skip type-only nodes, imports, exports declarations
    if (
      ts.isImportDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeReferenceNode(node)
    ) {
      return
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)
  return { findings, exceptions, invalidDirectives }
}

/**
 * AST-extracts flattened dotted keys from `export const en/hi = { ... }`.
 */
function extractNestedObjectKeysAst(source, fileLabel) {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const keys = new Set()
  const dupes = []

  function walkObj(obj, prefix) {
    for (const prop of obj.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      const key = getPropertyNameText(prop.name)
      if (!key) continue
      const fullKey = prefix ? `${prefix}.${key}` : key
      let init = prop.initializer
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression?.(init) || ts.isParenthesizedExpression(init)) {
        init = init.expression
      }
      if (ts.isObjectLiteralExpression(init)) {
        walkObj(init, fullKey)
      } else {
        if (keys.has(fullKey)) dupes.push(fullKey)
        keys.add(fullKey)
      }
    }
  }

  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && (decl.name.text === 'en' || decl.name.text === 'hi') && decl.initializer) {
          let init = decl.initializer
          while (ts.isAsExpression(init) || ts.isSatisfiesExpression?.(init) || ts.isParenthesizedExpression(init)) {
            init = init.expression
          }
          if (ts.isObjectLiteralExpression(init)) {
            walkObj(init, '')
          }
        }
      }
    }
  }

  if (keys.size === 0) {
    throw new Error(`Failed to AST-parse translation keys from ${fileLabel}`)
  }
  return { keys, dupes }
}

/**
 * AST-extracts keys and detects duplicate keys in `export const PORTAL_HI`.
 */
function extractPortalHiKeysAst(source) {
  const sf = ts.createSourceFile('portalCopy.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const keys = new Set()
  const dupes = []

  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === 'PORTAL_HI' && decl.initializer) {
          let init = decl.initializer
          while (ts.isAsExpression(init) || ts.isSatisfiesExpression?.(init) || ts.isParenthesizedExpression(init)) {
            init = init.expression
          }
          if (ts.isObjectLiteralExpression(init)) {
            for (const prop of init.properties) {
              if (!ts.isPropertyAssignment(prop)) continue
              const k = getPropertyNameText(prop.name)
              if (k === null) continue
              if (keys.has(k)) dupes.push(k)
              keys.add(k)
            }
          }
        }
      }
    }
  }

  if (keys.size === 0) {
    throw new Error('Could not AST-parse PORTAL_HI in portalCopy.ts')
  }
  return { keys, dupes }
}

/**
 * AST-collects literal `pt('...')`, `ptFmt('...')`, and `t('...')` calls from a file.
 */
function collectTranslationCalls(source, filePath) {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind)
  const ptCalls = []
  const tCalls = []

  function visit(node) {
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const expr = node.expression
      const name = ts.isIdentifier(expr) ? expr.text : null
      const arg0 = node.arguments[0]
      if (name === 'pt' || name === 'ptFmt') {
        if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
          const { line } = sf.getLineAndCharacterOfPosition(arg0.getStart(sf))
          ptCalls.push({ key: arg0.text, line: line + 1 })
        }
      } else if (name === 't') {
        if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
          const { line } = sf.getLineAndCharacterOfPosition(arg0.getStart(sf))
          tCalls.push({ key: arg0.text, line: line + 1 })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return { ptCalls, tCalls }
}

/**
 * Detects fragile copy-based language checks via AST (e.g. `t(...) === 'बंद करें'`).
 */
function findFragileLanguageChecks(source, filePath) {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind)
  const hits = []

  function visit(node) {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      if (
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken
      ) {
        const isTCall = (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't'
        const isHiLit = (n) => ts.isStringLiteralLike(n) && /[\u0900-\u097F]/.test(n.text)
        if ((isTCall(node.left) && isHiLit(node.right)) || (isHiLit(node.left) && isTCall(node.right))) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
          hits.push({ file: filePath, line, text: node.getText(sf) })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return hits
}

export function runAudit() {
  const errors = []
  const allFindings = []
  const allExceptions = []
  const allInvalidDirectives = []

  // 1. Check en.ts <-> hi.ts parity (AST-based)
  const enSrc = fs.readFileSync(path.join(SRC_ROOT, 'i18n/translations/en.ts'), 'utf8')
  const hiSrc = fs.readFileSync(path.join(SRC_ROOT, 'i18n/translations/hi.ts'), 'utf8')
  const { keys: enKeys, dupes: enDupes } = extractNestedObjectKeysAst(enSrc, 'en.ts')
  const { keys: hiKeys, dupes: hiDupes } = extractNestedObjectKeysAst(hiSrc, 'hi.ts')

  if (enDupes.length > 0) errors.push(`Duplicate keys in en.ts (${enDupes.length}): ${enDupes.join(', ')}`)
  if (hiDupes.length > 0) errors.push(`Duplicate keys in hi.ts (${hiDupes.length}): ${hiDupes.join(', ')}`)

  const missingInHi = [...enKeys].filter((k) => !hiKeys.has(k))
  const extraInHi = [...hiKeys].filter((k) => !enKeys.has(k))
  if (missingInHi.length > 0) errors.push(`Missing keys in hi.ts (${missingInHi.length}): ${missingInHi.join(', ')}`)
  if (extraInHi.length > 0) errors.push(`Extra keys in hi.ts (${extraInHi.length}): ${extraInHi.join(', ')}`)

  // 2. Check PORTAL_HI duplicates (AST-based)
  const portalSrc = fs.readFileSync(path.join(SRC_ROOT, 'i18n/portalCopy.ts'), 'utf8')
  const { keys: portalKeys, dupes: portalDupes } = extractPortalHiKeysAst(portalSrc)
  if (portalDupes.length > 0) {
    errors.push(`Duplicate keys in PORTAL_HI (${portalDupes.length}): ${portalDupes.join(', ')}`)
  }

  // 3. Check literal pt/ptFmt/t calls & fragile language checks across src/
  const allSrcFiles = walk(SRC_ROOT, ['.ts', '.tsx'])
  const missingPortalKeys = new Map()
  const missingTKeys = new Map()

  for (const file of allSrcFiles) {
    const rel = path.relative(FRONTEND_ROOT, file)
    const src = fs.readFileSync(file, 'utf8')

    // Translation key verification
    const { ptCalls, tCalls } = collectTranslationCalls(src, rel)
    for (const c of ptCalls) {
      if (!portalKeys.has(c.key)) {
        if (!missingPortalKeys.has(c.key)) missingPortalKeys.set(c.key, [])
        missingPortalKeys.get(c.key).push(`${rel}:${c.line}`)
      }
    }
    for (const c of tCalls) {
      if (!enKeys.has(c.key) || !hiKeys.has(c.key)) {
        if (!missingTKeys.has(c.key)) missingTKeys.set(c.key, [])
        missingTKeys.get(c.key).push(`${rel}:${c.line}`)
      }
    }

    // Fragile copy-based language detection
    for (const hit of findFragileLanguageChecks(src, rel)) {
      errors.push(`Fragile copy-based language check in ${hit.file}:${hit.line} — ${hit.text}`)
    }
  }

  for (const [key, locs] of missingPortalKeys) {
    errors.push(`Missing PORTAL_HI key "${key}" used at ${[...new Set(locs)].join(', ')}`)
  }
  for (const [key, locs] of missingTKeys) {
    errors.push(`Missing en.ts/hi.ts key "${key}" used at ${[...new Set(locs)].join(', ')}`)
  }

  // 4. Quality checks in src/i18n/
  const i18nFiles = walk(path.join(SRC_ROOT, 'i18n'), ['.ts', '.tsx'])
  for (const file of i18nFiles) {
    const rel = path.relative(FRONTEND_ROOT, file)
    const src = fs.readFileSync(file, 'utf8')
    if (src.includes('सटीक')) {
      errors.push(`Prohibited misleading word "सटीक" found in ${rel}`)
    }
    const devDigitMatches = src.match(/[०-९]/g)
    if (devDigitMatches) {
      errors.push(`Devanagari digit(s) found in ${rel}: ${devDigitMatches.join('')}`)
    }
  }

  // 5. AST-based scan for untranslated UI strings across ALL of src/ except src/i18n/ and src/types/
  const i18nDir = path.join(SRC_ROOT, 'i18n')
  const typesDir = path.join(SRC_ROOT, 'types')
  const uiScanFiles = allSrcFiles.filter((file) => {
    if (file.startsWith(i18nDir + path.sep)) return false
    if (file.startsWith(typesDir + path.sep)) return false
    if (file.endsWith('.d.ts')) return false
    if (file.endsWith('.test.ts') || file.endsWith('.test.tsx') || file.endsWith('.spec.ts') || file.endsWith('.spec.tsx')) {
      return false
    }
    return true
  })

  for (const file of uiScanFiles) {
    const rel = path.relative(FRONTEND_ROOT, file)
    const src = fs.readFileSync(file, 'utf8')
    const { findings, exceptions, invalidDirectives } = scanSourceText(src, rel)
    allFindings.push(...findings)
    allExceptions.push(...exceptions)
    allInvalidDirectives.push(...invalidDirectives)
  }

  for (const inv of allInvalidDirectives) {
    errors.push(`${inv.file}:${inv.line}:${inv.column} [invalid-ignore] ${inv.message}`)
  }

  return {
    enKeyCount: enKeys.size,
    hiKeyCount: hiKeys.size,
    portalKeyCount: portalKeys.size,
    filesScanned: uiScanFiles.length,
    errors,
    findings: allFindings,
    exceptions: allExceptions,
    invalidDirectives: allInvalidDirectives,
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  const REPORT_ONLY = process.argv.includes('--report-only')
  const JSON_OUT = process.argv.includes('--json')
  const result = runAudit()

  if (JSON_OUT) {
    console.log(JSON.stringify(result, null, 2))
    if (result.errors.length > 0 || (!REPORT_ONLY && result.findings.length > 0)) {
      process.exit(1)
    }
    process.exit(0)
  }

  console.log('=== QueuelessBharat AST i18n Check ===')
  console.log(
    `en.ts keys: ${result.enKeyCount} | hi.ts keys: ${result.hiKeyCount} | PORTAL_HI keys: ${result.portalKeyCount} | files scanned: ${result.filesScanned}`
  )
  console.log(
    `Critical errors: ${result.errors.length} | Untranslated UI findings: ${result.findings.length} | Inline documented exceptions: ${result.exceptions.length}`
  )

  if (result.errors.length > 0) {
    console.log('\nCRITICAL ERRORS:')
    for (const e of result.errors) console.log(`  - ${e}`)
  }

  if (result.findings.length > 0) {
    const byFile = new Map()
    for (const f of result.findings) {
      if (!byFile.has(f.file)) byFile.set(f.file, [])
      byFile.get(f.file).push(f)
    }
    console.log(`\nUNTRANSLATED UI FINDINGS (${result.findings.length} across ${byFile.size} files):`)
    const sortedFiles = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)
    for (const [file, items] of sortedFiles) {
      console.log(`\n  ${file} (${items.length}):`)
      for (const f of items) {
        const ctx = f.context ? `:${f.context}` : ''
        console.log(`    ${f.line}:${f.column} [${f.kind}${ctx}] "${f.text}"`)
      }
    }
  }

  if (result.exceptions.length > 0) {
    console.log(`\nINLINE DOCUMENTED EXCEPTIONS (${result.exceptions.length}):`)
    for (const ex of result.exceptions) {
      console.log(`  - ${ex.file}:${ex.line} [${ex.kind}] "${ex.text}" (reason: ${ex.reason})`)
    }
  }

  if (result.errors.length > 0 || (!REPORT_ONLY && result.findings.length > 0)) {
    process.exit(1)
  }
}
