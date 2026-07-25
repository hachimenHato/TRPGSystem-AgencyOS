import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSync } from '@tldraw/sync'
import {
  atom,
  computed,
  createTLCurrentUser,
  createUserId,
  defaultBindingUtils,
  defaultShapeUtils,
  Tldraw,
  type Editor,
  type TLComponents,
  type TLShape,
  type TLUserPreferences,
  type TLUserStore,
  UserRecordType,
} from 'tldraw'
import 'tldraw/tldraw.css'
import type { AgencyCatalogAsset, AgencyLayer, AuthUser, CampaignState, ControlMessage } from '../../shared/types.js'
import type { AgencyCategoryId } from '../../shared/catalog.js'
import { snapCenterCoordinate } from '../../shared/grid.js'
import { createRoom, deleteRoom, loadCampaign, loadCatalogAssets, reloadRoom, saveRoom, websocketUrl } from '../api.js'
import { createAssetStore, createBookmarkUnfurler } from '../assets.js'
import { useControlSocket } from '../realtime.js'
import { agencyShapeUtils } from '../shapes/AgencyShapeUtil.js'
import { AgencyOverlay, AgencyOverlayContext, getShapeLayer, type LayerVisibility } from './AgencyOverlay.js'
import { BoardHeader } from './BoardHeader.js'

const components: TLComponents = { InFrontOfTheCanvas: AgencyOverlay, Grid: null }
const syncShapeUtils = [...defaultShapeUtils, ...agencyShapeUtils]

const CONTROL_TITLES: Record<string, string> = {
  'quick-actions.undo': '撤销上一步画布编辑',
  'quick-actions.redo': '恢复刚刚撤销的画布编辑',
  'quick-actions.delete': '删除当前选中的可编辑对象',
  'quick-actions.duplicate': '复制当前选中的可编辑对象',
  'minimap.toggle-button': '展开或收起左下角小地图',
  'minimap.zoom-out': '缩小画布视图',
  'minimap.zoom-in': '放大画布视图',
  'minimap.zoom-menu-button': '打开缩放与视图定位菜单',
}

function installControlTitles(editor: Editor): () => void {
  const root = editor.getContainer()
  const apply = () => {
    root.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      const testId = button.dataset.testid ?? ''
      const explicit = CONTROL_TITLES[testId]
      const accessible = button.getAttribute('aria-label')?.trim()
      const text = button.textContent?.replace(/\s+/g, ' ').trim()
      const base = explicit ?? accessible ?? (text && text.length <= 32 ? text : '')
      if (!base) return
      const hint = button.disabled && (testId.endsWith('.delete') || testId.endsWith('.duplicate'))
        ? `${base}（请先选择一个可编辑对象）`
        : base
      if (!button.title || explicit) button.title = hint
    })
  }
  apply()
  const observer = new MutationObserver(apply)
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'disabled'] })
  return () => observer.disconnect()
}

function snapShapeCenterToGrid<T extends TLShape>(editor: Editor, shape: T): T {
  if (!editor.getInstanceState().isGridMode || !String(shape.parentId).startsWith('page:') || shape.rotation !== 0) return shape
  const isCenteredShape = shape.type === 'agency' || Boolean(shape.meta.agencyCatalogCenterSnap)
  if (!isCenteredShape) return shape
  const props = shape.props as { w?: unknown; h?: unknown }
  const width = Number(props.w)
  const height = Number(props.h)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return shape
  const gridSize = editor.getDocumentSettings().gridSize
  const x = snapCenterCoordinate(shape.x, width, gridSize)
  const y = snapCenterCoordinate(shape.y, height, gridSize)
  if (x === shape.x && y === shape.y) return shape
  return { ...shape, x, y }
}

interface CanvasProps {
  campaignId: string
  roomId: string
  user: AuthUser
  editorRef: React.MutableRefObject<Editor | null>
  catalogVersion: number
  onUserColorChange: (color: string) => void
}

const USER_COLOR_STORAGE_PREFIX = 'agency-board:user-color:'

