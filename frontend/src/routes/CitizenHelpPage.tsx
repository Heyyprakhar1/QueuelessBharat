import { useEffect } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { HelpGuide } from '../components/citizen'
import { CITIZEN_COPY, useLanguage } from '../i18n'

export const CitizenHelpPage: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].help

  useEffect(() => {
    document.title = `${copy.heading} — QueuelessBharat`
  }, [copy.heading])

  return (
    <div className="space-y-6">
      <HelpGuide />
      <div className="max-w-3xl mx-auto text-center">
        <Link
          to="/privacy"
          className="inline-flex items-center min-h-[44px] px-4 rounded-lg text-sm font-medium text-[var(--qb-accent)] hover:underline underline-offset-2"
        >
          {language === 'hi' ? 'गोपनीयता सूचना (प्रारूप) देखें →' : 'View draft Privacy Notice →'}
        </Link>
      </div>
    </div>
  )
}
