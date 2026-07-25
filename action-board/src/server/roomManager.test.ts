import { DEFAULT_INITIAL_SNAPSHOT, type RoomSnapshot } from '@tldraw/sync-core'
import { describe, expect, it } from 'vitest'
import { normalizeRoomSnapshotGrid } from './roomManager.js'

describe('normalizeRoomSnapshotGrid', () => {
  it('upgrades tldraw default rooms to the 16px indoor grid', () => {
    const normalized = normalizeRoomSnapshotGrid(DEFAULT_INITIAL_SNAPSHOT as RoomSnapshot)
    const document = normalized.documents.find((entry) => entry.state.id === 'document:document')
    expect((document?.state as { gridSize?: number }).gridSize).toBe(16)
  })

  it('preserves the 80px outdoor grid', () => {
    const source = structuredClone(DEFAULT_INITIAL_SNAPSHOT) as RoomSnapshot
    const document = source.documents.find((entry) => entry.state.id === 'document:document')!
    ;(document.state as unknown as { gridSize: number }).gridSize = 80
    expect(normalizeRoomSnapshotGrid(source)).toBe(source)
  })
})
