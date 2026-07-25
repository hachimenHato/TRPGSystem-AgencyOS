import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ImagePlus, Layers3, Search, Trash2, Upload, X } from 'lucide-react'
import { AssetRecordType, createShapeId, getHashForString, useEditor, useValue, type Editor, type TLImageAsset, type TLShape } from 'tldraw'
import { AGENCY_SHAPE_TYPE } from '../../shared/agencySchema.js'
import { AGENCY_CATALOG, AGENCY_CATEGORIES, type AgencyCatalogItem, type AgencyCategoryId } from '../../shared/catalog.js'
import { assignAgencyLayer, getAgencyLayer, hideFromPlayers, revealToPlayers } from '../../shared/layers.js'
import type { AgencyCatalogAsset, AgencyCatalogCategory, AgencyLayer, AuthUser } from '../../shared/types.js'
import { createCatalogAsset, deleteCatalogAsset } from '../api.js'
import { uploadBoardAsset } from '../assets.js'
import { asCatalogImageItem, BUILTIN_CATALOG_IMAGES, type CatalogImageItem } from '../catalogAssets.js'
import { AgencyGlyphPreview } from '../shapes/AgencyVisual.js'

export interface LayerVisibility {
  base: boolean
  player: boolean
  gm: boolean
}

export interface AgencyOverlayState {
  campaignId: string
  user: AuthUser
  currentLayer: AgencyLayer
  setCurrentLayer: (layer: AgencyLayer) => void
  layerVisibility: LayerVisibility
  setLayerVisibility: React.Dispatch<React.SetStateAction<LayerVisibility>>
  currentLayerRef: React.MutableRefObject<AgencyLayer>
  gridVisible: boolean
  setGridVisible: React.Dispatch<React.SetStateAction<boolean>>
  panelOpen: boolean
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  paletteOpen: boolean
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>
  paletteCategory: AgencyCategoryId
  setPaletteCategory: React.Dispatch<React.SetStateAction<AgencyCategoryId>>
  paletteQuery: string
  setPaletteQuery: React.Dispatch<React.SetStateAction<string>>
  catalogAssets: AgencyCatalogAsset[]
  refreshCatalogAssets: () => Promise<void>
}

export const AgencyOverlayContext = createContext<AgencyOverlayState | null>(null)

const layerLabel: Record<AgencyLayer, string> = { base: '基底', player: '玩家', gm: 'GM 异常' }
const categoryLabel: Record<AgencyCatalogCategory, string> = {
  tokens: '行动单位',
  indoor: '室内平面',
  outdoor: '城市街区',
  equipment: '外勤标记',
  anomaly: '异常管控',
}
const IMAGE_PAGE_SIZE = 24

function getAccent(layer: AgencyLayer) {
  return layer === 'gm' ? '#2867c7' : layer === 'player' ? '#c73343' : '#172126'
}

function getCatalogLayer(category: AgencyCatalogCategory, user: AuthUser): AgencyLayer {
  if (user.role === 'player') return 'player'
  if (category === 'indoor' || category === 'outdoor') return 'base'
  return category === 'anomaly' ? 'gm' : 'player'
}

function createCatalogImage(editor: Editor, item: CatalogImageItem, user: AuthUser) {
  if (item.gmOnly && user.role !== 'gm') return
  const layer = getCatalogLayer(item.category, user)
  const assetId = AssetRecordType.createId(getHashForString(`agency-catalog:${item.id}:${item.assetUrl}`))
  if (!editor.getAsset(assetId)) {
    const asset: TLImageAsset = {
      id: assetId,
      typeName: 'asset',
      type: 'image',
      meta: { agencyCatalogItemId: item.id },
      props: {
        name: item.label,
        src: item.assetUrl,
        w: item.sourceWidth,
        h: item.sourceHeight,
        mimeType: item.contentType,
        isAnimated: false,
      },
    }
    editor.createAssets([asset])
  }
  const viewportCenter = editor.getViewportPageBounds().center
  const gridSize = editor.getDocumentSettings().gridSize
  const center = editor.getInstanceState().isGridMode
    ? { x: Math.round(viewportCenter.x / gridSize) * gridSize, y: Math.round(viewportCenter.y / gridSize) * gridSize }
    : viewportCenter
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'image',
    x: center.x - item.defaultWidth / 2,
    y: center.y - item.defaultHeight / 2,
    props: { assetId, w: item.defaultWidth, h: item.defaultHeight },
    meta: {
      ownerId: user.id,
      ownerName: user.name,
      createdByRole: user.role,
      agencyLayer: layer,
      agencyHidden: layer === 'gm',
      agencyCatalogItemId: item.id,
      agencyCatalogCenterSnap: true,
    },
  })
  if (layer === 'base') editor.sendToBack([id])
  editor.select(id)
}

