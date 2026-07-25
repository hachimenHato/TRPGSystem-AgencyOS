import { describe, expect, it } from 'vitest'
import { getBookmarkMetadata, isBlockedBookmarkHostname, isBlockedNetworkAddress, parseBookmarkHtml } from './unfurl.js'

describe('行动白板网址预览', () => {
  it('拒绝本机、私网、链路本地与保留地址', () => {
    expect(isBlockedBookmarkHostname('localhost')).toBe(true)
    expect(isBlockedBookmarkHostname('service.internal')).toBe(true)
    expect(isBlockedNetworkAddress('127.0.0.1')).toBe(true)
    expect(isBlockedNetworkAddress('10.2.3.4')).toBe(true)
    expect(isBlockedNetworkAddress('172.31.2.3')).toBe(true)
    expect(isBlockedNetworkAddress('192.168.2.3')).toBe(true)
    expect(isBlockedNetworkAddress('169.254.1.1')).toBe(true)
    expect(isBlockedNetworkAddress('::1')).toBe(true)
    expect(isBlockedNetworkAddress('fd00::1')).toBe(true)
    expect(isBlockedNetworkAddress('2001:db8::1')).toBe(true)
    expect(isBlockedNetworkAddress('8.8.8.8')).toBe(false)
    expect(isBlockedNetworkAddress('2606:4700:4700::1111')).toBe(false)
  })

  it('把无效或受限地址归类为可读的客户端错误', async () => {
    await expect(getBookmarkMetadata('not-a-url')).rejects.toMatchObject({
      message: '网址格式无效',
      statusCode: 400,
    })
    await expect(getBookmarkMetadata('http://127.0.0.1/private')).rejects.toMatchObject({
      message: '不允许解析此地址',
      statusCode: 400,
    })
  })

  it('按优先级提取 Open Graph 元数据并解析相对资源地址', () => {
    const metadata = parseBookmarkHtml(`
      <!doctype html>
      <html><head>
        <title>普通标题</title>
        <meta name="description" content="普通简介">
        <meta property="og:title" content="机构档案">
        <meta property="og:description" content="  一份\n待核验的档案  ">
        <meta property="og:image" content="/cover.png">
        <link rel="shortcut icon" href="assets/favicon.ico">
      </head></html>
    `, 'https://agency.example/reports/42')

    expect(metadata).toEqual({
      title: '机构档案',
      description: '一份 待核验的档案',
      image: 'https://agency.example/cover.png',
      favicon: 'https://agency.example/reports/assets/favicon.ico',
    })
  })

  it('使用文档标题回退并忽略非 Web 资源地址', () => {
    const metadata = parseBookmarkHtml(`
      <html><head>
        <title>  行动   记录  </title>
        <meta property="og:image" content="javascript:alert(1)">
        <link rel="icon" href="data:image/png;base64,AAAA">
      </head></html>
    `, 'https://agency.example/')

    expect(metadata.title).toBe('行动 记录')
    expect(metadata.image).toBe('')
    expect(metadata.favicon).toBe('')
  })
})
