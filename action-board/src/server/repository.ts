import type { RoomSnapshot } from '@tldraw/sync-core'
import type { AgencyCatalogAsset, AgencyCatalogCategory, RoomDeleteResult, RoomSummary } from '../shared/types.js'

export interface StoredAsset {
  id: string
  contentType: string
  data: Buffer
}

export interface NewCatalogAsset {
  campaignId: string
  category: AgencyCatalogCategory
  label: string
  description: string
  assetId: string
  contentType: string
  sourceWidth: number
  sourceHeight: number
  defaultWidth: number
  defaultHeight: number
  createdBy: string
  createdByUserId?: number | null
}

export interface BoardRepository {
  init(): Promise<void>
  close(): Promise<void>
  ensureCampaign(campaignId: string): Promise<void>
  listRooms(campaignId: string): Promise<RoomSummary[]>
  createRoom(campaignId: string, name: string, createdBy: string, createdByUserId?: number | null): Promise<RoomSummary>
  deleteRoom(campaignId: string, roomId: string): Promise<RoomDeleteResult>
  getActiveRoomId(campaignId: string): Promise<string>
  setActiveRoom(campaignId: string, roomId: string): Promise<void>
  roomBelongsToCampaign(campaignId: string, roomId: string): Promise<boolean>
  roomExists(roomId: string): Promise<boolean>
  loadSnapshot(roomId: string): Promise<RoomSnapshot | null>
  saveSnapshot(roomId: string, snapshot: RoomSnapshot): Promise<string>
  loadCheckpoint(roomId: string): Promise<RoomSnapshot | null>
  saveCheckpoint(roomId: string, snapshot: RoomSnapshot): Promise<string>
  saveAsset(asset: StoredAsset & { createdBy: string; createdByUserId?: number | null }): Promise<void>
  getAsset(id: string): Promise<StoredAsset | null>
  listCatalogAssets(campaignId: string): Promise<AgencyCatalogAsset[]>
  createCatalogAsset(input: NewCatalogAsset): Promise<AgencyCatalogAsset>
  deleteCatalogAsset(campaignId: string, id: string): Promise<boolean>
}
