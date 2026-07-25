import type { RoomSnapshot } from '@tldraw/sync-core'
import { describe, expect, it } from 'vitest'
import type { AuthUser } from '../shared/types.js'
import { authorizeSyncMessage } from './permission.js'

const player: AuthUser = { id: 'agent-a', name: '林默', role: 'player' }
const gm: AuthUser = { id: 'gm-1', name: '主持人', role: 'gm' }

function snapshot(...records: Array<Record<string, unknown> & { id: string }>): RoomSnapshot {
  return {
    documentClock: 1,
    tombstoneHistoryStartsAtClock: 0,
    documents: records.map((state) => ({ state: state as never, lastChangedClock: 1 })),
    tombstones: {},
    schema: {} as never,
  }
}

const ownShape = {
  id: 'shape:own',
  typeName: 'shape',
  type: 'geo',
  meta: { ownerId: player.id, agencyLayer: 'player', createdByRole: 'player' },
}
const baseShape = {
  id: 'shape:base',
  typeName: 'shape',
  type: 'agency',
  meta: { ownerId: gm.id, agencyLayer: 'base', createdByRole: 'gm' },
}

describe('authorizeSyncMessage', () => {
  it('允许玩家创建带本人归属信息的形状', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { 'shape:new': ['put', { ...ownShape, id: 'shape:new' }] } }, player, snapshot())
    expect(result.allowed).toBe(true)
  })

  it('拒绝玩家创建伪装为基底的形状', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { 'shape:new': ['put', { ...ownShape, id: 'shape:new', meta: { ...ownShape.meta, agencyLayer: 'base' } }] } }, player, snapshot())
    expect(result.allowed).toBe(false)
  })

  it('允许玩家移动自己的形状', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { [ownShape.id]: ['patch', { x: ['put', 120] }] } }, player, snapshot(ownShape))
    expect(result.allowed).toBe(true)
  })

  it('拒绝玩家修改或删除 GM 基底', () => {
    expect(authorizeSyncMessage({ type: 'push', diff: { [baseShape.id]: ['patch', { x: ['put', 120] }] } }, player, snapshot(baseShape)).allowed).toBe(false)
    expect(authorizeSyncMessage({ type: 'push', diff: { [baseShape.id]: ['remove'] } }, player, snapshot(baseShape)).allowed).toBe(false)
  })

  it('拒绝玩家通过补丁篡改归属元数据', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { [ownShape.id]: ['patch', { meta: ['put', { ownerId: gm.id }] }] } }, player, snapshot(ownShape))
    expect(result.allowed).toBe(false)
  })

  it('拒绝玩家修改页面或文档记录', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { 'page:page': ['patch', { name: ['put', 'hack'] }] } }, player, snapshot({ id: 'page:page', typeName: 'page', meta: {} }))
    expect(result.allowed).toBe(false)
  })

  it('仅允许玩家同步自己的光标身份记录', () => {
    const ownUser = { id: `user:${player.id}`, typeName: 'user', name: player.name }
    expect(authorizeSyncMessage({ type: 'push', diff: { [ownUser.id]: ['put', ownUser] } }, player, snapshot()).allowed).toBe(true)
    expect(authorizeSyncMessage({ type: 'push', diff: { 'user:gm-1': ['put', { ...ownUser, id: 'user:gm-1' }] } }, player, snapshot()).allowed).toBe(false)
    expect(authorizeSyncMessage({ type: 'push', diff: { [ownUser.id]: ['put', { ...ownShape, id: ownUser.id }] } }, player, snapshot(ownUser)).allowed).toBe(false)
  })

  it('允许主持人执行完整编辑操作', () => {
    const result = authorizeSyncMessage({ type: 'push', diff: { [baseShape.id]: ['remove'], 'page:page': ['patch', { name: ['put', '现场二'] }] } }, gm, snapshot(baseShape))
    expect(result.allowed).toBe(true)
  })
})
