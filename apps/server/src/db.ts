import { PrismaPg } from '@prisma/adapter-pg'
import { config } from './config.ts'
import { PrismaClient, type Prisma } from './generated/prisma/client.ts'

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: config.DATABASE_URL, max: 10 }),
})

export type Tx = Prisma.TransactionClient