function fitWithin(width: number, height: number, target: number) {
  const scale = target / Math.max(width, height)
  return { width: Math.max(16, Math.round(width * scale)), height: Math.max(16, Math.round(height * scale)) }
}

async function readImageSize(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file)
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
      image.onerror = () => reject(new Error('无法读取图片尺寸'))
      image.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

function createAgencyItem(editor: Editor, item: AgencyCatalogItem, user: AuthUser) {
  if (item.gmOnly && user.role !== 'gm') return
  if (item.kind === 'agent-token') {
    const existing = editor.getCurrentPageShapes().find((shape) => shape.type === AGENCY_SHAPE_TYPE && shape.props.kind === item.kind && shape.meta.ownerId === user.id)
    if (existing) {
      editor.select(existing.id).zoomToSelection({ animation: { duration: 260 } })
      return
    }
  }
  const layer = user.role === 'player' ? 'player' : item.layer
  const center = editor.getViewportPageBounds().center
  const gridSize = editor.getDocumentSettings().gridSize
  const shouldSnap = editor.getInstanceState().isGridMode
  const targetCenter = shouldSnap
    ? { x: Math.round(center.x / gridSize) * gridSize, y: Math.round(center.y / gridSize) * gridSize }
    : center
  const id = createShapeId()
  let label = item.kind === 'agent-token' ? user.name : item.shortLabel
  if (item.kind === 'numbered-point') {
    const count = editor.getCurrentPageShapes().filter((shape) => shape.type === AGENCY_SHAPE_TYPE && shape.props.kind === item.kind).length
    label = String(count + 1)
  }
  editor.createShape({
    id,
    type: AGENCY_SHAPE_TYPE,
    x: targetCenter.x - item.defaultSize.w / 2,
    y: targetCenter.y - item.defaultSize.h / 2,
    isLocked: false,
    props: { ...item.defaultSize, kind: item.kind, label, accent: getAccent(layer) },
    meta: {
      ownerId: user.id,
      ownerName: user.name,
      createdByRole: user.role,
      agencyLayer: layer,
      agencyHidden: layer === 'gm',
    },
  })
  if (layer === 'base') editor.sendToBack([id])
  editor.select(id)
}

