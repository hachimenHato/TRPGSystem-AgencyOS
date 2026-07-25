import type { AgencyCatalogAsset, AgencyCatalogCategory } from '../shared/types.js'

export interface CatalogImageItem {
  id: string
  category: AgencyCatalogCategory
  label: string
  description: string
  assetUrl: string
  contentType: string
  sourceWidth: number
  sourceHeight: number
  defaultWidth: number
  defaultHeight: number
  builtin: boolean
  gmOnly?: boolean
}

const tileUrls = import.meta.glob('./catalog-assets/kenney-topdown-shooter/tiles/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

const tokenUrls = import.meta.glob('./catalog-assets/kenney-topdown-shooter/tokens/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

function tileDetails(id: number): { category: AgencyCatalogCategory; family: string } {
  if (id <= 20) return { category: 'outdoor', family: '地表纹理' }
  if (id <= 100) return { category: 'outdoor', family: '道路构件' }
  if (id >= 182 && id <= 240) return { category: 'outdoor', family: '街区景观' }
  if ((id >= 241 && id <= 268) || (id >= 287 && id <= 295) || id >= 531) {
    return { category: 'equipment', family: id >= 287 && id <= 295 ? '档案线索' : '外勤物件' }
  }
  if (id <= 181) return { category: 'indoor', family: '建筑构件' }
  if (id <= 332) return { category: 'indoor', family: '室内设施' }
  if (id <= 432) return { category: 'indoor', family: '地面隔断' }
  return { category: 'indoor', family: '家具陈设' }
}

function tilePriority(id: number): number {
  const category = tileDetails(id).category
  const categoryOffset = ({ outdoor: 0, indoor: 10_000, equipment: 20_000, tokens: 30_000, anomaly: 40_000 } as const)[category]
  if (category === 'outdoor') {
    if (id >= 182 && id <= 240) return categoryOffset + id
    if (id <= 20) return categoryOffset + 1_000 + id
    return categoryOffset + 2_000 + id
  }
  if (category === 'indoor') {
    if (id >= 448 && id <= 459) return categoryOffset + id - 448
    if (id >= 474 && id <= 486) return categoryOffset + 100 + id - 474
    if (id >= 505 && id <= 530) return categoryOffset + 200 + id - 505
    if (id >= 433 && id <= 447) return categoryOffset + 300 + id - 433
    if (id >= 460 && id <= 504) return categoryOffset + 400 + id - 460
    if (id >= 269 && id <= 332) return categoryOffset + 1_000 + id
    if (id >= 101 && id <= 181) return categoryOffset + 2_000 + id
    return categoryOffset + 3_000 + id
  }
  return categoryOffset + id
}

const tileItems: CatalogImageItem[] = Object.entries(tileUrls).map(([path, assetUrl]) => {
  const id = Number(/tile_(\d+)\.png$/i.exec(path)?.[1])
  const details = tileDetails(id)
  return {
    id: `kenney-tile-${id}`,
    category: details.category,
    label: `${details.family} ${String(id).padStart(3, '0')}`,
    description: `Kenney Top-down Shooter CC0 素材 · ${details.family}`,
    assetUrl,
    contentType: 'image/png',
    sourceWidth: 64,
    sourceHeight: 64,
    defaultWidth: 64,
    defaultHeight: 64,
    builtin: true,
  }
}).sort((a, b) => tilePriority(Number(a.id.slice('kenney-tile-'.length))) - tilePriority(Number(b.id.slice('kenney-tile-'.length))))

const tokenLabels: Record<string, { label: string; gmOnly?: boolean }> = {
  'agent-blue': { label: '蓝衣调查员' },
  'agent-brown': { label: '便衣调查员' },
  'agent-green': { label: '绿衣调查员' },
  'civilian-old': { label: '年长目击者' },
  hitman: { label: '可疑武装人员', gmOnly: true },
  robot: { label: '自动机械单位', gmOnly: true },
  soldier: { label: '战术行动人员' },
  survivor: { label: '幸存者' },
  zombie: { label: '异常感染者', gmOnly: true },
}

const tokenItems: CatalogImageItem[] = Object.entries(tokenUrls).map(([path, assetUrl]) => {
  const key = /([^/\\]+)\.png$/i.exec(path)?.[1] ?? 'token'
  const details = tokenLabels[key] ?? { label: key }
  return {
    id: `kenney-token-${key}`,
    category: 'tokens',
    label: details.label,
    description: 'Kenney Top-down Shooter CC0 俯视人物 Token',
    assetUrl,
    contentType: 'image/png',
    sourceWidth: 64,
    sourceHeight: 64,
    defaultWidth: 64,
    defaultHeight: 64,
    builtin: true,
    gmOnly: details.gmOnly,
  }
})

export const BUILTIN_CATALOG_IMAGES = [...tokenItems, ...tileItems]

export function asCatalogImageItem(item: AgencyCatalogAsset): CatalogImageItem {
  return {
    id: item.id,
    category: item.category,
    label: item.label,
    description: item.description || `由 ${item.createdBy} 上传`,
    assetUrl: item.assetUrl,
    contentType: item.contentType,
    sourceWidth: item.sourceWidth,
    sourceHeight: item.sourceHeight,
    defaultWidth: item.defaultWidth,
    defaultHeight: item.defaultHeight,
    builtin: false,
  }
}
