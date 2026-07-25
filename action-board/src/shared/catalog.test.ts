import { describe, expect, it } from 'vitest'
import { AGENCY_CATALOG, AGENCY_CATEGORIES } from './catalog.js'

describe('机构都市组件目录', () => {
  it('覆盖需求中的五类组件且 kind 唯一', () => {
    expect(new Set(AGENCY_CATALOG.map((item) => item.kind)).size).toBe(AGENCY_CATALOG.length)
    expect(new Set(AGENCY_CATALOG.map((item) => item.category))).toEqual(new Set(AGENCY_CATEGORIES.map((item) => item.id)))
    expect(AGENCY_CATALOG.length).toBeGreaterThanOrEqual(50)
  })

  it('严格隔离 GM 异常体和建筑基底组件', () => {
    expect(AGENCY_CATALOG.find((item) => item.kind === 'anomaly-token')).toMatchObject({ gmOnly: true, layer: 'gm' })
    expect(AGENCY_CATALOG.filter((item) => item.category === 'indoor').every((item) => item.gmOnly && item.layer === 'base')).toBe(true)
    expect(AGENCY_CATALOG.filter((item) => item.category === 'outdoor').every((item) => item.gmOnly && item.layer === 'base')).toBe(true)
  })

  it('特工 Token 保持极简字段与玩家层归属', () => {
    const token = AGENCY_CATALOG.find((item) => item.kind === 'agent-token')
    expect(token?.layer).toBe('player')
    expect(token?.gmOnly).toBeFalsy()
  })
})
