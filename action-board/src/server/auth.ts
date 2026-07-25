import type { AuthUser } from '../shared/types.js'

export class AuthError extends Error {
  statusCode = 401
}

export function requireGm(user: AuthUser): void {
  if (user.role !== 'gm') {
    const error = new AuthError('此操作仅主持人可用')
    error.statusCode = 403
    throw error
  }
}

export function sanitizeIdentifier(value: string, fallback = 'default'): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128)
  return cleaned || fallback
}
