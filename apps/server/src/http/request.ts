import type { Request } from 'express'
import { z } from 'zod'
import { notFound } from './errors.ts'

const uuid = z.uuid()

export function idParam(req: Request): string {
  const parsed = uuid.safeParse(req.params.id)
  if (!parsed.success) throw notFound()
  return parsed.data
}

export const pageSize = z.coerce.number().int().min(1).max(100).default(30)
