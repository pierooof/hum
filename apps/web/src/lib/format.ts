import type { Locale } from '@statusly/shared'

export type Formatters = ReturnType<typeof formatters>

const UNITS = [['day', 86_400], ['hour', 3600], ['minute', 60], ['second', 1]] as const

export function formatters(locale: Locale) {
  const number = new Intl.NumberFormat(locale)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 2 })
  const wholePercent = new Intl.NumberFormat(locale, { style: 'percent' })
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const dateTime = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const shortDateTime = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
  const utcDay = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const longDay = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })

  return {
    number: (value: number) => number.format(value),
    ms: (value: number | null) => (value === null ? '–' : `${number.format(value)} ms`),
    uptime: (value: number | null) => (value === null ? '–' : value === 100 ? wholePercent.format(1) : percent.format(value / 100)),
    share: (value: number) => wholePercent.format(value / 100),
    time: (iso: string | number) => time.format(new Date(iso)),
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    shortDateTime: (iso: string | number) => shortDateTime.format(new Date(iso)),
    day: (iso: string | number) => day.format(new Date(iso)),
    utcDay: (date: string) => utcDay.format(new Date(date)),
    longDay: (iso: string) => longDay.format(new Date(iso)),
    ago(iso: string, now = Date.now()) {
      const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
      const [unit, size] = UNITS.find(([, s]) => seconds >= s) ?? UNITS[3]
      return relative.format(-Math.floor(seconds / size), unit)
    },
    /** Two largest units: "2 h 5 min". Seconds only below a minute. */
    duration(from: string, to: string | number = Date.now()) {
      const total = Math.max(0, Math.round((new Date(to).getTime() - Date.parse(from)) / 1000))
      const parts = { d: Math.floor(total / 86_400), h: Math.floor(total / 3600) % 24, min: Math.floor(total / 60) % 60, s: total < 60 ? total : 0 }
      const shown = Object.entries(parts).filter(([, value]) => value > 0).slice(0, 2)
      return shown.length ? shown.map(([unit, value]) => `${value} ${unit}`).join(' ') : '0 s'
    },
  }
}
