import { useEffect } from 'react'
import type React from 'react'
import { HelpGuide } from '../components/citizen'
import { CITIZEN_COPY, useLanguage } from '../i18n'

export const CitizenHelpPage: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].help

  useEffect(() => {
    document.title = `${copy.heading} — QueuelessBharat`
  }, [copy.heading])

  return <HelpGuide />
}
