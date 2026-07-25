import type { AgencyLayer } from './types.js'

type ShapeMeta = Record<string, unknown>

function isAgencyLayer(value: unknown): value is AgencyLayer {
  return value === 'base' || value === 'player' || value === 'gm'
}

function publicFallback(meta: ShapeMeta): Exclude<AgencyLayer, 'gm'> {
  return meta.agencyBackground ? 'base' : 'player'
}

export function getAgencyLayer(meta: ShapeMeta): AgencyLayer {
  return isAgencyLayer(meta.agencyLayer) ? meta.agencyLayer : 'player'
}

export function assignAgencyLayer<T extends ShapeMeta>(meta: T, layer: AgencyLayer): T {
  const { agencyPreviousLayer: _previousLayer, ...rest } = meta
  return {
    ...rest,
    agencyLayer: layer,
    agencyHidden: layer === 'gm',
  } as unknown as T
}

export function hideFromPlayers<T extends ShapeMeta>(meta: T): T {
  const currentLayer = getAgencyLayer(meta)
  const rememberedLayer = isAgencyLayer(meta.agencyPreviousLayer) && meta.agencyPreviousLayer !== 'gm'
    ? meta.agencyPreviousLayer
    : currentLayer === 'gm' ? publicFallback(meta) : currentLayer
  return {
    ...meta,
    agencyLayer: 'gm',
    agencyHidden: true,
    agencyPreviousLayer: rememberedLayer,
  } as unknown as T
}

export function revealToPlayers<T extends ShapeMeta>(meta: T): T {
  const restoredLayer = isAgencyLayer(meta.agencyPreviousLayer) && meta.agencyPreviousLayer !== 'gm'
    ? meta.agencyPreviousLayer
    : publicFallback(meta)
  const { agencyPreviousLayer: _previousLayer, ...rest } = meta
  return {
    ...rest,
    agencyLayer: restoredLayer,
    agencyHidden: false,
  } as unknown as T
}
