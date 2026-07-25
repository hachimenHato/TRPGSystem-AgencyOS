import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  LoaderCircle,
  LockKeyhole,
  Plus,
  RadioTower,
  RotateCcw,
  Save,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import type { AuthUser, RoomSummary } from '../../shared/types.js'

interface Props {
  user: AuthUser
  campaignId: string
  rooms: RoomSummary[]
  roomId: string
  controlStatus: 'connecting' | 'open' | 'closed'
  saveLabel: string
  onSwitchRoom: (roomId: string) => void
  onCreateRoom: (name: string) => Promise<void>
  onDeleteRoom: (roomId: string) => Promise<void>
  onSave: () => void
  onReload: () => void
  onSyncCamera: () => void
}

const connectionLabel = {
  connecting: '正在重连',
  open: '实时在线',
  closed: '连接中断',
} as const

export function BoardHeader(props: Props) {
  const [createOpen, setCreateOpen] = useState(false)
  const [roomName, setRoomName] = useState('')
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const createWrapRef = useRef<HTMLDivElement>(null)
  const deleteWrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const activeRoom = props.rooms.find((room) => room.id === props.roomId)

  const closeCreate = () => {
    if (creating) return
    setCreateOpen(false)
    setCreateError('')
  }

  const toggleCreate = () => {
    setCreateError('')
    setDeleteOpen(false)
    setCreateOpen((open) => !open)
  }

  const closeDelete = () => {
    if (deleting) return
    setDeleteOpen(false)
    setDeleteError('')
  }

  const toggleDelete = () => {
    setDeleteError('')
    setCreateOpen(false)
    setDeleteOpen((open) => !open)
  }

  useEffect(() => {
    if (!createOpen) return
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
    const onPointerDown = (event: PointerEvent) => {
      if (!createWrapRef.current?.contains(event.target as Node)) closeCreate()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCreate()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [createOpen, creating])

  useEffect(() => {
    if (!deleteOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!deleteWrapRef.current?.contains(event.target as Node)) closeDelete()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDelete()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [deleteOpen, deleting])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const nextName = roomName.trim()
    if (!nextName || creating) return
    setCreating(true)
    setCreateError('')
    try {
      await props.onCreateRoom(nextName)
      setRoomName('')
      setCreateOpen(false)
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : '场景创建失败')
    } finally {
      setCreating(false)
    }
  }

  const confirmDelete = async () => {
    if (!activeRoom || deleting || props.rooms.length <= 1) return
    setDeleting(true)
    setDeleteError('')
    try {
      await props.onDeleteRoom(activeRoom.id)
      setDeleteOpen(false)
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : '场景删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const ConnectionIcon = props.controlStatus === 'connecting'
    ? LoaderCircle
    : props.controlStatus === 'open' ? Wifi : WifiOff

  return (
    <header className="board-header">
      <div className="board-brand">
        <span className="agency-mark"><span /></span>
        <div><b>三角机构</b></div>
      </div>

      <section className="scene-workspace" aria-label="场景工作区">
        <div className="scene-workspace__meta">
          <span>当前场景</span>
          <small>{props.rooms.length} 个场景 · {props.campaignId}</small>
        </div>
        <div className="scene-workspace__controls">
          {props.user.role === 'gm' ? (
            <label className="scene-select-wrap">
              <span className="sr-only">切换当前场景</span>
              <select
                value={props.roomId}
                onChange={(event) => props.onSwitchRoom(event.target.value)}
                aria-label="切换当前场景"
              >
                {props.rooms.map((room) => <option value={room.id} key={room.id}>{room.name}</option>)}
              </select>
            </label>
          ) : (
            <div className="scene-readonly" title={activeRoom?.name}>
              <LockKeyhole aria-hidden="true" />
              <b>{activeRoom?.name ?? '未选择场景'}</b>
            </div>
          )}

          {props.user.role === 'gm' && (
            <div className="scene-command-group">
            <div className="create-room-wrap" ref={createWrapRef}>
              <button
                className="create-room-button"
                type="button"
                onClick={toggleCreate}
                aria-expanded={createOpen}
                aria-haspopup="dialog"
              >
                <Plus aria-hidden="true" />
                <span>新建场景</span>
              </button>
              {createOpen && (
                <form className="create-room-popover" onSubmit={submit} role="dialog" aria-label="新建调查场景">
                  <div className="create-room-popover__titlebar">
                    <span className="agency-mark"><span /></span>
                    <b>新建调查场景</b>
                    <button type="button" onClick={closeCreate} aria-label="关闭新建场景窗口"><X aria-hidden="true" /></button>
                  </div>
                  <label className="create-room-field">
                    <span>场景名称</span>
                    <input
                      ref={inputRef}
                      value={roomName}
                      onChange={(event) => setRoomName(event.target.value)}
                      placeholder="例如：城南档案馆"
                      maxLength={120}
                      aria-invalid={Boolean(createError)}
                    />
                  </label>
                  {createError && <p className="create-room-error" role="alert">{createError}</p>}
                  <div className="create-room-popover__footer">
                    <button type="button" onClick={closeCreate} disabled={creating}>取消</button>
                    <button className="primary-command" type="submit" disabled={!roomName.trim() || creating}>
                      {creating && <LoaderCircle className="spin" aria-hidden="true" />}
                      {creating ? '创建中' : '创建并切换'}
                    </button>
                  </div>
                </form>
              )}
            </div>
            <div className="delete-room-wrap" ref={deleteWrapRef}>
              <button
                className="delete-room-button"
                type="button"
                onClick={toggleDelete}
                disabled={props.rooms.length <= 1}
                title={props.rooms.length <= 1 ? '行动必须至少保留一个场景' : `删除场景：${activeRoom?.name ?? ''}`}
                aria-label="删除当前场景"
                aria-expanded={deleteOpen}
                aria-haspopup="dialog"
              >
                <Trash2 aria-hidden="true" />
              </button>
              {deleteOpen && activeRoom && (
                <div className="delete-room-popover" role="dialog" aria-label="确认删除调查场景">
                  <div className="delete-room-popover__titlebar">
                    <span className="agency-mark"><span /></span>
                    <b>删除调查场景</b>
                    <button type="button" onClick={closeDelete} aria-label="关闭删除场景窗口"><X aria-hidden="true" /></button>
                  </div>
                  <div className="delete-room-popover__body">
                    <b>{activeRoom.name}</b>
                    <p>该场景的画布、自动快照与手动检查点将一并删除，无法撤销。</p>
                    {deleteError && <p className="delete-room-error" role="alert">{deleteError}</p>}
                  </div>
                  <div className="delete-room-popover__footer">
                    <button type="button" onClick={closeDelete} disabled={deleting}>取消</button>
                    <button className="danger-command" type="button" onClick={() => void confirmDelete()} disabled={deleting}>
                      {deleting && <LoaderCircle className="spin" aria-hidden="true" />}
                      {deleting ? '删除中' : '确认删除'}
                    </button>
                  </div>
                </div>
              )}
            </div>
            </div>
          )}
        </div>
      </section>

      <div className="board-header__spacer" />

      <div className={`sync-monitor sync-monitor--${props.controlStatus}`} title={props.saveLabel}>
        <ConnectionIcon className={props.controlStatus === 'connecting' ? 'spin' : ''} aria-hidden="true" />
        <div><b>{connectionLabel[props.controlStatus]}</b><small>{props.saveLabel}</small></div>
      </div>

      {props.user.role === 'gm' && (
        <nav className="header-actions" aria-label="白板命令">
          <button type="button" onClick={props.onSyncCamera} title="将所有玩家切换到总经理当前视角">
            <RadioTower aria-hidden="true" /><span>同步视角</span>
          </button>
          <button type="button" onClick={props.onReload} title="丢弃检查点之后的修改，恢复最近一次手动检查点">
            <RotateCcw aria-hidden="true" /><span>恢复检查点</span>
          </button>
          <button className="header-actions__primary" type="button" onClick={props.onSave} title="在持续自动保存之外，建立一个可恢复的手动检查点">
            <Save aria-hidden="true" /><span>建立检查点</span>
          </button>
        </nav>
      )}

      <div className="user-chip" title="当前 AgencyOS 身份">
        <span className="avatar" style={{ background: props.user.color }}>{props.user.name.slice(0, 1)}</span>
        <div><b>{props.user.name}</b><small>{props.user.role === 'gm' ? '总经理' : '特工'}</small></div>
      </div>
    </header>
  )
}
