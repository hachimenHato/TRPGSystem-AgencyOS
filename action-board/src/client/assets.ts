import {
  AssetRecordType,
  getHashForString,
  type TLAssetStore,
  type TLBookmarkAsset,
} from 'tldraw'

export async function uploadBoardAsset(file: File): Promise<{ id: string; src: string }> {
  const requestedId = `${crypto.randomUUID()}-${file.name}`
  const response = await fetch(`/api/action-board/assets/${encodeURIComponent(requestedId)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  })
  const data = await response.json().catch(() => ({})) as { id?: string; error?: string }
  if (!response.ok || !data.id) throw new Error(data.error ?? `资源上传失败 (${response.status})`)
  return { id: data.id, src: `/api/action-board/assets/${encodeURIComponent(data.id)}` }
}

export function createAssetStore(): TLAssetStore {
  return {
    async upload(_asset, file) {
      const uploaded = await uploadBoardAsset(file)
      return { src: uploaded.src }
    },
    resolve(asset) {
      return asset.props.src
    },
  }
}

export function createBookmarkUnfurler() {
  return async ({ url }: { url: string }): Promise<TLBookmarkAsset> => {
    const asset: TLBookmarkAsset = {
      id: AssetRecordType.createId(getHashForString(url)),
      typeName: 'asset',
      type: 'bookmark',
      meta: {},
      props: { src: url, description: '', image: '', favicon: '', title: '' },
    }
    try {
      const response = await fetch(`/api/action-board/unfurl?url=${encodeURIComponent(url)}`, {
        credentials: 'same-origin',
      })
      if (!response.ok) return asset
      const data = await response.json()
      asset.props.description = data.description ?? ''
      asset.props.image = data.image ?? ''
      asset.props.favicon = data.favicon ?? ''
      asset.props.title = data.title ?? ''
    } catch {
      // 书签预览失败不影响原生书签形状本身。
    }
    return asset
  }
}