function CatalogUploadPanel({ category, onClose }: { category: AgencyCatalogCategory; onClose: () => void }) {
  const state = useContext(AgencyOverlayContext)!
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [sourceSize, setSourceSize] = useState({ width: 96, height: 96 })
  const [label, setLabel] = useState('')
  const [description, setDescription] = useState('')
  const [placement, setPlacement] = useState<'marker' | 'tile' | 'region'>(category === 'indoor' || category === 'outdoor' ? 'tile' : 'marker')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const previewUrl = useMemo(() => file ? URL.createObjectURL(file) : '', [file])

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const selectFile = async (next: File | null) => {
    if (!next) return
    if (!next.type.startsWith('image/')) {
      setError('请选择 PNG、JPG、WebP 或 SVG 图片')
      return
    }
    setError('')
    setFile(next)
    setLabel((current) => current || next.name.replace(/\.[^.]+$/, '').slice(0, 80))
    try {
      setSourceSize(await readImageSize(next))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取图片')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!file || !label.trim() || uploading) return
    setUploading(true)
    setError('')
    try {
      const uploaded = await uploadBoardAsset(file)
      const target = placement === 'marker' ? 96 : placement === 'tile' ? 160 : 320
      const fitted = fitWithin(sourceSize.width, sourceSize.height, target)
      await createCatalogAsset(state.campaignId, {
        category,
        label: label.trim(),
        description: description.trim(),
        assetId: uploaded.id,
        sourceWidth: sourceSize.width,
        sourceHeight: sourceSize.height,
        defaultWidth: fitted.width,
        defaultHeight: fitted.height,
      })
      await state.refreshCatalogAssets()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '素材上传失败')
    } finally {
      setUploading(false)
    }
  }

  return (
    <form className="catalog-upload-panel" onSubmit={submit}>
      <header><b>上传至 {categoryLabel[category]}</b><button type="button" onClick={onClose} aria-label="关闭素材上传"><X aria-hidden="true" /></button></header>
      <div className="catalog-upload-panel__body">
        <input ref={inputRef} hidden type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(event) => void selectFile(event.target.files?.[0] ?? null)} />
        <button className="catalog-file-picker" type="button" onClick={() => inputRef.current?.click()}>
          {previewUrl ? <img src={previewUrl} alt="素材预览" /> : <ImagePlus aria-hidden="true" />}
          <span><b>{file ? file.name : '选择图片文件'}</b><small>{file ? `${sourceSize.width} × ${sourceSize.height}px` : 'PNG / JPG / WebP / SVG'}</small></span>
        </button>
        <label><span>素材名称</span><input value={label} onChange={(event) => setLabel(event.target.value)} maxLength={80} placeholder="例如：证物箱" /></label>
        <label><span>用途说明</span><input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={240} placeholder="可选" /></label>
        <label><span>默认尺寸</span><select value={placement} onChange={(event) => setPlacement(event.target.value as typeof placement)}><option value="marker">图标 / Token · 96</option><option value="tile">图片瓷砖 · 160</option><option value="region">区域底图 · 320</option></select></label>
        {error && <p className="catalog-upload-error" role="alert">{error}</p>}
      </div>
      <footer><button type="button" onClick={onClose} disabled={uploading}>取消</button><button className="primary" type="submit" disabled={!file || !label.trim() || uploading}>{uploading ? '上传中…' : '加入工具库'}</button></footer>
    </form>
  )
}

