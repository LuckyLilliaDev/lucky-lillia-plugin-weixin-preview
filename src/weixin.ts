import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { PuppeteerApi, Shot } from '@luckylillia-dev/plugin-puppeteer'
import type { Config } from './config.js'

export interface WeixinTarget {
  kind: 'article'
  url: string
  key: string
}

const ARTICLE = /https?:\/\/mp\.weixin\.qq\.com\/s(?:\/[\w-]+|\?[^\s"'<>）】，。；：！？]+)/gi
const TRAILING_JUNK = /[.,;:!?'")\]}>]+$/
const CONTENT = ['#img-content', '#page-content', '.rich_media_area_primary']
const NOISE = ['#js_pc_qr_code', '.qr_code_pc_outer', '#js_bottom_ad_area', '.reward_area', '#js_temp_bottom_area']

export function detectWeixinTargets(text: string): WeixinTarget[] {
  const targets: WeixinTarget[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(ARTICLE)) {
    const url = m[0].replace(TRAILING_JUNK, '').replace(/&amp;/g, '&')
    const key = 'weixin:' + (url.match(/\/s\/([\w-]+)/)?.[1] ?? url.match(/[?&]sn=(\w+)/)?.[1] ?? url)
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ kind: 'article', url, key })
  }
  return targets
}

export interface WeixinRenderEnv {
  ctx: Context
  config: Config
  signal: AbortSignal
}

type Page = Parameters<Parameters<PuppeteerApi['withPage']>[0]>[0]

/** Opens an article and readies it: lazy images loaded, QR codes and ads gone. False when it shows no article */
async function openArticle(pup: PuppeteerApi, page: Page, config: Config, url: string): Promise<boolean> {
  await pup.goto(page, url, config.timeout)
  if (!await pup.waitAny(page, CONTENT, Math.min(config.timeout, 15_000))) return false

  await pup.autoScroll(page)
  await page.evaluate(async () => {
    const pending: Promise<void>[] = []
    document.querySelectorAll<HTMLImageElement>('img[data-src]').forEach(img => {
      if (!img.src || img.src.startsWith('data:')) {
        img.src = img.dataset.src!
        pending.push(new Promise<void>(resolve => {
          if (img.complete) return resolve()
          const done = () => resolve()
          img.addEventListener('load', done, { once: true })
          img.addEventListener('error', done, { once: true })
        }))
      }
      img.style.visibility = 'visible'
    })
    if (pending.length) {
      await Promise.race([
        Promise.all(pending),
        new Promise(resolve => setTimeout(resolve, 3_000)),
      ])
    }
  }).catch(() => {})

  await pup.removeElements(page, NOISE)
  return true
}

const pageOptions = (config: Config, target: WeixinTarget, signal: AbortSignal) => ({
  width: config.viewportWidth,
  height: 900,
  scale: config.scale,
  proxyTarget: target.url,
  signal,
})

export async function captureWeixinTarget(env: WeixinRenderEnv, target: WeixinTarget): Promise<Shot | null> {
  const { ctx, config, signal } = env
  const pup = ctx.get('puppeteer') as PuppeteerApi

  return pup.withPage(async page => {
    signal.throwIfAborted()
    if (!await openArticle(pup, page, config, target.url)) return null
    await pup.styleElements(page, { '#img-content': 'padding-left:32px;padding-right:32px' })

    return pup.capturePage(page, CONTENT, 'first', {
      width: config.viewportWidth,
      maxHeight: config.maxHeight,
      maxBytes: config.maxBytes * 1024,
      scale: config.scale,
      timeout: config.timeout,
      padding: 8,
      background: '#ffffff',
      signal,
    })
  }, pageOptions(config, target, signal))
}

export interface WeixinArticle {
  title: string
  author: string
  text: string
}

/** An article's title, account and text, read the way it is shown */
export async function readWeixinTarget(env: WeixinRenderEnv, target: WeixinTarget): Promise<WeixinArticle | null> {
  const { ctx, config, signal } = env
  const pup = ctx.get('puppeteer') as PuppeteerApi

  return pup.withPage(async page => {
    signal.throwIfAborted()
    if (!await openArticle(pup, page, config, target.url)) return null
    return page.evaluate((selectors: string[]) => {
      const text = (selector: string) => (document.querySelector(selector) as HTMLElement | null)?.innerText?.trim() ?? ''
      const body = selectors.map(text).find(Boolean) ?? ''
      return { title: text('#activity-name') || document.title, author: text('#js_name'), text: body }
    }, ['#js_content', ...CONTENT])
  }, pageOptions(config, target, signal))
}
