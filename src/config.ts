import { Schema } from '@luckylillia-dev/plugin-sdk'

export interface Config {
  autoPreview: boolean
  cooldown: number
  maxPerMessage: number
  linkText: string
  viewportWidth: number
  maxHeight: number
  scale: number
  maxBytes: number
  timeout: number
}

export const Config: Schema<Config> = Schema.object({
  autoPreview: Schema.boolean().default(true).description('自动识别消息中的微信公众号文章链接并发送预览'),
  cooldown: Schema.number().min(0).max(86_400).default(600).description(
    '同一文章在同一会话内的冷却时间（秒）；该时间内重复出现不再自动预览，0 表示关闭',
  ),
  maxPerMessage: Schema.natural().min(1).max(5).default(2).description('单条消息最多自动预览的文章链接数'),
  linkText: Schema.string().default('原始链接').description('Markdown 预览下方超链接的显示文字'),
  viewportWidth: Schema.natural().min(680).max(1280).default(760).description(
    '浏览器视口宽度（px）；微信正文约 677px，默认 760px 刚好贴合正文避免过多留白',
  ),
  maxHeight: Schema.natural().min(0).max(20_000).default(6000).description(
    '截图最大高度（px），超出部分截断并添加底部渐隐；0 表示不限制（受 20000px 兜底约束）',
  ),
  scale: Schema.number().min(1).max(3).step(0.5).default(2).description('截图清晰度倍率（2 为高清）'),
  maxBytes: Schema.natural().min(0).max(10_240).default(1024).description(
    '出图体积预算（KB）；超出时先降倍率再裁高度，0 表示不限制',
  ),
  timeout: Schema.natural().role('ms').min(3_000).max(120_000).default(30_000).description('页面加载与截图超时'),
})
