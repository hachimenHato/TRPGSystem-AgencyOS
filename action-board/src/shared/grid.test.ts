import { describe, expect, it } from 'vitest'
import { snapCenterCoordinate } from './grid.js'

describe('机构组件中心吸附', () => {
  it('让几何中心落在网格交点，而不是让左上角落在交点', () => {
    const position = snapCenterCoordinate(16, 60, 16)
    expect(position).toBe(18)
    expect((position + 30) % 16).toBe(0)
  })

  it('兼容奇数尺寸并保持已经对齐的组件不动', () => {
    expect(snapCenterCoordinate(11.5, 41, 16)).toBe(11.5)
  })

  it('无效网格尺寸不改变坐标', () => {
    expect(snapCenterCoordinate(23, 64, 0)).toBe(23)
  })
})
