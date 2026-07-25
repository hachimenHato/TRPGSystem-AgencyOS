import {
  DEFAULT_INITIAL_SNAPSHOT,
  InMemorySyncStorage,
  TLSocketRoom,
  type RoomSnapshot,
} from '@tldraw/sync-core'
import { createTLSchema, defaultShapeSchemas, type TLRecord } from '@tldraw/tlschema'
import { agencyShapeMigrations, agencyShapeProps } from '../shared/agencySchema.js'
import type { AuthUser } from '../shared/types.js'
import { config } from './config.js'
import { authorizeSyncMessage } from './permission.js'
import type { BoardRepository } from './repository.js'

export interface SessionMeta {
  user: AuthUser
  roomId: string
}

interface ManagedRoom {
  roomId: string
  room: TLSocketRoom<TLRecord, SessionMeta>
  storage: InMemorySyncStorage<TLRecord>
  dirty: boolean
  debounceTimer?: NodeJS.Timeout
  idleTimer?: NodeJS.Timeout
  periodicTimer: NodeJS.Timeout
  disposeStorage: () => void
  saving: Promise<string | null>
}

const schema = createTLSchema({
  shapes: {
    ...defaultShapeSchemas,
    agency: { props: agencyShapeProps, migrations: agencyShapeMigrations },
  },
})

export function normalizeRoomSnapshotGrid(snapshot: RoomSnapshot): RoomSnapshot {
  const document = snapshot.documents.find((entry) => entry.state.id === 'document:document')
  const gridSize = (document?.state as { gridSize?: number } | undefined)?.gridSize
  if (!document || gridSize === 16 || gridSize === 80) return snapshot
  return {
    ...snapshot,
    documents: snapshot.documents.map((entry) => entry.state.id === 'document:document'
      ? { ...entry, state: { ...entry.state, gridSize: 16 } as TLRecord }
      : entry),
  }
}

export class RoomManager {
  private rooms = new Map<string, ManagedRoom>()
  private loading = new Map<string, Promise<ManagedRoom>>()
  private retiredRoomIds = new Set<string>()

  constructor(
    private repository: BoardRepository,
    private onSaved?: (roomId: string, updatedAt: string) => void
  ) {}

  async getOrCreate(roomId: string): Promise<ManagedRoom> {
    if (this.retiredRoomIds.has(roomId)) throw new Error(`场景 ${roomId} 已删除`)
    const current = this.rooms.get(roomId)
    if (current && !current.room.isClosed()) {
      if (current.idleTimer) clearTimeout(current.idleTimer)
      current.idleTimer = undefined
      return current
    }
    const pending = this.loading.get(roomId)
    if (pending) return pending
    const load = this.create(roomId).finally(() => this.loading.delete(roomId))
    this.loading.set(roomId, load)
    return load
  }

  private async create(roomId: string): Promise<ManagedRoom> {
    if (!(await this.repository.roomExists(roomId))) throw new Error(`场景 ${roomId} 不存在`)
    const snapshot = await this.repository.loadSnapshot(roomId)
    const storage = new InMemorySyncStorage<TLRecord>({
      snapshot: normalizeRoomSnapshotGrid(snapshot ?? (DEFAULT_INITIAL_SNAPSHOT as RoomSnapshot)),
    })

    let managed!: ManagedRoom
    let socketRoom!: TLSocketRoom<TLRecord, SessionMeta>
    socketRoom = new TLSocketRoom<TLRecord, SessionMeta>({
      storage,
      schema,
      clientTimeout: 45_000,
      onAfterReceiveMessage: ({ sessionId, stringified, meta }) => {
        const decision = authorizeSyncMessage(JSON.parse(stringified), meta.user, storage.getSnapshot())
        if (!decision.allowed) {
          socketRoom.closeSession(sessionId, 'PERMISSION_DENIED')
          throw new Error(`权限拒绝: ${decision.reason}`)
        }
      },
      onSessionRemoved: (_room, args) => {
        if (args.numSessionsRemaining === 0) this.scheduleIdleClose(managed)
      },
      log: {
        warn: (...args) => {
          // tldraw may retry cancellation while a closed socket remains in its
          // short reconnect grace period. The session is already being removed.
          if (args[0] === 'Tried to cancel session that is already awaiting removal') return
          console.warn(`[sync:${roomId}]`, ...args)
        },
        error: (...args) => console.error(`[sync:${roomId}]`, ...args),
      },
    })

    const disposeStorage = storage.onChange(() => {
      managed.dirty = true
      this.scheduleDebouncedSave(managed)
    })
    const periodicTimer = setInterval(() => {
      if (managed.dirty) void this.save(managed).catch((error) => console.error(`[sync:${managed.roomId}] 定时保存失败`, error))
    }, config.autosaveIntervalMs)
    periodicTimer.unref?.()

    managed = {
      roomId,
      room: socketRoom,
      storage,
      dirty: false,
      periodicTimer,
      disposeStorage,
      saving: Promise.resolve(null),
    }
    this.rooms.set(roomId, managed)
    return managed
  }

