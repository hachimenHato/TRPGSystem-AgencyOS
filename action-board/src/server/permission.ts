import type { RoomSnapshot } from '@tldraw/sync-core'
import type { AuthUser } from '../shared/types.js'

const RecordOpType = { Put: 'put', Patch: 'patch', Remove: 'remove' } as const

export interface PermissionDecision {
  allowed: boolean
  reason?: string
}

type RecordLike = { id: string; typeName: string; meta?: Record<string, unknown> }

function recordMap(snapshot: RoomSnapshot): Map<string, RecordLike> {
  return new Map(snapshot.documents.map((entry) => [entry.state.id, entry.state as RecordLike]))
}

function isPlayerOwned(record: RecordLike | undefined, user: AuthUser): boolean {
  return record?.meta?.ownerId === user.id && record.meta.agencyLayer === 'player'
}

function canPlayerCreate(record: RecordLike | undefined, user: AuthUser): boolean {
  if (!record || !['shape', 'binding', 'asset'].includes(record.typeName)) return false
  return isPlayerOwned(record, user) && record.meta?.createdByRole === 'player'
}

export function authorizeSyncMessage(
  message: unknown,
  user: AuthUser,
  snapshot: RoomSnapshot
): PermissionDecision {
  if (user.role === 'gm') return { allowed: true }
  const push = message as { type?: string; diff?: Record<string, unknown[]> }
  if (push.type !== 'push' || !push.diff) return { allowed: true }

  const existing = recordMap(snapshot)
  for (const [id, operation] of Object.entries(push.diff)) {
    const opType = operation[0]
    const before = existing.get(id)
    const incoming = opType === RecordOpType.Put ? operation[1] as RecordLike | undefined : undefined

    // tldraw stores the current user's display profile as a shared document
    // record. It is required for named cursors and may only be written by that
    // same authenticated user.
    const isOwnUserRecord = id === `user:${user.id}` && (
      opType === RecordOpType.Put ? incoming?.typeName === 'user' : before?.typeName === 'user'
    )
    if (isOwnUserRecord) {
      continue
    }

    if (opType === RecordOpType.Put) {
      if (before) {
        if (!isPlayerOwned(before, user) || !canPlayerCreate(incoming, user)) {
          return { allowed: false, reason: `不可覆盖不属于自己的记录 ${id}` }
        }
      } else if (!canPlayerCreate(incoming, user)) {
        return { allowed: false, reason: `新记录 ${id} 缺少有效的玩家归属信息` }
      }
      continue
    }

    if (opType === RecordOpType.Patch) {
      if (!isPlayerOwned(before, user)) {
        return { allowed: false, reason: `不可修改不属于自己的记录 ${id}` }
      }
      const patch = operation[1] as Record<string, unknown> | undefined
      if (patch && Object.prototype.hasOwnProperty.call(patch, 'meta')) {
        return { allowed: false, reason: `玩家不可更改记录 ${id} 的归属或图层` }
      }
      continue
    }

    if (opType === RecordOpType.Remove) {
      if (before && !isPlayerOwned(before, user)) {
        return { allowed: false, reason: `不可删除不属于自己的记录 ${id}` }
      }
      continue
    }

    return { allowed: false, reason: `未知同步操作 ${String(opType)}` }
  }

  return { allowed: true }
}
