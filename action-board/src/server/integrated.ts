import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Socket } from 'node:net'
import type { Pool } from 'mysql2/promise'
import { WebSocketServer } from 'ws'
import type { AuthUser } from '../shared/types.js'
import { AuthError, requireGm, sanitizeIdentifier } from './auth.js'
import { config } from './config.js'
import { ControlHub } from './controlHub.js'
import { MysqlRepository } from './mysqlRepository.js'
import { RoomManager } from './roomManager.js'
import { getBookmarkMetadata } from './unfurl.js'

type Next = (error?: unknown) => void
type RequestLike = IncomingMessage & {
  params: Record<string, string>
  query: Record<string, unknown>
  body?: unknown
}
type ResponseLike = {
  status(code: number): ResponseLike
  json(value: unknown): void
  send(value: unknown): void
  set(name: string, value: string): ResponseLike
}
type Handler = (request: RequestLike, response: ResponseLike, next: Next) => void
type ExpressLike = {
  get(path: string, ...handlers: Handler[]): void
  post(path: string, ...handlers: Handler[]): void
  put(path: string, ...handlers: Handler[]): void
  delete(path: string, ...handlers: Handler[]): void
}

export interface ActionBoardServiceOptions {
  app: ExpressLike
  httpServer: HttpServer
  pool: Pool
  resolveUser: (request: IncomingMessage) => Promise<AuthUser>
  rawBodyMiddleware: Handler
  campaignId?: string
  maxAssetBytes?: number
}

