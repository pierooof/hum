import { z } from 'zod'

export const INTERVALS = [60, 300, 900, 1800, 3600] as const
export const METHODS = ['GET', 'HEAD'] as const
export const LOCALES = ['en', 'es'] as const
export const RANGES = ['24h', '7d', '30d'] as const
export const CHECK_ERRORS = [
  'DNS', 'CONNECTION', 'TLS', 'TIMEOUT', 'HTTP_STATUS', 'TOO_MANY_REDIRECTS', 'BLOCKED_ADDRESS', 'INTERNAL',
] as const

export type Locale = (typeof LOCALES)[number]
export type Range = (typeof RANGES)[number]
export type CheckError = (typeof CHECK_ERRORS)[number]
export type MonitorState = 'PENDING' | 'UP' | 'DOWN' | 'PAUSED'
export type Resolution = 'RECOVERED' | 'PAUSED' | 'CONFIG_CHANGED'

// Validation messages are stable codes; the interface translates them.
const email = z.string().trim().toLowerCase().max(254, 'TOO_LONG').pipe(z.email('INVALID_EMAIL'))
const newPassword = z.string().min(10, 'PASSWORD_TOO_SHORT').max(128, 'TOO_LONG')
const label = (max: number) => z.string().trim().min(1, 'REQUIRED').max(max, 'TOO_LONG')

export const registerSchema = z.object({
  email,
  password: newPassword,
  name: label(80),
  locale: z.enum(LOCALES).default('en'),
  // Name of the field that the Turnstile widget adds to the form.
  'cf-turnstile-response': z.string().max(2048, 'TOO_LONG').default(''),
})
export const loginSchema = z.object({ email, password: z.string().min(1, 'REQUIRED').max(128, 'TOO_LONG') })
export const profileSchema = z.object({ name: label(80), locale: z.enum(LOCALES) }).partial()
export const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'REQUIRED').max(128, 'TOO_LONG'),
  newPassword,
})
export const deleteAccountSchema = z.object({ password: z.string().min(1, 'REQUIRED').max(128, 'TOO_LONG') })

const monitorFields = z.object({
  name: label(80),
  url: z.string().trim().min(1, 'REQUIRED').max(2048, 'TOO_LONG'),
  method: z.enum(METHODS),
  intervalSeconds: z.literal(INTERVALS),
  timeoutSeconds: z.int().min(1, 'OUT_OF_RANGE').max(30, 'OUT_OF_RANGE'),
})
export const createMonitorSchema = monitorFields.extend({
  method: z.enum(METHODS).default('GET'),
  intervalSeconds: z.literal(INTERVALS).default(300),
  timeoutSeconds: z.int().min(1, 'OUT_OF_RANGE').max(30, 'OUT_OF_RANGE').default(10),
})
export const updateMonitorSchema = monitorFields.extend({ enabled: z.boolean() }).partial()

export const statusPageSchema = z.object({
  title: label(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, 'INVALID_SLUG'),
  description: z.string().trim().max(280, 'TOO_LONG').default(''),
  published: z.boolean().default(false),
  monitors: z
    .array(z.object({ monitorId: z.uuid(), displayName: label(80) }))
    .max(50, 'TOO_LONG')
    .refine((list) => new Set(list.map((m) => m.monitorId)).size === list.length, 'DUPLICATED')
    .default([]),
})

export type RegisterInput = z.input<typeof registerSchema>
export type LoginInput = z.input<typeof loginSchema>
export type CreateMonitorInput = z.input<typeof createMonitorSchema>
export type UpdateMonitorInput = z.input<typeof updateMonitorSchema>
export type StatusPageInput = z.input<typeof statusPageSchema>

// Response shapes. Dates travel as ISO strings.
export interface ApiErrorBody {
  error: { code: string; message: string; requestId?: string; fields?: Record<string, string> }
}
export interface RegistrationDto { turnstileSiteKey: string | null; demo: boolean }
export interface UserDto { id: string; email: string; name: string; locale: Locale; demo?: true }
export interface UptimeDto {
  /** Percentage truncated to two decimals, or null without data. */
  uptime: number | null
  /** Share of hours in the window with at least one valid check, 0 to 100. */
  coverage: number
  checks: number
  avgLatencyMs: number | null
}
export interface BeatDto { at: string; ok: boolean; latencyMs: number | null }
export interface MonitorDto {
  id: string
  name: string
  url: string
  method: (typeof METHODS)[number]
  intervalSeconds: number
  timeoutSeconds: number
  enabled: boolean
  state: MonitorState
  stateSince: string | null
  lastCheckedAt: string | null
  lastLatencyMs: number | null
  lastStatusCode: number | null
  lastError: CheckError | null
  createdAt: string
}
export interface MonitorSummaryDto extends MonitorDto {
  uptime: { today: UptimeDto; '7d': UptimeDto; '30d': UptimeDto }
  beats: BeatDto[]
}
export interface CheckDto {
  id: string
  at: string
  trigger: 'SCHEDULED' | 'MANUAL'
  ok: boolean
  statusCode: number | null
  latencyMs: number | null
  error: CheckError | null
}
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface SeriesPointDto { at: string; latencyMs: number | null; up: number; down: number }
export interface MetricsDto { range: Range; p95LatencyMs: number | null; points: SeriesPointDto[] }
export interface IncidentDto {
  id: string
  monitorId: string
  monitorName: string
  startedAt: string
  resolvedAt: string | null
  cause: CheckError
  statusCode: number | null
  resolution: Resolution | null
}
export interface StatusPageDto {
  id: string
  slug: string
  title: string
  description: string
  published: boolean
  monitors: { monitorId: string; displayName: string }[]
}
export interface PublicStatusPageDto {
  title: string
  description: string
  updatedAt: string
  monitors: {
    name: string
    state: MonitorState
    uptime90d: number | null
    days: { date: string; uptime: number | null }[]
  }[]
  incidents: { monitorName: string; startedAt: string; resolvedAt: string | null; cause: CheckError }[]
}
export interface SystemStatusDto { workerHealthy: boolean; lastTickAt: string | null }
