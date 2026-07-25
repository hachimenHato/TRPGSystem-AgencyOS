import { lookup } from 'node:dns/promises'
import { request as httpRequest, type IncomingMessage, type RequestOptions as HttpRequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { parse } from 'parse5'

const MAX_URL_LENGTH = 2048
const MAX_HTML_BYTES = 512 * 1024
const REQUEST_TIMEOUT_MS = 5000
const MAX_REDIRECTS = 3

const blockedAddresses = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4')
}
blockedAddresses.addAddress('::', 'ipv6')
blockedAddresses.addAddress('::1', 'ipv6')
for (const [network, prefix] of [
  ['64:ff9b::', 96],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6')
}

type HtmlNode = {
  attrs?: Array<{ name: string; value: string }>
  childNodes?: HtmlNode[]
  nodeName?: string
  tagName?: string
  value?: string
}

type BookmarkMetadata = {
  title: string
  description: string
  image: string
  favicon: string
}

type PageResponse = {
  body: Buffer
  contentType: string
  location: string
  statusCode: number
}

function bookmarkPreviewError(message: string, statusCode: number) {
  const error = new Error(message) as Error & { statusCode: number }
  error.statusCode = statusCode
  return error
}

function normalizedHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

export function isBlockedNetworkAddress(input: string): boolean {
  const address = normalizedHostname(input).split('%')[0]
  const family = isIP(address)
  if (family === 0) return true
  return blockedAddresses.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

export function isBlockedBookmarkHostname(input: string): boolean {
  const hostname = normalizedHostname(input)
  if (!hostname) return true
  if (isIP(hostname)) return isBlockedNetworkAddress(hostname)
  return hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
    || hostname.endsWith('.home.arpa')
}

function parseBookmarkUrl(input: string | URL): URL {
  if (String(input).length > MAX_URL_LENGTH) throw bookmarkPreviewError('网址过长', 400)
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw bookmarkPreviewError('网址格式无效', 400)
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || isBlockedBookmarkHostname(url.hostname)) {
    throw bookmarkPreviewError('不允许解析此地址', 400)
  }
  return url
}

async function resolvePublicAddress(url: URL) {
  const hostname = normalizedHostname(url.hostname)
  if (isIP(hostname)) {
    if (isBlockedNetworkAddress(hostname)) throw bookmarkPreviewError('不允许解析此地址', 400)
    return { address: hostname, family: isIP(hostname) as 4 | 6 }
  }

  const addresses = await lookup(hostname, { all: true, verbatim: true })
  if (addresses.length === 0 || addresses.some(item => isBlockedNetworkAddress(item.address))) {
    throw new Error('目标地址不可用')
  }
  return addresses[0]
}

function consumePageResponse(response: IncomingMessage, resolve: (value: PageResponse) => void, reject: (reason: Error) => void) {
  const statusCode = Number(response.statusCode || 0)
  const location = String(response.headers.location || '')
  const contentType = String(response.headers['content-type'] || '')
  if ([301, 302, 303, 307, 308].includes(statusCode)) {
    response.resume()
    resolve({ body: Buffer.alloc(0), contentType, location, statusCode })
    return
  }
  if (statusCode < 200 || statusCode >= 300) {
    response.resume()
    reject(new Error(`网址预览请求失败（HTTP ${statusCode || '未知'}）`))
    return
  }
  if (contentType && !/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
    response.resume()
    reject(new Error('目标内容不是 HTML 页面'))
    return
  }

  const chunks: Buffer[] = []
  let receivedBytes = 0
  response.on('data', chunk => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    receivedBytes += buffer.length
    if (receivedBytes > MAX_HTML_BYTES) {
      response.destroy(new Error('目标页面超过预览大小限制'))
      return
    }
    chunks.push(buffer)
  })
  response.once('error', reject)
  response.once('end', () => resolve({ body: Buffer.concat(chunks), contentType, location, statusCode }))
}

