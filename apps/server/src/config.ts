import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.url().default('http://localhost:5180').transform((value) => new URL(value).origin),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  ALLOW_REGISTRATION: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  DEMO_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  MAX_USERS: z.coerce.number().int().min(1).default(50),
  TURNSTILE_SITE_KEY: z.string().default(''),
  TURNSTILE_SECRET_KEY: z.string().default(''),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(200).default(20),
  MAX_MONITORS_PER_USER: z.coerce.number().int().min(1).default(10),
  MAX_MONITORS_TOTAL: z.coerce.number().int().min(1).default(500),
  RAW_RETENTION_DAYS: z.coerce.number().int().min(2).default(14),
  CHECKER_USER_AGENT: z.string().default('Hum/1.0'),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  // Names only: values may be secrets.
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')
  throw new Error(`Invalid environment variables: ${names}`)
}
if (parsed.data.NODE_ENV === 'production' && !process.env.APP_ORIGIN) {
  throw new Error('Invalid environment variables: APP_ORIGIN')
}
// One key alone would leave sign-ups either unprotected or impossible.
if (!parsed.data.TURNSTILE_SITE_KEY !== !parsed.data.TURNSTILE_SECRET_KEY) {
  throw new Error('Invalid environment variables: TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY go together')
}

export const config = parsed.data
