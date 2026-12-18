import { afterEach, describe, expect, it, vi } from 'vitest'
import { Service } from '@luckylillia-dev/plugin-sdk'
import { createTestApp, type TestApp } from '@luckylillia-dev/plugin-sdk/testing'
import type { Page, PuppeteerApi, Shot } from '@luckylillia-dev/plugin-puppeteer'
import * as plugin from '../src/index.js'

const PNG_BYTES = Buffer.from('fake-weixin-png')

class FakePuppeteer extends Service implements Partial<PuppeteerApi> {
  readonly visited: string[] = []
  readonly viewportWidths: number[] = []
  readonly removed: string[][] = []

  constructor(ctx: TestApp['ctx'], private readonly shot: Shot | null = { buffer: PNG_BYTES, width: 760, height: 2000 }) {
    super(ctx, 'puppeteer')
  }

  async withPage<T>(fn: (page: Page) => Promise<T>, options?: { width?: number }): Promise<T> {
    if (options?.width) this.viewportWidths.push(options.width)
    const fakePage = { evaluate: async () => undefined } as unknown as Page
    return fn(fakePage)
  }

  async goto(_page: Page, url: string): Promise<void> {
    this.visited.push(url)
  }

  async waitAny(_page: Page, selectors: string[]): Promise<string | null> {
    return selectors[0] ?? null
  }

  async autoScroll(): Promise<void> {}
  async styleElements(): Promise<void> {}

  async removeElements(_page: Page, selectors: string[]): Promise<void> {
    this.removed.push(selectors)
  }

  async capturePage(): Promise<Shot | null> {
    return this.shot
  }
}

let app: TestApp | undefined

afterEach(async () => {
  await app?.dispose()
  app = undefined
})

describe('detectWeixinTargets', () => {
  it('detects short and query forms and deduplicates by article id / sn', () => {
    const targets = plugin.detectWeixinTargets(
      'https://mp.weixin.qq.com/s/AbCdEf123456?chksm=1 和 https://mp.weixin.qq.com/s/AbCdEf123456?scene=21，以及 https://mp.weixin.qq.com/s?__biz=MzA=&amp;mid=1&amp;sn=deadbeef99&amp;chksm=2。',
    )
    expect(targets).toHaveLength(2)
    expect(targets[0]).toEqual({
      kind: 'article',
      url: 'https://mp.weixin.qq.com/s/AbCdEf123456',
      key: 'weixin:AbCdEf123456',
    })
    expect(targets[1]).toEqual({
      kind: 'article',
      url: 'https://mp.weixin.qq.com/s?__biz=MzA=&mid=1&sn=deadbeef99&chksm=2',
      key: 'weixin:deadbeef99',
    })
  })
})

describe('weixin-preview plugin', () => {
  it('captures article using configured viewport width and cleans ad/qr elements', async () => {
    app = await createTestApp()
    const fakePup = new FakePuppeteer(app.ctx)
    await app.ctx.plugin(plugin, { cooldown: 600, viewportWidth: 760 })

    const bot = app.bot({ platform: 'ntqq', selfId: '10003' })
    await bot.receive('分享文章 https://mp.weixin.qq.com/s/TestArticle_01', { guildId: 'g1', userId: 'u1' })
    await vi.waitFor(() => expect(bot.sent).toHaveLength(1))

    expect(fakePup.visited).toEqual(['https://mp.weixin.qq.com/s/TestArticle_01'])
    expect(fakePup.viewportWidths).toEqual([760])
    expect(fakePup.removed[0]).toContain('#js_pc_qr_code')
    expect(bot.sent[0].content).toContain('<img ')
    expect(bot.sent[0].content).toContain('https://mp.weixin.qq.com/s/TestArticle_01')

    // Manual command bypasses cooldown
    await bot.receive('/微信预览 https://mp.weixin.qq.com/s/TestArticle_01', { guildId: 'g1', userId: 'u1' })
    expect(bot.sent).toHaveLength(2)
  })
})
