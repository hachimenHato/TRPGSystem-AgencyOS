import type { WebSocket } from 'ws'
import type { AuthUser, ClientControlMessage, ControlMessage } from '../shared/types.js'
import { requireGm } from './auth.js'
import type { BoardRepository } from './repository.js'

interface ControlClient {
  socket: WebSocket
  user: AuthUser
}

export class ControlHub {
  private campaigns = new Map<string, Set<ControlClient>>()

  constructor(private repository: BoardRepository) {}

  async connect(campaignId: string, socket: WebSocket, user: AuthUser): Promise<void> {
    const rooms = await this.repository.listRooms(campaignId)
    const activeRoomId = rooms.find((room) => room.isActive)?.id ?? rooms[0]?.id
    if (!activeRoomId) throw new Error('行动没有可用场景')
    const clients = this.campaigns.get(campaignId) ?? new Set<ControlClient>()
    const client = { socket, user }
    clients.add(client)
    this.campaigns.set(campaignId, clients)
    socket.on('close', () => {
      clients.delete(client)
      if (clients.size === 0) this.campaigns.delete(campaignId)
    })
    socket.on('message', (data) => void this.onMessage(campaignId, client, data.toString()))
    this.send(socket, {
      type: 'ready',
      campaignId,
      activeRoomId,
    })
  }

  private async onMessage(campaignId: string, client: ControlClient, raw: string): Promise<void> {
    try {
      const message = JSON.parse(raw) as ClientControlMessage
      requireGm(client.user)
      if (message.type === 'switch-room') {
        if (!(await this.repository.roomBelongsToCampaign(campaignId, message.roomId))) {
          throw new Error('场景不存在或不属于当前行动')
        }
        await this.repository.setActiveRoom(campaignId, message.roomId)
        const room = (await this.repository.listRooms(campaignId)).find((item) => item.id === message.roomId)!
        this.broadcast(campaignId, { type: 'active-room', campaignId, roomId: room.id, roomName: room.name })
        return
      }
      if (message.type === 'camera-sync') {
        this.broadcast(campaignId, {
          type: 'camera-sync',
          campaignId,
          roomId: message.roomId,
          camera: message.camera,
          from: client.user.name,
        })
      }
    } catch (error) {
      this.send(client.socket, { type: 'error', message: error instanceof Error ? error.message : '控制消息处理失败' })
    }
  }

  broadcast(campaignId: string, message: ControlMessage): void {
    for (const client of this.campaigns.get(campaignId) ?? []) this.send(client.socket, message)
  }

  broadcastAll(message: ControlMessage): void {
    for (const clients of this.campaigns.values()) {
      for (const client of clients) this.send(client.socket, message)
    }
  }

  private send(socket: WebSocket, message: ControlMessage): void {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
  }
}
