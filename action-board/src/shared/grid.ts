export function snapCenterCoordinate(position: number, size: number, gridSize: number): number {
  if (!Number.isFinite(position) || !Number.isFinite(size) || !Number.isFinite(gridSize) || gridSize <= 0) return position
  return Math.round((position + size / 2) / gridSize) * gridSize - size / 2
}
