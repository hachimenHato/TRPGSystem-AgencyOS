import { useEffect, useState } from 'react'
import type { AuthUser } from '../shared/types.js'
import { TldrawBoard } from './components/TldrawBoard.js'

interface ActionBoardSession {
  user: AuthUser
  campaignId: string
}

export default function App() {
  const [session, setSession] = useState<ActionBoardSession | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    try {
      const marker = 'agency-board:minimap-default-visible:v1'
      if (!window.localStorage.getItem(marker)) {
        window.localStorage.setItem('minimap', 'false')
        window.localStorage.setItem(marker, '1')
      }
    } catch {
      // The navigation panel remains usable when storage is unavailable.
    }
    const controller = new AbortController()
    void fetch('/api/action-board/session', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json() as ActionBoardSession & { error?: string }
        if (!response.ok) throw new Error(data.error ?? `身份读取失败 (${response.status})`)
        setSession(data)
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '无法读取 AgencyOS 身份')
      })
    return () => controller.abort()
  }, [])

  if (error) return <div className="fatal-screen"><span className="agency-mark agency-mark--large" /><h1>行动白板暂不可用</h1><p>{error}</p><button type="button" onClick={() => window.location.reload()}>重新连接</button></div>
  if (!session) return <div className="loading-screen"><span className="agency-mark agency-mark--large pulse" /><b>正在核验机构身份</b><small>连接 AgencyOS 会话与行动权限</small></div>
  return <TldrawBoard user={session.user} campaignId={session.campaignId} />
}
