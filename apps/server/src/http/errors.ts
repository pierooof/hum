import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'
import type { ApiErrorBody } from '@statusly/shared'
import { log } from '../log.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string> | undefined

  constructor(status: number, code: string, fields?: Record<string, string>) {
    super(code)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export const notFound = () => new ApiError(404, 'NOT_FOUND')
export const fieldError = (field: string, code: string) => new ApiError(422, 'VALIDATION_ERROR', { [field]: code })

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  const requestId = res.locals.requestId as string
  const reply = (status: number, code: string, fields?: Record<string, string>) => {
    const body: ApiErrorBody = { error: { code, message: code, requestId, ...(fields && { fields }) } }
    res.status(status).json(body)
  }
  if (error instanceof ApiError) return reply(error.status, error.code, error.fields)
  if (error instanceof ZodError) {
    const fields: Record<string, string> = {}
    for (const issue of error.issues) {
      fields[issue.path.join('.') || '_'] ??= /^[A-Z_]+$/.test(issue.message) ? issue.message : 'INVALID'
    }
    return reply(422, 'VALIDATION_ERROR', fields)
  }
  // Errors raised by express.json(): malformed or oversized body.
  if (typeof error?.status === 'number' && error.status >= 400 && error.status < 500) {
    return reply(error.status, 'BAD_REQUEST')
  }
  log.error('Unhandled request error', { requestId, error })
  reply(500, 'INTERNAL_ERROR')
}
