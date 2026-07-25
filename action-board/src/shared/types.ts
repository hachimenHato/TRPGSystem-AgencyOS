export type UserRole = 'gm' | 'player'
export type AgencyLayer = 'base' | 'player' | 'gm'
export type AgencyCatalogCategory = 'tokens' | 'indoor' | 'outdoor' | 'equipment' | 'anomaly'

export interface AuthUser {
  id: string
  name: string
  role: UserRole
  color?: string
}

export interface RoomSummary {
  id: string
  campaignId: string
  name: string
  updatedAt: string
  createdAt: string
  isActive: boolean
}

export interface CampaignState {
  campaignId: string
  activeRoomId: string
  rooms: RoomSummary[]
}

export interface RoomDeleteResult {
  deletedRoomId: string
  activeRoomId: string
  activeRoomName: string
  activeChanged: boolean
}

export interface AgencyCatalogAsset {
  id: string
  campaignId: string
  category: AgencyCatalogCategory
  label: string
  description: string
  assetId: string
  assetUrl: string
  contentType: string
  sourceWidth: number
  sourceHeight: number
  defaultWidth: number
  defaultHeight: number
  createdBy: string
  createdAt: string
}

export type ControlMessage =
  | { type: 'ready'; campaignId: string; activeRoomId: string }
  | { type: 'room-list-changed'; campaignId: string }
  | { type: 'active-room'; campaignId: string; roomId: string; roomName: string }
  | {
      type: 'camera-sync'
      campaignId: string
      roomId: string
      camera: { x: number; y: number; z: number }
      from: string
    }
  | { type: 'saved'; roomId: string; updatedAt: string }
  | { type: 'catalog-changed'; campaignId: string }
  | { type: 'room-reloaded'; campaignId: string; roomId: string; from: string }
  | { type: 'error'; message: string }

export type ClientControlMessage =
  | { type: 'switch-room'; roomId: string }
  | { type: 'camera-sync'; roomId: string; camera: { x: number; y: number; z: number } }
