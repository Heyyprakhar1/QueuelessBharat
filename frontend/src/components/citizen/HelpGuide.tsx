import type React from 'react'
import { Link } from 'react-router-dom'
import { CITIZEN_COPY, useLanguage } from '../../i18n'

export const HelpGuide: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].help

  return (
    <div className="max-w-3xl">
      <h1 className="font-display text-3xl sm:text-[34px] font-medium text-[var(--qb-text)]">
        {copy.heading}
      </h1>
      <p className="text-base text-[var(--qb-text-secondary)] mt-2 mb-6">{copy.subtitle}</p>

      <div className="border-t border-[var(--qb-border)]">
        {copy.faqs.map(([question, answer]) => (
          <section key={question} className="py-5 border-b border-[var(--qb-border)]">
            <h2 className="font-display text-lg sm:text-[19px] font-medium text-[var(--qb-text)]">
              {question}
            </h2>
            <p className="text-[15px] text-[var(--qb-text-secondary)] mt-2 leading-relaxed">
              {answer}
            </p>
          </section>
        ))}
      </div>

      <div className="mt-7 flex flex-wrap gap-3">
        <Link
          to="/discover"
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
        >
          {copy.searchCta}
        </Link>
        <Link
          to="/"
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[var(--qb-text)] text-sm font-medium hover:bg-[var(--qb-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
        >
          {copy.homeCta}
        </Link>
      </div>
    </div>
  )
}
