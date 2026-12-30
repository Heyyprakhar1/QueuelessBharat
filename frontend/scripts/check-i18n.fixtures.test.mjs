#!/usr/bin/env node
/**
 * Regression fixtures for the AST-based i18n scanner (`check-i18n.mjs`).
 *
 * Ensures the scanner continues to detect every omission class from QB-012-R3
 * while avoiding false positives on legitimate localization patterns.
 */

import assert from 'node:assert/strict'
import { scanSourceText } from './check-i18n.mjs'

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    console.log(`  PASS  ${name}`)
    passed++
  } catch (err) {
    console.error(`  FAIL  ${name}`)
    console.error(`        ${err instanceof Error ? err.message : String(err)}`)
    failed++
  }
}

console.log('=== AST i18n Scanner Regression Fixtures ===')

// --- Must DETECT ---

test('detects single-line JSX text', () => {
  const { findings } = scanSourceText(
    `export const A = () => <h3>Add staff membership</h3>`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'jsx-text' && f.text === 'Add staff membership'))
})

test('detects multiline JSX text', () => {
  const { findings } = scanSourceText(
    `export const A = () => (
      <p className="text-xs">
        All active operator accounts already have memberships in this facility.
        Provision a new staff account first.
      </p>
    )`,
    'Fixture.tsx'
  )
  assert.ok(
    findings.some(
      (f) =>
        f.kind === 'jsx-text' &&
        f.text.includes('All active operator accounts already have memberships')
    )
  )
})

test('detects text surrounding embedded JSX expressions', () => {
  const { findings } = scanSourceText(
    `export const A = ({ code }: { code: string }) => (
      <h3>
        Hand off token <span>{code}</span> permanently?
      </h3>
    )`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'jsx-text' && f.text.includes('Hand off token')))
  assert.ok(findings.some((f) => f.kind === 'jsx-text' && f.text.includes('permanently?')))
})

