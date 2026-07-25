import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClientControlMessage, ControlMessage } from '../shared/types.js'
import { websocketUrl } from './api.js'

export function useControlSocket(
  campaignId: string,
  onMessage: (message: ControlMessage) => void
) {
  const socketRef = useRef<WebSocket | null>(null)
  const callbackRef = useRef(onMessage)
  const [status, setStatus] = useState<'connecting' | 'open' | 'closed'>('connecting')
  callbackRef.current = onMessage

  useEffect(() => {
    let disposed = false
    let retryTimer: number | undefined

    const connect = () => {
      if (disposed) return
      setStatus('connecting')
      const socket = new WebSocket(websocketUrl(`/action-board/control/${encodeURIComponent(campaignId)}`))
      socketRef.current = socket
      socket.onopen = () => setStatus('open')
      socket.onmessage = (event) => {
        try {
          callbackRef.current(JSON.parse(event.data) as ControlMessage)
        } catch {
          // 忽略非 JSON 控制帧。
        }
      }
      socket.onclose = () => {
        setStatus('closed')
        if (!disposed) retryTimer = window.setTimeout(connect, 1200)
      }
    }

    connect()
    return () => {
      disposed = true
      if (retryTimer) window.clearTimeout(retryTimer)
      socketRef.current?.close()
    }
  }, [campaignId])

  const send = useCallback((message: ClientControlMessage) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) throw new Error('实时控制通道尚未连接')
    socketRef.current.send(JSON.stringify(message))
  }, [])

  return { send, status }
}
