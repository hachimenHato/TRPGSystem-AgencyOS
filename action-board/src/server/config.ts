function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} 必须是有效的非负数字`)
  return value
}

export const config = {
  autosaveDebounceMs: numberFromEnv('ACTION_BOARD_AUTOSAVE_DEBOUNCE_MS', 1500),
  autosaveIntervalMs: numberFromEnv('ACTION_BOARD_AUTOSAVE_INTERVAL_MS', 30000),
  roomIdleCloseMs: numberFromEnv('ACTION_BOARD_ROOM_IDLE_CLOSE_MS', 15000),
  maxAssetBytes: numberFromEnv('ACTION_BOARD_MAX_ASSET_BYTES', 20 * 1024 * 1024),
}