test('detects user-facing JSX attributes (literal, template, conditional, fallback)', () => {
  const { findings } = scanSourceText(
    `export const A = ({ ok, name }: { ok: boolean; name: string }) => (
      <div>
        <input placeholder="Enter facility name" aria-label="Facility search" />
        <button title={\`Manage \${name}\`}>X</button>
        <span aria-description={ok ? 'Ready now' : 'Blocked by checks'} />
        <div description={undefined || 'Fallback description'} />
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.context === 'placeholder' && f.text.includes('Enter facility name')))
  assert.ok(findings.some((f) => f.context === 'aria-label' && f.text.includes('Facility search')))
  assert.ok(findings.some((f) => f.context === 'title' && f.text.includes('Manage')))
  assert.ok(findings.some((f) => f.context === 'aria-description' && f.text === 'Ready now'))
  assert.ok(findings.some((f) => f.context === 'aria-description' && f.text === 'Blocked by checks'))
  assert.ok(findings.some((f) => f.context === 'description' && f.text === 'Fallback description'))
})

test('detects conditional and template JSX expression children', () => {
  const { findings } = scanSourceText(
    `export const A = ({ preview, exp }: { preview: boolean; exp: string }) => (
      <div>
        <span>{preview ? 'Simulated Preview' : 'Live Display'}</span>
        <span>{\`Expires \${exp}. Hidden by default.\`}</span>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'jsx-expr' && f.text === 'Simulated Preview'))
  assert.ok(findings.some((f) => f.kind === 'jsx-expr' && f.text === 'Live Display'))
  assert.ok(findings.some((f) => f.kind === 'jsx-expr' && f.text.includes('Expires')))
})

test('detects hardcoded modal/confirmation button and object menu labels', () => {
  const { findings } = scanSourceText(
    `export const A = () => {
      const items = [{ id: 'review', label: 'Mark in review' }]
      return (
        <Dialog title="Confirm revocation">
          <button>Confirm revoke</button>
          <span>{items[0].label}</span>
        </Dialog>
      )
    }`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'ui-prop' && f.text === 'Mark in review'))
  assert.ok(findings.some((f) => f.kind === 'jsx-attr' && f.text === 'Confirm revocation'))
  assert.ok(findings.some((f) => f.kind === 'jsx-text' && f.text === 'Confirm revoke'))
})

test('detects hardcoded error/toast/confirm call arguments', () => {
  const { findings } = scanSourceText(
    `export function handler(setError: (m: string) => void, toast: (m: string) => void) {
      if (!window.confirm('Are you sure you want to remove this screen?')) return
      setError('Failed to save assignment.')
      toast('Membership revoked')
    }`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'ui-call' && f.context === 'confirm'))
  assert.ok(findings.some((f) => f.kind === 'ui-call' && f.context === 'setError'))
  assert.ok(findings.some((f) => f.kind === 'ui-call' && f.context === 'toast'))
})

test('detects untranslated return values in UI-label helper functions', () => {
  const { findings } = scanSourceText(
    `export function transitionActionLabel(status: string) {
      if (status === 'active') return 'Activate partner'
      return 'Move to onboarding'
    }`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.kind === 'ui-return' && f.text === 'Activate partner'))
  assert.ok(findings.some((f) => f.kind === 'ui-return' && f.text === 'Move to onboarding'))
})

test('detects nested JSX inside conditional expressions and list callbacks', () => {
  const { findings } = scanSourceText(
    `export const A = ({ items }: { items: string[] }) => (
      <div>
        {items.length === 0 ? (
          <p>No applications recorded yet.</p>
        ) : (
          items.map((x) => <li key={x}>Record: {x}</li>)
        )}
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.ok(findings.some((f) => f.text.includes('No applications recorded yet.')))
  assert.ok(findings.some((f) => f.text.includes('Record:')))
})

test('rejects bare i18n-ignore without a documented reason', () => {
  const { findings, invalidDirectives } = scanSourceText(
    `export const A = () => (
      <div>
        {/* i18n-ignore */}
        <span>Untranslated warning</span>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.equal(invalidDirectives.length, 1)
  assert.ok(findings.some((f) => f.text === 'Untranslated warning'))
})

// --- Must NOT falsely flag ---

test('allows pt(), ptFmt(), t(), and localize* helper calls', () => {
  const { findings } = scanSourceText(
    `export const A = ({ pt, ptFmt, t, err }: any) => (
      <div>
        <h3>{pt('Add staff membership')}</h3>
        <p>{ptFmt('Expires {date}', { date: '2026-01-01' })}</p>
        <input placeholder={t('common.search')} aria-label={pt('Search staff')} />
        <span>{localizeError(err, 'Fallback message')}</span>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.equal(findings.length, 0, `Expected 0 findings, got: ${JSON.stringify(findings)}`)
})

test('allows explicit language-switching ternaries (isHi / language === hi) and early-return guards', () => {
  const { findings } = scanSourceText(
    `export function statusLabel(active: boolean, isHi: boolean) {
      if (isHi) return active ? 'सक्रिय' : 'निष्क्रिय'
      return active ? 'Active' : 'Inactive'
    }
    export const A = ({ isHi, language, approved }: { isHi: boolean; language: string; approved: boolean }) => (
      <div>
        <button aria-label={isHi ? 'बंद करें' : 'Dismiss'}>
          {isHi ? 'हटाएँ' : 'Dismiss'}
        </button>
        <span>{language === 'hi' ? 'प्रतीक्षा में' : 'Waiting'}</span>
        <span>{language !== 'en' ? 'सक्रिय' : 'Active'}</span>
        <span>{!isHi ? 'English label' : 'हिंदी लेबल'}</span>
        <p>
          {isHi ? (
            <>हिंदी संदेश</>
          ) : (
            <>English copy {approved && 'Nested English branch note'}</>
          )}
        </p>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.equal(findings.length, 0, `Expected 0 findings, got: ${JSON.stringify(findings)}`)
})

test('allows Devanagari strings, brand names, acronyms, URLs, and pure numbers', () => {
  const { findings } = scanSourceText(
    `export const A = () => (
      <div>
        <h1>QueuelessBharat</h1>
        <span>सदस्यता जोड़ें</span>
        <span>OPD</span>
        <span>API</span>
        <span>Asia/Kolkata</span>
        <span>2026-01-01</span>
        <code>DISPLAY_BASE_URL</code>
        <span>https://example.org</span>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.equal(findings.length, 0, `Expected 0 findings, got: ${JSON.stringify(findings)}`)
})

test('allows narrowly documented i18n-ignore-next-line with reason', () => {
  const { findings, exceptions, invalidDirectives } = scanSourceText(
    `export const A = () => (
      <div>
        {/* i18n-ignore-next-line: official statutory form code */}
        <span>Form 4B-Sample</span>
      </div>
    )`,
    'Fixture.tsx'
  )
  assert.equal(invalidDirectives.length, 0)
  assert.equal(findings.length, 0)
  assert.equal(exceptions.length, 1)
  assert.equal(exceptions[0].reason, 'official statutory form code')
})

test('does not flag non-UI attributes, CSS style maps, degree entities, or API payload reason fields', () => {
  const { findings } = scanSourceText(
    `export const A = () => {
      const tones = { warning: 'bg-[#FBF4E6] text-[#8A5A12] border border-[#EAD09B] dark:bg-[#2F230E]' }
      const payload = fetch('/api/v1/revoke', { body: JSON.stringify({ reason: 'operator requested' }) })
      return (
        <div className={tones.warning} data-testid="panel" id="main-panel" role="region">
          <span>28.6139&deg; N, 77.2090&deg; E</span>
          {payload ? null : null}
        </div>
      )
    }`,
    'Fixture.tsx'
  )
  assert.equal(findings.length, 0, `Expected 0 findings, got: ${JSON.stringify(findings)}`)
})

console.log(`\nScanner fixtures: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
