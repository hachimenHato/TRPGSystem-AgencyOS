import { describe, expect, it } from 'vitest'
import { BUILTIN_CATALOG_IMAGES } from './catalogAssets.js'

describe('内置开放素材目录', () => {
  it('完整载入 Kenney 俯视素材且 ID 唯一', () => {
    expect(BUILTIN_CATALOG_IMAGES).toHaveLength(533)
    expect(new Set(BUILTIN_CATALOG_IMAGES.map((item) => item.id)).size).toBe(BUILTIN_CATALOG_IMAGES.length)
  })

  it('覆盖人物、室内、街区与外勤分类并提供稳定尺寸', () => {
    const categories = new Set(BUILTIN_CATALOG_IMAGES.map((item) => item.category))
    expect(categories).toEqual(new Set(['tokens', 'indoor', 'outdoor', 'equipment']))
    expect(BUILTIN_CATALOG_IMAGES.every((item) => item.assetUrl && item.defaultWidth > 0 && item.defaultHeight > 0)).toBe(true)
  })
})
