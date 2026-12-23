import { QueryClient, useQuery } from '@tanstack/react-query'
import type { ApiErrorBody, MonitorSummaryDto, RegistrationDto, StatusPageDto, UserDto } from '@hum/shared'

export class ApiFailure extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  constructor(status: number, code: string, fields: Record<string, string> = {}) {
    super(code)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  }).catch(() => {
    throw new ApiFailure(0, 'NETWORK')
  })
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T
  const failure = (await res.json().catch(() => null)) as ApiErrorBody | null
  // An expired session anywhere sends the user back to the login page.
  if (res.status === 401 && path !== '/auth/login') queryClient.setQueryData(['me'], null)
  throw new ApiFailure(res.status, failure?.error.code ?? 'UNKNOWN', failure?.error.fields)
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      retry: (count, error) => count < 2 && (!(error instanceof ApiFailure) || error.status === 0 || error.status >= 500),
    },
  },
})

/** Drops everything cached for the previous user. */
export function endSession() {
  queryClient.setQueryData(['me'], null)
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' })
}

const POLL = { refetchInterval: 15_000 }

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    staleTime: Infinity,
    queryFn: () =>
      api<UserDto>('GET', '/me').catch((error: unknown) => {
        if (error instanceof ApiFailure && error.status === 401) return null
        throw error
      }),
  })
export const useRegistration = (enabled: boolean) =>
  useQuery({ queryKey: ['registration'], queryFn: () => api<RegistrationDto>('GET', '/auth/registration'), staleTime: Infinity, enabled })
export const useMonitors = () => useQuery({ queryKey: ['monitors'], queryFn: () => api<MonitorSummaryDto[]>('GET', '/monitors'), ...POLL })
export const useMonitor = (id: string) =>
  useQuery({ queryKey: ['monitors', id], queryFn: () => api<MonitorSummaryDto>('GET', `/monitors/${id}`), ...POLL })
export const useStatusPages = () => useQuery({ queryKey: ['status-pages'], queryFn: () => api<StatusPageDto[]>('GET', '/status-pages') })