  private scheduleDebouncedSave(managed: ManagedRoom) {
    if (managed.debounceTimer) clearTimeout(managed.debounceTimer)
    managed.debounceTimer = setTimeout(() => {
      void this.save(managed).catch((error) => console.error(`[sync:${managed.roomId}] 自动保存失败`, error))
    }, config.autosaveDebounceMs)
    managed.debounceTimer.unref?.()
  }

  private scheduleIdleClose(managed: ManagedRoom) {
    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    managed.idleTimer = setTimeout(() => {
      void (async () => {
        if (managed.room.getNumActiveSessions() > 0) return
        await this.save(managed, true)
        if (managed.room.getNumActiveSessions() > 0) return
        this.destroy(managed)
      })().catch((error) => console.error(`[sync:${managed.roomId}] 空闲保存失败`, error))
    }, config.roomIdleCloseMs)
    managed.idleTimer.unref?.()
  }

  private save(managed: ManagedRoom, force = false): Promise<string | null> {
    managed.saving = managed.saving.catch(() => null).then(async () => {
      if (!managed.dirty && !force) return null
      const clock = managed.storage.getClock()
      const updatedAt = await this.repository.saveSnapshot(managed.roomId, managed.storage.getSnapshot())
      if (managed.storage.getClock() === clock) managed.dirty = false
      this.onSaved?.(managed.roomId, updatedAt)
      return updatedAt
    })
    return managed.saving
  }

  async saveNow(roomId: string): Promise<string> {
    const managed = await this.getOrCreate(roomId)
    managed.dirty = true
    return (await this.save(managed, true))!
  }

  async saveCheckpointNow(roomId: string): Promise<string> {
    const managed = await this.getOrCreate(roomId)
    managed.dirty = true
    await this.save(managed, true)
    return this.repository.saveCheckpoint(roomId, managed.storage.getSnapshot())
  }

  async reloadNow(roomId: string): Promise<void> {
    if (!(await this.repository.roomExists(roomId))) throw new Error(`场景 ${roomId} 不存在`)
    const checkpoint = await this.repository.loadCheckpoint(roomId)
    if (!checkpoint) throw new Error('当前场景还没有手动存档')
    const managed = this.rooms.get(roomId)
    if (managed) {
      await managed.saving.catch(() => null)
      managed.dirty = false
      this.destroy(managed)
    }
    await this.repository.saveSnapshot(roomId, checkpoint)
    await this.getOrCreate(roomId)
  }

  async retireRoom(roomId: string): Promise<void> {
    this.retiredRoomIds.add(roomId)
    const pending = this.loading.get(roomId)
    const managed = this.rooms.get(roomId) ?? (pending ? await pending.catch(() => undefined) : undefined)
    if (!managed) return
    await managed.saving.catch(() => null)
    managed.dirty = false
    this.destroy(managed)
  }

  restoreRoom(roomId: string): void {
    this.retiredRoomIds.delete(roomId)
  }

  private destroy(managed: ManagedRoom) {
    managed.disposeStorage()
    managed.room.close()
    if (managed.debounceTimer) clearTimeout(managed.debounceTimer)
    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    clearInterval(managed.periodicTimer)
    this.rooms.delete(managed.roomId)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((managed) => this.save(managed, true)))
    for (const managed of [...this.rooms.values()]) this.destroy(managed)
  }
}
