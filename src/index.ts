import type { Context, Session } from '@luckylillia-dev/plugin-sdk'
import type {} from '@luckylillia-dev/plugin-puppeteer'
import { Config } from './config.js'
import { extractMessageText } from './message.js'
import { sendPreviewShot } from './sender.js'
import { registerWeixinTools } from './tools.js'
import { captureWeixinTarget, detectWeixinTargets, type WeixinTarget } from './weixin.js'

export { Config }
export { detectWeixinTargets } from './weixin.js'
export const name = 'weixin-preview'
export const inject = ['bots', 'commands', 'std:http', 'puppeteer']

const MAX_HISTORY = 5000

export function apply(ctx: Context, config: Config): void {
  const logger = ctx.logger(name)
  const controller = new AbortController()
  const { signal } = controller
  const history = new Map<string, number>()
  const inFlight = new Set<string>()
  const tasks = new Set<Promise<void>>()

  // AI tools for the Harness plugin, when it is installed
  registerWeixinTools(ctx, config, signal)

  ctx.effect(() => async () => {
    controller.abort()
    history.clear()
    inFlight.clear()
    await Promise.allSettled([...tasks])
    tasks.clear()
  })

  function cacheKey(session: Session, target: WeixinTarget): string {
    return JSON.stringify([session.bot.sid, session.isDirect, session.channelId ?? session.userId ?? '', target.key])
  }

  function pruneHistory(now: number): void {
    const ttl = config.cooldown * 1000
    if (ttl <= 0) {
      history.clear()
      return
    }
    for (const [key, timestamp] of history) {
      if (now - timestamp >= ttl) history.delete(key)
    }
  }

  function isCoolingDown(key: string): boolean {
    if (config.cooldown <= 0) return false
    pruneHistory(Date.now())
    return history.has(key)
  }

  function recordCooldown(key: string): void {
    if (config.cooldown <= 0) return
    history.delete(key)
    history.set(key, Date.now())
    if (history.size > MAX_HISTORY) {
      const oldest = history.keys().next().value
      if (oldest !== undefined) history.delete(oldest)
    }
  }

  async function preview(session: Session, target: WeixinTarget, bypassCooldown: boolean): Promise<boolean> {
    const key = cacheKey(session, target)
    if (inFlight.has(key)) return true
    if (!bypassCooldown && isCoolingDown(key)) return false

    inFlight.add(key)
    try {
      const shot = await captureWeixinTarget({ ctx, config, signal }, target)
      if (!shot || signal.aborted) {
        logger.debug('未能生成微信公众号预览：%s', target.url)
        return false
      }
      await sendPreviewShot(ctx, session, target.url, config.linkText, shot, {
        prefix: 'weixin_article',
        loggerName: name,
        signal,
      })
      recordCooldown(key)
      return true
    } finally {
      inFlight.delete(key)
    }
  }

  ctx.on('bot/message', async (session, next) => {
    if (config.autoPreview && session.channelId && session.userId !== session.selfId) {
      const text = extractMessageText(session)
      if (/mp\.weixin\.qq\.com\/s/i.test(text)) {
        const targets: WeixinTarget[] = []
        for (const target of detectWeixinTargets(text)) {
          if (targets.length >= config.maxPerMessage) break
          const key = cacheKey(session, target)
          if (!inFlight.has(key) && !isCoolingDown(key)) targets.push(target)
        }
        if (targets.length) {
          const job = (async () => {
            for (const target of targets) {
              if (signal.aborted) break
              await preview(session, target, false).catch(error => {
                if (!signal.aborted) logger.warn('自动预览微信公众号文章失败 %s：%o', target.url, error)
              })
            }
          })()
          tasks.add(job)
          void job.finally(() => tasks.delete(job))
        }
      }
    }
    return next()
  })

  ctx.command('weixinpreview <url:text>', '预览微信公众号文章链接')
    .alias('微信预览', '公众号预览')
    .action(async ({ session }, url: string) => {
      if (!url?.trim()) return '请在指令后附上微信公众号文章链接。'
      const targets = detectWeixinTargets(url)
      if (!targets.length) return '没有识别到支持的微信公众号文章链接。'
      const target = targets[0]
      const ok = await preview(session, target, true).catch(error => {
        if (!signal.aborted) logger.warn('手动预览微信公众号文章失败 %s：%o', target.url, error)
        return false
      })
      if (!ok) return '微信公众号文章预览生成失败，可能是文章已删除或页面无法访问。'
    })
}
