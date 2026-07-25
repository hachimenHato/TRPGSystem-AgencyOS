import { describe, expect, it } from 'vitest'
import { assignAgencyLayer, hideFromPlayers, revealToPlayers } from './layers.js'

describe('agency shape visibility metadata', () => {
  it('restores a player object after GM hiding', () => {
    const hidden = hideFromPlayers({ agencyLayer: 'player', ownerId: '7' })
    expect(hidden).toMatchObject({ agencyLayer: 'gm', agencyHidden: true, agencyPreviousLayer: 'player' })
    expect(revealToPlayers(hidden)).toEqual({ agencyLayer: 'player', agencyHidden: false, ownerId: '7' })
  })

  it('restores base maps to the base layer', () => {
    const hidden = hideFromPlayers({ agencyLayer: 'base', agencyBackground: true })
    expect(revealToPlayers(hidden)).toMatchObject({ agencyLayer: 'base', agencyHidden: false, agencyBackground: true })
  })

  it('makes legacy hidden objects visible on a safe public layer', () => {
    expect(revealToPlayers({ agencyLayer: 'gm', agencyHidden: true })).toEqual({ agencyLayer: 'player', agencyHidden: false })
  })

  it('clears stale restore metadata when a layer is explicitly assigned', () => {
    expect(assignAgencyLayer({ agencyPreviousLayer: 'base' }, 'player')).toEqual({ agencyLayer: 'player', agencyHidden: false })
  })
})
