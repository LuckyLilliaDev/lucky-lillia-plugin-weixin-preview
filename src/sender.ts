import { createHash } from 'node:crypto'
import { h, type Bot, type Context, type Session } from '@luckylillia-dev/plugin-sdk'
import type { Shot } from '@luckylillia-dev/plugin-puppeteer'

interface QQMediaApi {
  prepareMediaImage(data: {
    file_name: string
    file_size: number
    content_type: string
    md5: string
    sha1: string
  }): Promise<{ upload_id: string; presigned_url: string }>
  completeMediaImage(data: { upload_id: string; md5: string }): Promise<{ image_id: string; url: string }>
  deleteMediaImage(imageId: string): Promise<unknown>
}

function escapeMarkdownLinkText(text: string): string {
  return text.replace(/[\\[\]]/g, '\\$&')
}

function escapeMarkdownUrl(url: string): string {
  return url.replace(/[()<>\s]/g, ch => encodeURIComponent(ch))
}

async function uploadQQImage(
  ctx: Context,
  bot: Bot,
  png: Buffer,
  prefix: string,
  loggerName: string,
  signal: AbortSignal,
): Promise<{ url: string; dispose: () => Promise<void> }> {
  const api = bot.internal as Partial<QQMediaApi> | undefined
  if (
    !api
    || !['prepareMediaImage', 'completeMediaImage', 'deleteMediaImage'].every(
      fn => typeof api[fn as keyof QQMediaApi] === 'function',
    )
  ) {
    throw new Error('当前宿主不支持 QQ Markdown 素材接口')
  }
  if (png.length > 10 * 1024 * 1024) throw new Error('QQ Markdown 图片超过 10 MB')

  const md5 = createHash('md5').update(png).digest('hex')
  signal.throwIfAborted()
  const prepared = await api.prepareMediaImage!({
    file_name: `${prefix}-${md5}.png`,
    file_size: png.length,
    content_type: 'image/png',
    md5,
    sha1: createHash('sha1').update(png).digest('hex'),
  })
  signal.throwIfAborted()
  if (!prepared.upload_id || !/^https:\/\//i.test(prepared.presigned_url)) {
    throw new Error('QQ 素材接口返回了无效的上传地址')
  }

  let etag: string | null
  try {
    const response = await ctx.std.http(prepared.presigned_url, {
      method: 'PUT',
      data: new Uint8Array(png),
      headers: { 'Content-Type': 'image/png' },
      redirect: 'error',
      timeout: 30_000,
      signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    etag = response.headers.get('etag')
  } catch {
    signal.throwIfAborted()
    throw new Error('上传 QQ Markdown 图片失败')
  }

  const uploadedMd5 = etag?.replace(/^"|"$/g, '').toLowerCase()
  if (uploadedMd5 !== md5) throw new Error('QQ 素材上传的 ETag 与图片 MD5 不一致')

  signal.throwIfAborted()
  const image = await api.completeMediaImage!({ upload_id: prepared.upload_id, md5: uploadedMd5 })
  let disposed = false
  const dispose = async () => {
    if (disposed || !image.image_id) return
    disposed = true
    try {
      await api.deleteMediaImage!(image.image_id)
    } catch (error) {
      if ((error as { code?: number })?.code !== 40035008) {
        ctx.logger(loggerName).warn('清理 QQ 预览素材失败：%s', error instanceof Error ? error.message : String(error))
      }
    }
  }
  if (!image.image_id || !/^qqbot-media:\/\/image\/v1\/[^\s()<>"']+$/.test(image.url)) {
    await dispose()
    throw new Error('QQ 素材接口返回了无效的 Markdown 图片引用')
  }
  return { url: image.url, dispose }
}

export async function sendPreviewShot(
  ctx: Context,
  session: Session,
  url: string,
  linkText: string,
  shot: Shot,
  options: { prefix: string; loggerName: string; signal: AbortSignal },
): Promise<void> {
  const { prefix, loggerName, signal } = options
  if (session.bot.platform === 'qq' && session.bot.features.includes('message.markdown')) {
    let disposeImage: (() => Promise<void>) | undefined
    try {
      const uploaded = await uploadQQImage(ctx, session.bot, shot.buffer, prefix, loggerName, signal)
      disposeImage = uploaded.dispose
      signal.throwIfAborted()
      const label = escapeMarkdownLinkText(linkText || '原始链接')
      const href = escapeMarkdownUrl(url)
      const content = `![预览 #${shot.width}px #${shot.height}px](${uploaded.url})\n\n[${label}](${href})`
      await session.send(h('markdown', {}, content))
      return
    } catch (error) {
      if (signal.aborted) throw error
      ctx.logger(loggerName).warn(
        'QQ Markdown 图片上传失败，回退为普通图片消息：%s',
        error instanceof Error ? error.message : String(error),
      )
    } finally {
      await disposeImage?.()
    }
  }
  signal.throwIfAborted()
  await session.send([h.image(shot.buffer, 'image/png'), h.text('\n' + url)])
}
