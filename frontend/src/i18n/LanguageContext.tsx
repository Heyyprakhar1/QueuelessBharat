import React, { createContext, useContext, useEffect, useState } from 'react'
import { en } from './translations/en'
import { hi } from './translations/hi'
import type { Language, TranslationDictionary } from './types'

export const SUPPORTED_LANGUAGES: readonly Language[] = ['en', 'hi']

const dictionaries: Record<Language, TranslationDictionary> = {
  en,
  hi,
}

export const LANGUAGE_STORAGE_KEY = 'queless_language'

export function normalizeLanguage(raw: string | null | undefined): Language {
  if (raw === 'hi') return 'hi'
  // Safely normalize 'en', retired 'mr', or any unsupported preference to English.
  return 'en'
}

interface LanguageContextType {
  language: Language
  setLanguage: (lang: Language) => void
  t: (path: string, params?: Record<string, string | number>) => string
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined)

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'en'
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    const normalized = normalizeLanguage(stored)
    if (stored !== null && stored !== normalized) {
      // One-time safe migration of retired/unsupported locale preference (e.g. 'mr' -> 'en')
      // without disturbing auth, selected city, service, or active queue state.
      localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized)
    }
    return normalized
  })

  useEffect(() => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language
    }
  }, [language])

  const setLanguage = (lang: Language) => {
    setLanguageState(normalizeLanguage(lang))
  }

  const t = (path: string, params?: Record<string, string | number>): string => {
    const keys = path.split('.')
    let current: any = dictionaries[language]

    for (const key of keys) {
      if (current && typeof current === 'object' && key in current) {
        current = current[key]
      } else {
        // Fallback to English dictionary
        let fallback: any = dictionaries.en
        for (const fbKey of keys) {
          if (fallback && typeof fallback === 'object' && fbKey in fallback) {
            fallback = fallback[fbKey]
          } else {
            fallback = undefined
            break
          }
        }
        current = fallback !== undefined ? fallback : path
        break
      }
    }

    if (typeof current !== 'string') {
      return path
    }

    let result = current
    if (params) {
      for (const [pKey, pVal] of Object.entries(params)) {
        result = result.replace(new RegExp(`\\{${pKey}\\}`, 'g'), String(pVal))
      }
    }

    return result
  }

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  )
}

export function useLanguage(): LanguageContextType {
  const context = useContext(LanguageContext)
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider')
  }
  return context
}

/**
 * Safe variant for shared low-level UI primitives that may also be rendered
 * outside LanguageProvider in isolated unit tests.
 */
export function useOptionalLanguage(): LanguageContextType | undefined {
  return useContext(LanguageContext)
}
