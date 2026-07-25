import type { AgencyCatalogAsset, AgencyCatalogCategory, CampaignState, RoomDeleteResult, RoomSummary } from '../shared/types.js'

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  const data = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `请求失败 (${response.status})`)
  return data
}

export function loadCampaign(campaignId: string): Promise<CampaignState> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/rooms`)
}

export function createRoom(campaignId: string, name: string): Promise<RoomSummary> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/rooms`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function deleteRoom(campaignId: string, roomId: string): Promise<RoomDeleteResult> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' })
}

export function saveRoom(roomId: string): Promise<{ roomId: string; updatedAt: string }> {
  return api(`/api/action-board/rooms/${encodeURIComponent(roomId)}/save`, { method: 'POST' })
}

export function reloadRoom(campaignId: string, roomId: string): Promise<{ roomId: string; reloaded: true }> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/rooms/${encodeURIComponent(roomId)}/reload`, { method: 'POST' })
}

export function loadCatalogAssets(campaignId: string): Promise<{ items: AgencyCatalogAsset[] }> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/catalog`)
}

export function createCatalogAsset(campaignId: string, input: {
  category: AgencyCatalogCategory
  label: string
  description: string
  assetId: string
  sourceWidth: number
  sourceHeight: number
  defaultWidth: number
  defaultHeight: number
}): Promise<AgencyCatalogAsset> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/catalog`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function deleteCatalogAsset(campaignId: string, id: string): Promise<{ ok: true }> {
  return api(`/api/action-board/campaigns/${encodeURIComponent(campaignId)}/catalog/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function websocketUrl(path: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}${path}`
}
