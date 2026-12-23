import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import { LOCALES, type Locale } from '@statusly/shared'
import { formatters, type Formatters } from '../lib/format.ts'
import { en, type Dictionary } from './en.ts'
import { es } from './es.ts'

const dictionaries: Record<Locale, Dictionary> = { en, es }
const STORAGE_KEY = 'statusly.locale'

interface I18n { locale: Locale; setLocale(locale: Locale): void; t: Dictionary; f: Formatters }
const Context = createContext<I18n | null>(null)

function initialLocale(): Locale {
  const wanted = localStorage.getItem(STORAGE_KEY) ?? navigator.language.slice(0, 2)
  return LOCALES.find((locale) => locale === wanted) ?? 'en'
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(initialLocale)
  useEffect(() => {
    document.documentElement.lang = locale
    localStorage.setItem(STORAGE_KEY, locale)
  }, [locale])
  const value = useMemo(() => ({ locale, setLocale, t: dictionaries[locale], f: formatters(locale) }), [locale])
  return <Context value={value}>{children}</Context>
}

export function useI18n(): I18n {
  const value = use(Context)
  if (!value) throw new Error('I18nProvider is missing')
  return value
}
