import { describe, expect, it } from 'vitest'
import { MemoryRepository } from './memoryRepository.js'

describe('机构工具库素材目录', () => {
  it('按行动隔离素材并支持删除目录项', async () => {
    const repository = new MemoryRepository()
    const created = await repository.createCatalogAsset({
      campaignId: 'operation-a',
      assetId: 'asset:test',
      category: 'indoor',
      label: '档案柜',
      description: '测试目录项',
      contentType: 'image/png',
      sourceWidth: 64,
      sourceHeight: 64,
      defaultWidth: 96,
      defaultHeight: 96,
      createdBy: '总经理',
      createdByUserId: 1,
    })

    expect(await repository.listCatalogAssets('operation-a')).toEqual([created])
    expect(await repository.listCatalogAssets('operation-b')).toEqual([])
    expect(await repository.deleteCatalogAsset('operation-b', created.id)).toBe(false)
    expect(await repository.deleteCatalogAsset('operation-a', created.id)).toBe(true)
    expect(await repository.listCatalogAssets('operation-a')).toEqual([])
  })
})
