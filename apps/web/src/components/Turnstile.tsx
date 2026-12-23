import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n/index.tsx'

declare global {
  interface Window {
    turnstile?: { render: (element: HTMLElement, options: Record<string, string>) => string; remove: (id: string) => void }
  }
}

let script: Promise<void> | undefined
const loadScript = () =>
  (script ??= new Promise((resolve, reject) => {
    const element = document.createElement('script')
    element.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    element.onload = () => resolve()
    element.onerror = () => {
      script = undefined // The next attempt downloads it again.
      element.remove()
      reject(new Error('Turnstile did not load'))
    }
    document.head.append(element)
  }))

/** Cloudflare's bot check. It adds its token to the surrounding form as a hidden field. */
export function Turnstile({ siteKey }: { siteKey: string }) {
  const { locale } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let id: string | undefined
    let gone = false
    loadScript().then(
      () => {
        if (gone) return
        const theme = document.documentElement.dataset.theme ?? 'auto'
        id = window.turnstile!.render(ref.current!, { sitekey: siteKey, theme, language: locale, size: 'flexible' })
      },
      () => {}, // Blocked or offline: the server refuses the sign-up and the form explains it.
    )
    return () => {
      gone = true
      if (id) window.turnstile!.remove(id)
    }
  }, [siteKey, locale])
  return <div ref={ref} className="min-h-[65px]" />
}
