import { randomUUID } from 'node:crypto'
import type { RoomSnapshot } from '@tldraw/sync-core'
import type { AgencyCatalogAsset, RoomDeleteResult, RoomSummary } from '../shared/types.js'
import type { BoardRepository, NewCatalogAsset, StoredAsset } from './repository.js'

interface MemoryRoom extends RoomSummary {
  snapshot: RoomSnapshot | null
  checkpoint: RoomSnapshot | null
}

export class MemoryRepository implements BoardRepository {
  private campaigns = new Map<string, string>()
  private rooms = new Map<string, MemoryRoom>()
  private assets = new Map<string, StoredAsset>()
  private catalogAssets = new Map<string, AgencyCatalogAsset>()

  async init() {}
  async close() {}

  async ensureCampaign(campaignId: string): Promise<void> {
    if (this.campaigns.has(campaignId)) return
    const roomId = `${campaignId}-main`
    const now = new Date().toISOString()
    this.rooms.set(roomId, {
      id: roomId,
      campaignId,
      name: '行动现场',
      createdAt: now,
      updatedAt: now,
      isActive: true,
      snapshot: null,
      checkpoint: null,
    })
    this.campaigns.set(campaignId, roomId)
  }

  async listRooms(campaignId: string): Promise<RoomSummary[]> {
    await this.ensureCampaign(campaignId)
    const active = this.campaigns.get(campaignId)
    return [...this.rooms.values()]
      .filter((room) => room.campaignId === campaignId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(({ snapshot: _snapshot, checkpoint: _checkpoint, ...room }) => ({ ...room, isActive: room.id === active }))
  }

  async createRoom(campaignId: string, name: string): Promise<RoomSummary> {
    await this.ensureCampaign(campaignId)
    const id = `${campaignId}-${randomUUID().slice(0, 8)}`
    const now = new Date().toISOString()
    const room: MemoryRoom = { id, campaignId, name, createdAt: now, updatedAt: now, isActive: false, snapshot: null, checkpoint: null }
    this.rooms.set(id, room)
    const { snapshot: _snapshot, checkpoint: _checkpoint, ...summary } = room
    return summary
  }

  async deleteRoom(campaignId: string, roomId: string): Promise<RoomDeleteResult> {
    const rooms = await this.listRooms(campaignId)
    const room = rooms.find((candidate) => candidate.id === roomId)
    if (!room) throw Object.assign(new Error('场景不存在'), { statusCode: 404 })
    if (rooms.length <= 1) throw Object.assign(new Error('行动必须至少保留一个场景'), { statusCode: 409 })
    const currentActiveId = this.campaigns.get(campaignId)!
    const activeChanged = currentActiveId === roomId
    const nextActive = activeChanged
      ? rooms.find((candidate) => candidate.id !== roomId)!
      : rooms.find((candidate) => candidate.id === currentActiveId)!
    this.campaigns.set(campaignId, nextActive.id)
    this.rooms.delete(roomId)
    return {
      deletedRoomId: roomId,
      activeRoomId: nextActive.id,
      activeRoomName: nextActive.name,
      activeChanged,
    }
  }

  async getActiveRoomId(campaignId: string): Promise<string> {
    await this.ensureCampaign(campaignId)
    return this.campaigns.get(campaignId)!
  }

  async setActiveRoom(campaignId: string, roomId: string): Promise<void> {
    if (!(await this.roomBelongsToCampaign(campaignId, roomId))) throw new Error('场景不存在')
    this.campaigns.set(campaignId, roomId)
  }

  async roomBelongsToCampaign(campaignId: string, roomId: string): Promise<boolean> {
    return this.rooms.get(roomId)?.campaignId === campaignId
  }

  async roomExists(roomId: string): Promise<boolean> {
    return this.rooms.has(roomId)
  }

  async loadSnapshot(roomId: string): Promise<RoomSnapshot | null> {
    const snapshot = this.rooms.get(roomId)?.snapshot
    return snapshot ? structuredClone(snapshot) : null
  }

  async saveSnapshot(roomId: string, snapshot: RoomSnapshot): Promise<string> {
    const room = this.rooms.get(roomId)
    if (!room) throw new Error(`场景 ${roomId} 不存在`)
    room.snapshot = structuredClone(snapshot)
    room.updatedAt = new Date().toISOString()
    return room.updatedAt
  }

  async loadCheckpoint(roomId: string): Promise<RoomSnapshot | null> {
    const checkpoint = this.rooms.get(roomId)?.checkpoint
    return checkpoint ? structuredClone(checkpoint) : null
  }

  async saveCheckpoint(roomId: string, snapshot: RoomSnapshot): Promise<string> {
    const room = this.rooms.get(roomId)
    if (!room) throw new Error(`场景 ${roomId} 不存在`)
    room.checkpoint = structuredClone(snapshot)
    room.updatedAt = new Date().toISOString()
    return room.updatedAt
  }

  async saveAsset(asset: StoredAsset): Promise<void> {
    this.assets.set(asset.id, { id: asset.id, contentType: asset.contentType, data: Buffer.from(asset.data) })
  }

  async getAsset(id: string): Promise<StoredAsset | null> {
    const asset = this.assets.get(id)
    return asset ? { ...asset, data: Buffer.from(asset.data) } : null
  }

  async listCatalogAssets(campaignId: string): Promise<AgencyCatalogAsset[]> {
    return [...this.catalogAssets.values()].filter((item) => item.campaignId === campaignId)
  }

  async createCatalogAsset(input: NewCatalogAsset): Promise<AgencyCatalogAsset> {
    const id = `catalog-${randomUUID()}`
    const item: AgencyCatalogAsset = {
      ...input,
      id,
      assetUrl: `/api/action-board/assets/${encodeURIComponent(input.assetId)}`,
      createdAt: new Date().toISOString(),
    }
    this.catalogAssets.set(id, item)
    return item
  }

  async deleteCatalogAsset(campaignId: string, id: string): Promise<boolean> {
    if (this.catalogAssets.get(id)?.campaignId !== campaignId) return false
    return this.catalogAssets.delete(id)
  }
}
