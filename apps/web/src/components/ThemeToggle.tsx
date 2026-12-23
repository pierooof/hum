import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useI18n } from '../i18n/index.tsx'

const root = document.documentElement

/** The new theme spreads from the button in a growing circle. Without support, or with reduced motion, it just changes.
 *  Browsers ignore the pointer while the circle grows; the keyboard keeps working. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { t } = useI18n()
  const ref = useRef<HTMLButtonElement>(null)
  const [dark, setDark] = useState(root.dataset.theme === 'dark')

  function toggle() {
    const apply = () => {
      const next = root.dataset.theme !== 'dark' // Read here: a quick second press arrives before React renders.
      root.dataset.theme = next ? 'dark' : 'light'
      localStorage.setItem('hum.theme', root.dataset.theme)
      flushSync(() => setDark(next))
    }
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
    const box = ref.current!.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    document.startViewTransition(apply).ready.then(
      () =>
        root.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 600, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
        ),
      () => {}, // Skipped, for example by a second press. The theme has changed anyway.
    )
  }

  return (
    <button ref={ref} type="button" aria-pressed={dark} aria-label={t.common.darkMode} onClick={toggle} className={`theme-toggle grid size-10 shrink-0 place-items-center rounded-control text-ink transition-colors hover:bg-raised ${className}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <mask id="moon">
          <rect width="24" height="24" fill="#fff" />
          <circle className="bite" cx="17" cy="7" r="7.5" fill="#000" />
        </mask>
        <circle className="disc" cx="12" cy="12" r="9" mask="url(#moon)" />
        <path className="rays" d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  )
}