function readUserColor(user: AuthUser): string {
  try {
    const stored = window.localStorage.getItem(`${USER_COLOR_STORAGE_PREFIX}${user.id}`)
    if (stored && /^#[0-9a-f]{6}$/i.test(stored)) return stored
  } catch {
    // A private browsing policy may disable localStorage; presence still works for this session.
  }
  return user.color ?? '#c73343'
}

const CollaborativeCanvas = memo(function CollaborativeCanvas({ campaignId, roomId, user, editorRef, catalogVersion, onUserColorChange }: CanvasProps) {
  const [currentLayer, setCurrentLayer] = useState<AgencyLayer>(user.role === 'gm' ? 'base' : 'player')
  const currentLayerRef = useRef<AgencyLayer>(currentLayer)
  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>({ base: true, player: true, gm: user.role === 'gm' })
  const [gridVisible, setGridVisible] = useState(true)
  const [panelOpen, setPanelOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(true)
  const [paletteCategory, setPaletteCategory] = useState<AgencyCategoryId>('tokens')
  const [paletteQuery, setPaletteQuery] = useState('')
  const [catalogAssets, setCatalogAssets] = useState<AgencyCatalogAsset[]>([])
  const layerVisibility$ = useMemo(() => atom<LayerVisibility>('agency-layer-visibility', layerVisibility), [])
  const selectCurrentLayer = useCallback((layer: AgencyLayer) => {
    currentLayerRef.current = layer
    setCurrentLayer(layer)
  }, [])
  currentLayerRef.current = currentLayer

  useEffect(() => {
    layerVisibility$.set(layerVisibility)
  }, [layerVisibility, layerVisibility$])

  const refreshCatalogAssets = useCallback(async () => {
    const result = await loadCatalogAssets(campaignId)
    setCatalogAssets(result.items)
  }, [campaignId, user.id])

  useEffect(() => {
    void refreshCatalogAssets().catch((error) => console.warn('行动白板素材目录读取失败', error))
  }, [catalogVersion, refreshCatalogAssets])

  const identity = useMemo(() => {
    const userPreferences$ = atom<TLUserPreferences>('triangle-current-user-preferences', {
      id: user.id,
      name: user.name,
      color: readUserColor(user),
    })
    const currentUser = createTLCurrentUser({
      userPreferences: userPreferences$,
      setUserPreferences: (preferences) => {
        const next = { ...preferences, id: user.id, name: user.name }
        userPreferences$.set(next)
        const color = next.color ?? user.color ?? '#c73343'
        try { window.localStorage.setItem(`${USER_COLOR_STORAGE_PREFIX}${user.id}`, color) } catch { /* session-only preference */ }
        onUserColorChange(color)
      },
    })
    const users: TLUserStore = {
      currentUser: computed('triangle-current-user-record', () => {
        const profile = userPreferences$.get()
        return UserRecordType.create({ id: createUserId(user.id), name: user.name, color: profile.color ?? user.color ?? '#c73343' })
      }),
    }
    return { currentUser, users }
  }, [onUserColorChange, user.id, user.name, user.color])
  const assets = useMemo(() => createAssetStore(), [])
  const store = useSync({
    uri: websocketUrl(`/action-board/connect/${encodeURIComponent(roomId)}`),
    assets,
    users: identity.users,
    shapeUtils: syncShapeUtils,
    bindingUtils: defaultBindingUtils,
  })

  const overlayState = useMemo(() => ({
    campaignId,
    user,
    currentLayer,
    setCurrentLayer: selectCurrentLayer,
    layerVisibility,
    setLayerVisibility,
    currentLayerRef,
    gridVisible,
    setGridVisible,
    panelOpen,
    setPanelOpen,
    paletteOpen,
    setPaletteOpen,
    paletteCategory,
    setPaletteCategory,
    paletteQuery,
    setPaletteQuery,
    catalogAssets,
    refreshCatalogAssets,
  }), [campaignId, user, currentLayer, selectCurrentLayer, layerVisibility, gridVisible, panelOpen, paletteOpen, paletteCategory, paletteQuery, catalogAssets, refreshCatalogAssets])

  const onMount = useCallback((editor: Editor) => {
    editorRef.current = editor
    if (user.role === 'gm' && ![16, 80].includes(editor.getDocumentSettings().gridSize)) {
      editor.updateDocumentSettings({ gridSize: 16 })
    }
    const stamp = <T extends { meta: Record<string, unknown> }>(record: T, source: string): T => {
      if (source !== 'user') return record
      const layer = user.role === 'player' ? 'player' : ((record.meta.agencyLayer as AgencyLayer | undefined) ?? currentLayerRef.current)
      return {
        ...record,
        meta: {
          ...record.meta,
          ownerId: user.id,
          ownerName: user.name,
          createdByRole: user.role,
          agencyLayer: layer,
          agencyHidden: Boolean(record.meta.agencyHidden ?? (layer === 'gm')),
        },
      }
    }
    const disposers = [
      installControlTitles(editor),
      editor.sideEffects.registerBeforeCreateHandler('shape', (record, source) => {
        const stamped = stamp(record, source)
        return { ...stamped, isLocked: Boolean(stamped.meta.agencyBackground) }
      }),
      editor.sideEffects.registerBeforeCreateHandler('asset', (record, source) => stamp(record, source)),
      editor.sideEffects.registerBeforeCreateHandler('binding', (record, source) => stamp(record, source)),
      editor.sideEffects.registerBeforeChangeHandler('shape', (previous, next, source) => {
        if (source !== 'user') return next
        const candidate = previous.x !== next.x || previous.y !== next.y
          ? snapShapeCenterToGrid(editor, next)
          : next
        if (user.role === 'gm') return candidate
        return previous.meta.ownerId === user.id && getShapeLayer(previous) === 'player' ? candidate : previous
      }),
      editor.sideEffects.registerBeforeDeleteHandler('shape', (shape, source) => {
        if (source === 'user' && user.role !== 'gm' && (shape.meta.ownerId !== user.id || getShapeLayer(shape) !== 'player')) return false
      }),
    ]
    editor.registerExternalAssetHandler('url', createBookmarkUnfurler())
    return () => {
      for (const dispose of disposers) dispose()
      if (editorRef.current === editor) editorRef.current = null
    }
  }, [editorRef, user.id, user.name, user.role])

  const getShapeVisibility = useCallback((shape: TLShape) => {
    const layer = getShapeLayer(shape)
    if (!layerVisibility$.get()[layer]) return 'hidden' as const
    if (user.role !== 'gm' && layer === 'gm' && shape.meta.agencyHidden) return 'hidden' as const
    return 'inherit' as const
  }, [layerVisibility$, user.role])

  const canvas = useMemo(() => (
    <Tldraw
      store={store}
      user={identity.currentUser}
      shapeUtils={agencyShapeUtils}
      components={components}
      options={{ deepLinks: true }}
      licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
      getShapeVisibility={getShapeVisibility}
      onMount={onMount}
    />
  ), [getShapeVisibility, identity.currentUser, onMount, store])

  return (
    <AgencyOverlayContext.Provider value={overlayState}>
      <div className="canvas-stage">
        {canvas}
      </div>
    </AgencyOverlayContext.Provider>
  )
})

export function TldrawBoard({ user, campaignId }: { user: AuthUser; campaignId: string }) {
  const [campaign, setCampaign] = useState<CampaignState | null>(null)
  const [roomId, setRoomId] = useState('')
  const roomIdRef = useRef(roomId)
  const editorRef = useRef<Editor | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('正在连接')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [catalogVersion, setCatalogVersion] = useState(0)
  const [userColor, setUserColor] = useState(() => readUserColor(user))
  roomIdRef.current = roomId

  const refresh = useCallback(async () => {
    const next = await loadCampaign(campaignId)
    setCampaign(next)
    setRoomId((current) => next.rooms.some((room) => room.id === current) ? current : next.activeRoomId)
    return next
  }, [campaignId, user])

  useEffect(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : '加载行动失败')) }, [refresh])

  const onControlMessage = useCallback((message: ControlMessage) => {
    if (message.type === 'ready') {
      setNotice('同步通道已连接')
    } else if (message.type === 'active-room') {
      setRoomId(message.roomId)
      setNotice(`已切换至 ${message.roomName}`)
      void refresh()
    } else if (message.type === 'room-list-changed') {
      void refresh()
    } else if (message.type === 'camera-sync' && message.roomId === roomIdRef.current && user.role !== 'gm') {
      editorRef.current?.setCamera(message.camera, { animation: { duration: 420 } })
      setNotice(`${message.from} 已同步调查视角`)
    } else if (message.type === 'saved' && message.roomId === roomIdRef.current) {
      setNotice(`自动保存 ${new Date(message.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`)
    } else if (message.type === 'catalog-changed') {
      setCatalogVersion((current) => current + 1)
    } else if (message.type === 'room-reloaded' && message.roomId === roomIdRef.current) {
      setReloadNonce((current) => current + 1)
      setNotice(`${message.from} 已从最近存档重新加载`)
    } else if (message.type === 'error') setNotice(message.message)
  }, [refresh, user.role])
  const control = useControlSocket(campaignId, onControlMessage)

  const switchRoom = (nextRoomId: string) => {
    try { control.send({ type: 'switch-room', roomId: nextRoomId }) } catch (cause) { setNotice(cause instanceof Error ? cause.message : '切换失败') }
  }
  const addRoom = async (name: string) => {
    const room = await createRoom(campaignId, name)
    await refresh()
    switchRoom(room.id)
  }
  const removeRoom = async (targetRoomId: string) => {
    const result = await deleteRoom(campaignId, targetRoomId)
    setRoomId(result.activeRoomId)
    setNotice(`已删除场景，当前为 ${result.activeRoomName}`)
    await refresh()
  }
  const manualSave = () => {
    if (!roomId) return
    setNotice('正在建立检查点…')
    void saveRoom(roomId).then((result) => setNotice(`检查点 ${new Date(result.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`)).catch((cause) => setNotice(cause instanceof Error ? cause.message : '检查点建立失败'))
  }
  const manualReload = () => {
    if (!roomId || user.role !== 'gm') return
    setNotice('正在恢复最近检查点…')
    void reloadRoom(campaignId, roomId)
      .catch((cause) => setNotice(cause instanceof Error ? cause.message : '加载存档失败'))
  }
  const syncCamera = () => {
    const camera = editorRef.current?.getCamera()
    if (!camera || !roomId) return
    try { control.send({ type: 'camera-sync', roomId, camera: { x: camera.x, y: camera.y, z: camera.z } }); setNotice('已向全体特工同步视角') } catch (cause) { setNotice(cause instanceof Error ? cause.message : '同步失败') }
  }

  if (error) return <div className="fatal-screen"><span className="agency-mark agency-mark--large" /><h1>无法进入行动白板</h1><p>{error}</p><button type="button" onClick={() => window.location.reload()}>重新连接</button></div>
  if (!campaign || !roomId) return <div className="loading-screen"><span className="agency-mark agency-mark--large pulse"><span /></span><b>正在载入行动快照</b><small>建立 WebSocket 房间与权限上下文</small></div>

  return (
    <main className="board-shell">
      <BoardHeader
        user={{ ...user, color: userColor }}
        campaignId={campaignId}
        rooms={campaign.rooms}
        roomId={roomId}
        controlStatus={control.status}
        saveLabel={notice}
        onSwitchRoom={switchRoom}
        onCreateRoom={addRoom}
        onDeleteRoom={removeRoom}
        onSave={manualSave}
        onReload={manualReload}
        onSyncCamera={syncCamera}
      />
      <CollaborativeCanvas
        key={`${roomId}:${reloadNonce}`}
        campaignId={campaignId}
        roomId={roomId}
        user={user}
        editorRef={editorRef}
        catalogVersion={catalogVersion}
        onUserColorChange={setUserColor}
      />
    </main>
  )
}