async function requestPage(url: URL): Promise<PageResponse> {
  const destination = await resolvePublicAddress(url)
  return new Promise((resolve, reject) => {
    const options: HttpRequestOptions = {
      family: destination.family,
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9',
        'Accept-Encoding': 'identity',
        Host: url.host,
        'User-Agent': 'AgencyOS-LinkPreview/1.0',
      },
      hostname: destination.address,
      method: 'GET',
      path: `${url.pathname}${url.search}`,
      port: url.port || undefined,
    }
    const onResponse = (response: IncomingMessage) => consumePageResponse(response, resolve, reject)
    const request = url.protocol === 'https:'
      ? httpsRequest({ ...options, servername: normalizedHostname(url.hostname) }, onResponse)
      : httpRequest(options, onResponse)
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error('网址预览请求超时')))
    request.once('error', reject)
    request.end()
  })
}

async function fetchBookmarkPage(input: string): Promise<{ body: Buffer; contentType: string; finalUrl: URL }> {
  let currentUrl = parseBookmarkUrl(input)
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const response = await requestPage(currentUrl)
    if (![301, 302, 303, 307, 308].includes(response.statusCode)) {
      return { body: response.body, contentType: response.contentType, finalUrl: currentUrl }
    }
    if (!response.location || redirectCount === MAX_REDIRECTS) throw new Error('网址重定向次数过多')
    currentUrl = parseBookmarkUrl(new URL(response.location, currentUrl))
  }
  throw new Error('网址重定向次数过多')
}

function decodeHtml(body: Buffer, contentType: string): string {
  const headerCharset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType)?.[1]
  const documentHead = body.subarray(0, 4096).toString('ascii')
  const metaCharset = /<meta[^>]+charset\s*=\s*["']?([^\s;"'/>]+)/i.exec(documentHead)?.[1]
  try {
    return new TextDecoder(headerCharset || metaCharset || 'utf-8').decode(body)
  } catch {
    return body.toString('utf8')
  }
}

function getAttribute(node: HtmlNode, name: string): string {
  return node.attrs?.find(attribute => attribute.name.toLowerCase() === name)?.value.trim() || ''
}

function nodeText(node: HtmlNode): string {
  if (node.nodeName === '#text') return node.value || ''
  return (node.childNodes || []).map(nodeText).join('')
}

function normalizedText(value: string, maxLength: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function resolvePublicAssetUrl(value: string, baseUrl: URL): string {
  if (!value) return ''
  try {
    const url = new URL(value, baseUrl)
    return ['http:', 'https:'].includes(url.protocol) ? url.toString().slice(0, MAX_URL_LENGTH) : ''
  } catch {
    return ''
  }
}

export function parseBookmarkHtml(html: string, baseUrlInput: string | URL): BookmarkMetadata {
  const baseUrl = baseUrlInput instanceof URL ? baseUrlInput : new URL(baseUrlInput)
  const document = parse(html) as unknown as HtmlNode
  const meta = new Map<string, string>()
  let documentTitle = ''
  let favicon = ''

  const visit = (node: HtmlNode) => {
    if (node.tagName === 'title' && !documentTitle) documentTitle = nodeText(node)
    if (node.tagName === 'meta') {
      const key = (getAttribute(node, 'property') || getAttribute(node, 'name')).toLowerCase()
      const content = getAttribute(node, 'content')
      if (key && content && !meta.has(key)) meta.set(key, content)
    }
    if (node.tagName === 'link' && !favicon) {
      const rel = getAttribute(node, 'rel').toLowerCase().split(/\s+/)
      if (rel.includes('icon')) favicon = getAttribute(node, 'href')
    }
    node.childNodes?.forEach(visit)
  }
  visit(document)

  const first = (...keys: string[]) => keys.map(key => meta.get(key) || '').find(Boolean) || ''
  return {
    title: normalizedText(first('og:title', 'twitter:title') || documentTitle, 300),
    description: normalizedText(first('og:description', 'twitter:description', 'description'), 2000),
    image: resolvePublicAssetUrl(first('og:image:secure_url', 'og:image', 'twitter:image'), baseUrl),
    favicon: resolvePublicAssetUrl(favicon, baseUrl),
  }
}

export async function getBookmarkMetadata(input: string): Promise<BookmarkMetadata> {
  try {
    const page = await fetchBookmarkPage(input)
    return parseBookmarkHtml(decodeHtml(page.body, page.contentType), page.finalUrl)
  } catch (error) {
    if (typeof (error as { statusCode?: unknown } | null)?.statusCode === 'number') throw error
    const message = error instanceof Error && error.message ? error.message : '网址预览请求失败'
    throw bookmarkPreviewError(message, message.includes('超时') ? 504 : 502)
  }
}