function Palette() {
  const editor = useEditor()
  const state = useContext(AgencyOverlayContext)!
  const open = state.paletteOpen
  const category = state.paletteCategory
  const query = state.paletteQuery
  const inputRef = useRef<HTMLInputElement>(null)
  const [assetPage, setAssetPage] = useState(0)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState('')
  const [deleting, setDeleting] = useState(false)
  const togglePalette = () => {
    const next = !open
    state.setPaletteOpen(next)
    if (next && window.innerWidth <= 620) state.setPanelOpen(false)
  }
  const categories = useMemo(() => AGENCY_CATEGORIES.filter((candidate) =>
    AGENCY_CATALOG.some((item) => item.category === candidate.id && (!item.gmOnly || state.user.role === 'gm'))
  ), [state.user.role])

  const items = useMemo(() => AGENCY_CATALOG.filter((item) => {
    if (item.gmOnly && state.user.role !== 'gm') return false
    if (query.trim()) return `${item.label}${item.description}`.includes(query.trim())
    return item.category === category
  }), [category, query, state.user.role])

  const catalogImages = useMemo(() => [
    ...state.catalogAssets.map(asCatalogImageItem),
    ...BUILTIN_CATALOG_IMAGES,
  ].filter((item) => {
    if (state.user.role !== 'gm' && (item.gmOnly || item.category === 'indoor' || item.category === 'outdoor' || item.category === 'anomaly')) return false
    const trimmedQuery = query.trim().toLocaleLowerCase('zh-CN')
    if (trimmedQuery) return `${item.label}${item.description}${item.id}`.toLocaleLowerCase('zh-CN').includes(trimmedQuery)
    return item.category === category
  }), [category, query, state.catalogAssets, state.user.role])

  useEffect(() => {
    setAssetPage(0)
    setPendingDeleteId('')
  }, [category, query])

  const pageCount = Math.max(1, Math.ceil(catalogImages.length / IMAGE_PAGE_SIZE))
  const visibleCatalogImages = catalogImages.slice(assetPage * IMAGE_PAGE_SIZE, (assetPage + 1) * IMAGE_PAGE_SIZE)
  const pendingDelete = state.catalogAssets.find((item) => item.id === pendingDeleteId)

  const removeCatalogItem = async () => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      await deleteCatalogAsset(state.campaignId, pendingDelete.id)
      await state.refreshCatalogAssets()
      setPendingDeleteId('')
    } finally {
      setDeleting(false)
    }
  }

  const importBaseMap = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file || state.user.role !== 'gm') return
    const before = new Set(editor.getCurrentPageShapeIds())
    const previousLayer = state.currentLayerRef.current
    state.currentLayerRef.current = 'base'
    try {
      await editor.putExternalContent({ type: 'files', files: [file], point: editor.getViewportPageBounds().center })
      const added = [...editor.getCurrentPageShapeIds()].filter((id) => !before.has(id))
      if (added.length) {
        editor.updateShapes(added.map((id) => {
          const shape = editor.getShape(id)!
          return { id, type: shape.type, isLocked: true, meta: { ...shape.meta, agencyLayer: 'base', agencyHidden: false, agencyBackground: true } }
        }))
        editor.sendToBack(added)
      }
    } finally {
      state.currentLayerRef.current = previousLayer
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <aside className={`agency-palette ${open ? 'open' : 'closed'}`} onPointerDown={(event) => event.stopPropagation()}>
      <button className="palette-handle" type="button" onClick={togglePalette} aria-label={open ? '收起机构工具库' : '展开机构工具库'}>
        <span className="agency-mark"><span /></span><b>机构工具库</b>{open ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      {open && <div className="palette-body">
        <label className="palette-search"><Search aria-hidden="true" /><input value={query} onChange={(event) => state.setPaletteQuery(event.target.value)} placeholder="搜索都市组件" aria-label="搜索都市组件" /></label>
        {!query && <nav className="palette-tabs" aria-label="工具分类">
          {categories.map((item) => <button key={item.id} type="button" title={item.hint} className={category === item.id ? 'active' : ''} onClick={() => { state.setPaletteCategory(item.id); setUploadOpen(false) }}>{item.label}</button>)}
        </nav>}
        <div className="palette-catalog-scroll">
          {catalogImages.length > 0 && <>
            <div className="catalog-section-heading"><b>图像素材</b><small>{catalogImages.length} 项</small></div>
            <div className="catalog-image-grid">
              {visibleCatalogImages.map((item) => <div className={`catalog-image-card ${item.builtin ? 'builtin' : 'custom'}`} key={item.id}>
                <button className="catalog-image-card__main" type="button" title={item.description} onClick={() => createCatalogImage(editor, item, state.user)}>
                  <span className="catalog-image-card__preview"><img loading="lazy" src={item.assetUrl} alt="" /></span>
                  <span><b>{item.label}</b><small>{item.builtin ? '开放素材' : '机构上传'}</small></span>
                </button>
                {!item.builtin && state.user.role === 'gm' && <button className="catalog-image-card__remove" type="button" title="从工具库移除" aria-label={`移除 ${item.label}`} onClick={() => setPendingDeleteId(item.id)}><Trash2 aria-hidden="true" /></button>}
              </div>)}
            </div>
            {pageCount > 1 && <nav className="catalog-pagination" aria-label="图像素材分页"><button type="button" disabled={assetPage === 0} onClick={() => setAssetPage((page) => Math.max(0, page - 1))}><ChevronLeft aria-hidden="true" /></button><span>{assetPage + 1} / {pageCount}</span><button type="button" disabled={assetPage >= pageCount - 1} onClick={() => setAssetPage((page) => Math.min(pageCount - 1, page + 1))}><ChevronRight aria-hidden="true" /></button></nav>}
          </>}
          {items.length > 0 && <>
            <div className="catalog-section-heading"><b>机构制式组件</b><small>{items.length}</small></div>
            <div className="palette-items">
              {items.map((item) => <button key={item.kind} type="button" title={item.description} onClick={() => createAgencyItem(editor, item, state.user)}>
                <span className={`catalog-glyph catalog-glyph--${item.category}`}><AgencyGlyphPreview kind={item.kind} label={item.shortLabel} accent={getAccent(item.layer)} /></span>
                <span><b>{item.label}</b><small>{layerLabel[item.layer]}</small></span>
              </button>)}
            </div>
          </>}
          {items.length === 0 && catalogImages.length === 0 && <p className="empty-message">没有匹配的机构组件</p>}
        </div>
        {pendingDelete && <div className="catalog-delete-confirm"><span>从工具库移除“{pendingDelete.label}”？</span><div><button type="button" onClick={() => setPendingDeleteId('')} disabled={deleting}>取消</button><button className="danger" type="button" onClick={() => void removeCatalogItem()} disabled={deleting}>{deleting ? '移除中…' : '确认移除'}</button></div></div>}
        {state.user.role === 'gm' && <>
          {uploadOpen ? <CatalogUploadPanel category={category} onClose={() => setUploadOpen(false)} /> : <button className="catalog-upload-trigger" type="button" onClick={() => setUploadOpen(true)}><ImagePlus aria-hidden="true" /><b>上传到“{categoryLabel[category]}”</b><small>图标、Token、图片瓷砖或区域底图</small></button>}
          <input ref={inputRef} hidden type="file" accept="image/*" onChange={(event) => void importBaseMap(event.target.files)} />
          <button className="import-basemap" type="button" onClick={() => inputRef.current?.click()}><Upload aria-hidden="true" /><b>导入城市 / 户型底图</b><small>自动锁定并置于最底层</small></button>
        </>}
      </div>}
    </aside>
  )
}