function asUserId(value: string): number | null {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function statusCode(error: unknown): number {
  const value = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof value === 'number' && value >= 400 && value < 600 ? value : 500
}

function messageFrom(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '行动白板服务器错误'
}

const CATALOG_CATEGORIES = new Set(['tokens', 'indoor', 'outdoor', 'equipment', 'anomaly'])

function positiveInteger(value: unknown, fallback: number, min = 1, max = 4096): number {
  const parsed = Math.round(Number(value))
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

function asyncHandler(operation: (request: RequestLike, response: ResponseLike) => Promise<void>): Handler {
  return (request, response, next) => {
    void operation(request, response).catch((error) => {
      const status = statusCode(error)
      if (status < 500) response.status(status).json({ error: messageFrom(error) })
      else next(error)
    })
  }
}

function rejectUpgrade(socket: Socket, error: unknown): void {
  if (socket.destroyed) return
  const status = statusCode(error) === 403 ? 403 : 401
  const reason = status === 403 ? 'Forbidden' : 'Unauthorized'
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${reason}`)
  socket.destroy()
}

function requireSessionId(url: URL): string {
  const sessionId = String(url.searchParams.get('sessionId') ?? '').trim()
  if (!sessionId) throw new AuthError('缺少同步会话 ID')
  return sessionId.slice(0, 191)
}

export async function createActionBoardService(options: ActionBoardServiceOptions) {
  const repository = new MysqlRepository(options.pool)
  await repository.init()
  const controlHub = new ControlHub(repository)
  const roomManager = new RoomManager(repository, (roomId, updatedAt) => {
    controlHub.broadcastAll({ type: 'saved', roomId, updatedAt })
  })
  const campaignId = sanitizeIdentifier(options.campaignId ?? 'operation-001', 'operation-001')
  const maxAssetBytes = Math.max(1024, options.maxAssetBytes ?? config.maxAssetBytes)

  options.app.get('/api/action-board/session', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    response.set('Cache-Control', 'private, no-store')
    response.json({ user, campaignId })
  }))

  options.app.get('/api/action-board/campaigns/:campaignId/rooms', asyncHandler(async (request, response) => {
    await options.resolveUser(request)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const rooms = await repository.listRooms(requestedCampaignId)
    const activeRoomId = rooms.find((room) => room.isActive)?.id ?? rooms[0]?.id
    if (!activeRoomId) throw new Error('行动没有可用场景')
    response.set('Cache-Control', 'private, no-store')
    response.json({ campaignId: requestedCampaignId, activeRoomId, rooms })
  }))

  options.app.post('/api/action-board/campaigns/:campaignId/rooms', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const name = String((request.body as { name?: unknown } | undefined)?.name ?? '').trim().slice(0, 120)
    if (!name) {
      const error = new Error('请输入场景名称') as Error & { statusCode: number }
      error.statusCode = 400
      throw error
    }
    const room = await repository.createRoom(requestedCampaignId, name, user.name, asUserId(user.id))
    controlHub.broadcast(requestedCampaignId, { type: 'room-list-changed', campaignId: requestedCampaignId })
    response.status(201).json(room)
  }))

  options.app.delete('/api/action-board/campaigns/:campaignId/rooms/:roomId', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const roomId = sanitizeIdentifier(request.params.roomId)
    const rooms = await repository.listRooms(requestedCampaignId)
    if (!rooms.some((room) => room.id === roomId)) {
      throw Object.assign(new Error('场景不存在'), { statusCode: 404 })
    }
    if (rooms.length <= 1) {
      throw Object.assign(new Error('行动必须至少保留一个场景'), { statusCode: 409 })
    }

    await roomManager.retireRoom(roomId)
    try {
      const result = await repository.deleteRoom(requestedCampaignId, roomId)
      controlHub.broadcast(requestedCampaignId, { type: 'room-list-changed', campaignId: requestedCampaignId })
      if (result.activeChanged) {
        controlHub.broadcast(requestedCampaignId, {
          type: 'active-room',
          campaignId: requestedCampaignId,
          roomId: result.activeRoomId,
          roomName: result.activeRoomName,
        })
      }
      response.json(result)
    } catch (error) {
      roomManager.restoreRoom(roomId)
      throw error
    }
  }))

  options.app.get('/api/action-board/campaigns/:campaignId/catalog', asyncHandler(async (request, response) => {
    await options.resolveUser(request)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    response.set('Cache-Control', 'private, no-store')
    response.json({ items: await repository.listCatalogAssets(requestedCampaignId) })
  }))

  options.app.post('/api/action-board/campaigns/:campaignId/catalog', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const body = (request.body ?? {}) as Record<string, unknown>
    const category = String(body.category ?? '')
    const label = String(body.label ?? '').trim().slice(0, 80)
    const assetId = sanitizeIdentifier(String(body.assetId ?? ''))
    if (!CATALOG_CATEGORIES.has(category) || !label || !assetId) {
      const error = new Error('素材分类、名称或资源无效') as Error & { statusCode: number }
      error.statusCode = 400
      throw error
    }
    const asset = await repository.getAsset(assetId)
    if (!asset || !asset.contentType.startsWith('image/')) {
      const error = new Error('素材图片不存在或格式不受支持') as Error & { statusCode: number }
      error.statusCode = 400
      throw error
    }
    const sourceWidth = positiveInteger(body.sourceWidth, 96)
    const sourceHeight = positiveInteger(body.sourceHeight, 96)
    const item = await repository.createCatalogAsset({
      campaignId: requestedCampaignId,
      category: category as 'tokens' | 'indoor' | 'outdoor' | 'equipment' | 'anomaly',
      label,
      description: String(body.description ?? '').trim().slice(0, 240),
      assetId,
      contentType: asset.contentType,
      sourceWidth,
      sourceHeight,
      defaultWidth: positiveInteger(body.defaultWidth, Math.min(320, sourceWidth), 16, 1024),
      defaultHeight: positiveInteger(body.defaultHeight, Math.min(320, sourceHeight), 16, 1024),
      createdBy: user.name,
      createdByUserId: asUserId(user.id),
    })
    controlHub.broadcast(requestedCampaignId, { type: 'catalog-changed', campaignId: requestedCampaignId })
    response.status(201).json(item)
  }))

  options.app.delete('/api/action-board/campaigns/:campaignId/catalog/:id', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const id = sanitizeIdentifier(request.params.id)
    if (!(await repository.deleteCatalogAsset(requestedCampaignId, id))) {
      const error = new Error('素材目录项不存在') as Error & { statusCode: number }
      error.statusCode = 404
      throw error
    }
    controlHub.broadcast(requestedCampaignId, { type: 'catalog-changed', campaignId: requestedCampaignId })
    response.json({ ok: true })
  }))

  options.app.post('/api/action-board/rooms/:roomId/save', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const roomId = sanitizeIdentifier(request.params.roomId)
    if (!(await repository.roomExists(roomId))) {
      const error = new Error('场景不存在') as Error & { statusCode: number }
      error.statusCode = 404
      throw error
    }
    response.json({ roomId, updatedAt: await roomManager.saveCheckpointNow(roomId) })
  }))

  options.app.post('/api/action-board/campaigns/:campaignId/rooms/:roomId/reload', asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    requireGm(user)
    const requestedCampaignId = sanitizeIdentifier(request.params.campaignId, campaignId)
    const roomId = sanitizeIdentifier(request.params.roomId)
    if (!(await repository.roomBelongsToCampaign(requestedCampaignId, roomId))) {
      const error = new Error('场景不存在') as Error & { statusCode: number }
      error.statusCode = 404
      throw error
    }
    await roomManager.reloadNow(roomId)
    controlHub.broadcast(requestedCampaignId, {
      type: 'room-reloaded',
      campaignId: requestedCampaignId,
      roomId,
      from: user.name,
    })
    response.json({ roomId, reloaded: true })
  }))

  options.app.put('/api/action-board/assets/:id', options.rawBodyMiddleware, asyncHandler(async (request, response) => {
    const user = await options.resolveUser(request)
    const id = sanitizeIdentifier(decodeURIComponent(request.params.id))
    const data = request.body
    if (!Buffer.isBuffer(data) || data.byteLength === 0) {
      const error = new Error('上传内容为空') as Error & { statusCode: number }
      error.statusCode = 400
      throw error
    }
    if (data.byteLength > maxAssetBytes) {
      const error = new Error('上传内容超过白板资源大小限制') as Error & { statusCode: number }
      error.statusCode = 413
      throw error
    }
    await repository.saveAsset({
      id,
      contentType: String(request.headers['content-type'] ?? 'application/octet-stream'),
      data,
      createdBy: user.name,
      createdByUserId: asUserId(user.id),
    })
    response.status(201).json({ ok: true, id })
  }))

  const serveAsset = asyncHandler(async (request, response) => {
    await options.resolveUser(request)
    const id = sanitizeIdentifier(decodeURIComponent(request.params.id))
    const asset = await repository.getAsset(id)
    if (!asset) {
      const error = new Error('资源不存在') as Error & { statusCode: number }
      error.statusCode = 404
      throw error
    }
    response.set('Content-Type', asset.contentType)
    response.set('Content-Security-Policy', "default-src 'none'")
    response.set('Cache-Control', 'private, max-age=86400')
    response.send(asset.data)
  })
  options.app.get('/api/action-board/assets/:id', serveAsset)
  // Migrated snapshots may still contain the standalone project's original URL.
  options.app.get('/uploads/:id', serveAsset)

  options.app.get('/api/action-board/unfurl', asyncHandler(async (request, response) => {
    await options.resolveUser(request)
    const url = String(request.query.url ?? '')
    if (!url) {
      const error = new Error('缺少 URL') as Error & { statusCode: number }
      error.statusCode = 400
      throw error
    }
    response.json(await getBookmarkMetadata(url))
  }))

  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxAssetBytes })
  const upgrade = (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://agencyos.local')
    const connectMatch = /^\/action-board\/connect\/([^/]+)$/.exec(url.pathname)
    const controlMatch = /^\/action-board\/control\/([^/]+)$/.exec(url.pathname)
    if (!connectMatch && !controlMatch) return

    void options.resolveUser(request).then((user) => {
      sockets.handleUpgrade(request, socket, head, (websocket) => {
        if (connectMatch) {
          void (async () => {
            try {
              const roomId = sanitizeIdentifier(decodeURIComponent(connectMatch[1]))
              const sessionId = requireSessionId(url)
              const managed = await roomManager.getOrCreate(roomId)
              managed.room.handleSocketConnect({ sessionId, socket: websocket, meta: { user, roomId } })
            } catch (error) {
              websocket.close(1008, messageFrom(error).slice(0, 120))
            }
          })()
          return
        }
        void (async () => {
          try {
            const requestedCampaignId = sanitizeIdentifier(decodeURIComponent(controlMatch![1]), campaignId)
            await controlHub.connect(requestedCampaignId, websocket, user)
          } catch (error) {
            websocket.close(1008, messageFrom(error).slice(0, 120))
          }
        })()
      })
    }).catch((error) => rejectUpgrade(socket, error))
  }
  options.httpServer.prependListener('upgrade', upgrade)

  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    options.httpServer.removeListener('upgrade', upgrade)
    for (const client of sockets.clients) client.close(1001, 'AgencyOS server shutdown')
    await roomManager.closeAll()
    await repository.close()
    sockets.close()
  }
  options.httpServer.once('close', () => void close())

  return { campaignId, close }
}
