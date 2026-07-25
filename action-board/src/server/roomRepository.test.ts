import { describe, expect, it } from 'vitest'
import { MemoryRepository } from './memoryRepository.js'

describe('action-board room deletion', () => {
  it('switches the active scene before deleting it', async () => {
    const repository = new MemoryRepository()
    const campaignId = 'test-campaign'
    await repository.ensureCampaign(campaignId)
    const extra = await repository.createRoom(campaignId, '备用场景')
    const originalActive = await repository.getActiveRoomId(campaignId)

    const result = await repository.deleteRoom(campaignId, originalActive)

    expect(result).toMatchObject({
      deletedRoomId: originalActive,
      activeRoomId: extra.id,
      activeRoomName: '备用场景',
      activeChanged: true,
    })
    expect(await repository.roomExists(originalActive)).toBe(false)
    expect(await repository.getActiveRoomId(campaignId)).toBe(extra.id)
  })

  it('does not allow deleting the last scene', async () => {
    const repository = new MemoryRepository()
    const campaignId = 'single-scene'
    await repository.ensureCampaign(campaignId)
    const roomId = await repository.getActiveRoomId(campaignId)

    await expect(repository.deleteRoom(campaignId, roomId)).rejects.toMatchObject({
      message: '行动必须至少保留一个场景',
      statusCode: 409,
    })
  })
})