function LayerPanel() {
  const editor = useEditor()
  const state = useContext(AgencyOverlayContext)!
  const open = state.panelOpen
  const selected = useValue('selected agency shapes', () => editor.getSelectedShapes(), [editor])
  const gridSize = useValue('grid size', () => editor.getDocumentSettings().gridSize, [editor])
  const isGridMode = useValue('grid mode', () => editor.getInstanceState().isGridMode, [editor])
  const togglePanel = () => {
    const next = !open
    state.setPanelOpen(next)
    if (next && window.innerWidth <= 620) state.setPaletteOpen(false)
  }

  const toggleLayer = (layer: AgencyLayer) => state.setLayerVisibility((current) => ({ ...current, [layer]: !current[layer] }))
  const setSelectedLayer = (layer: AgencyLayer) => {
    if (state.user.role !== 'gm' || selected.length === 0) return
    editor.updateShapes(selected.map((shape) => ({
      id: shape.id,
      type: shape.type,
      isLocked: Boolean(shape.meta.agencyBackground),
      meta: assignAgencyLayer(shape.meta, layer),
    })))
    if (layer === 'base') editor.sendToBack(selected.map((shape) => shape.id))
  }
  const setHidden = (hidden: boolean) => {
    if (state.user.role !== 'gm') return
    editor.updateShapes(selected.map((shape) => ({
      id: shape.id,
      type: shape.type,
      meta: hidden ? hideFromPlayers(shape.meta) : revealToPlayers(shape.meta),
    })))
  }
  const setGrid = (size: 16 | 80) => {
    if (state.user.role !== 'gm') return
    editor.updateDocumentSettings({ gridSize: size })
    state.setGridVisible(true)
  }
  const toggleGridSnap = () => editor.updateInstanceState({ isGridMode: !isGridMode })

  return (
    <section className={`layer-panel ${open ? 'open' : ''}`} onPointerDown={(event) => event.stopPropagation()}>
      <button className="layer-panel__toggle" type="button" onClick={togglePanel} aria-expanded={open}>
        <span><Layers3 aria-hidden="true" /></span><b>图层与网格</b>{open ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
      </button>
      {open && <div className="layer-panel__body">
        <div className="panel-caption"><span>可见图层</span><small>仅影响当前视角</small></div>
        <div className="layer-rows">
          {(['base','player','gm'] as AgencyLayer[]).map((layer) => <button key={layer} type="button" disabled={layer === 'gm' && state.user.role !== 'gm'} onClick={() => toggleLayer(layer)}>
            <span className={`layer-color layer-color--${layer}`} /><b>{layerLabel[layer]}</b><i>{state.layerVisibility[layer] ? '显示' : '隐藏'}</i>
          </button>)}
        </div>
        {state.user.role === 'gm' && <>
          <div className="panel-caption"><span>新建内容进入</span><small>{layerLabel[state.currentLayer]}</small></div>
          <div className="layer-targets">{(['base','player','gm'] as AgencyLayer[]).map((layer) => <button key={layer} className={state.currentLayer === layer ? 'active' : ''} type="button" onPointerDown={(event) => { event.stopPropagation(); state.setCurrentLayer(layer) }}>{layerLabel[layer]}</button>)}</div>
          <div className="selected-actions">
            <span>{selected.length ? `已选 ${selected.length} 个对象` : '选择对象后可调整归属'}</span>
            <div><button disabled={!selected.length} onClick={() => setSelectedLayer('base')}>设为基底</button><button disabled={!selected.length} onClick={() => setHidden(true)}>GM 隐藏</button><button disabled={!selected.length} onClick={() => setHidden(false)}>向玩家显示</button></div>
          </div>
        </>}
        <div className="panel-caption"><span>标准网格</span><small>{gridSize}px · 显示与吸附独立</small></div>
        <div className="grid-switch"><button disabled={state.user.role !== 'gm'} className={gridSize === 16 ? 'active' : ''} onClick={() => setGrid(16)}><b>室内精细</b><small>16 px</small></button><button disabled={state.user.role !== 'gm'} className={gridSize === 80 ? 'active' : ''} onClick={() => setGrid(80)}><b>室外街区</b><small>80 px</small></button></div>
        <div className="grid-toggles">
          <button type="button" className={state.gridVisible ? 'active' : ''} onClick={() => state.setGridVisible((visible) => !visible)}><span className="toggle-dot" /><b>显示网格</b><small>{state.gridVisible ? '已显示' : '已隐藏'}</small></button>
          <button type="button" className={isGridMode ? 'active' : ''} onClick={toggleGridSnap}><span className="toggle-dot" /><b>吸附网格</b><small>{isGridMode ? '已吸附' : '自由移动'}</small></button>
        </div>
      </div>}
    </section>
  )
}

function GridOverlay() {
  const editor = useEditor()
  const state = useContext(AgencyOverlayContext)!
  const grid = useValue('agency visible grid', () => {
    const camera = editor.getCamera()
    const origin = editor.pageToViewport({ x: 0, y: 0 })
    const step = editor.getDocumentSettings().gridSize * camera.z
    return { x: origin.x, y: origin.y, step }
  }, [editor])

  const visible = state.gridVisible && grid.step >= 4
  const style = {
    '--grid-x': `${grid.x}px`,
    '--grid-y': `${grid.y}px`,
    '--grid-step': `${grid.step}px`,
    '--grid-major-step': `${grid.step * 5}px`,
  } as CSSProperties
  return <div className={`agency-grid-overlay ${visible ? 'is-visible' : ''}`} style={style} aria-hidden="true" />
}

function GmHiddenBadges() {
  const editor = useEditor()
  const state = useContext(AgencyOverlayContext)!
  const badges = useValue('GM hidden object badges', () => {
    if (state.user.role !== 'gm') return []
    return editor.getCurrentPageShapes().flatMap((shape) => {
      if (!shape.meta.agencyHidden) return []
      const bounds = editor.getShapePageBounds(shape)
      if (!bounds) return []
      const point = editor.pageToViewport({ x: bounds.maxX, y: bounds.minY })
      return [{ id: shape.id, x: point.x, y: point.y }]
    })
  }, [editor, state.user.role])

  if (!badges.length) return null
  return <div className="gm-hidden-badges" aria-hidden="true">
    {badges.map((badge) => <span key={badge.id} style={{ transform: `translate(${badge.x}px, ${badge.y}px) translate(-100%, -2px)` }}>GM 隐藏</span>)}
  </div>
}

export function AgencyOverlay() {
  return <><GridOverlay /><GmHiddenBadges /><Palette /><LayerPanel /></>
}

export function getShapeLayer(shape: TLShape): AgencyLayer {
  return getAgencyLayer(shape.meta)
}
