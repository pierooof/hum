/**
 * Fills a local database with a demo account and 90 days of invented history.
 * Usage: npm run seed. Log in with demo@hum.test / demo-hum-local
 */
import { config } from '../src/config.ts'
import { prisma } from '../src/db.ts'
import { hashPassword } from '../src/modules/auth.ts'
import { fillSampleData } from '../src/modules/demo.ts'

if (!['localhost', '127.0.0.1'].includes(new URL(config.DATABASE_URL).hostname)) {
  throw new Error('The demo seed only runs against a local database')
}

const EMAIL = 'demo@hum.test'
const SLUG = 'demo'

await prisma.user.deleteMany({ where: { email: EMAIL } })
await prisma.statusPage.deleteMany({ where: { slug: SLUG } })
const user = await prisma.user.create({ data: { email: EMAIL, name: 'Demo', passwordHash: await hashPassword('demo-hum-local') } })
await prisma.$transaction((tx) => fillSampleData(tx, user.id, SLUG, Date.now()), { timeout: 30_000 })
await prisma.$disconnect()
console.log(`Demo data ready. Log in as ${EMAIL}`)
