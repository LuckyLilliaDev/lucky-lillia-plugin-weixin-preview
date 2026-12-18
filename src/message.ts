import type { h, Session } from '@luckylillia-dev/plugin-sdk'

function asRecord(value: unknown): Record<string, any> {
  if (typeof value === 'string' && value.length <= 131_072) {
    try { value = JSON.parse(value) } catch { return {} }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function urlsFromArk(value: unknown): string[] {
  const ark = asRecord(value)
  const fields = asRecord(ark.fields)
  const meta = asRecord(ark.meta)
  const detail = asRecord(meta.detail_1 ?? meta.detail)
  const news = asRecord(meta.news)
  return [
    fields.jump_url, fields.jumpUrl, fields.url, fields.qqdocurl,
    detail.qqdocurl, detail.url, detail.jumpUrl,
    news.jumpUrl, news.url, ark.url,
  ].map(asString).filter(Boolean)
}

/** Extract text and links from the incoming message, skipping quoted messages and binary media tags. */
export function extractMessageText(session: Session): string {
  const parts: string[] = []
  const visit = (elements: h[]) => {
    for (const element of elements) {
      if (element.type === 'quote') continue
      if (element.type === 'text') {
        parts.push(String(element.attrs.content ?? ''))
      } else if (['ntqq:ark', 'luckylillia:ark', 'qq:ark', 'json'].includes(element.type)) {
        parts.push(...urlsFromArk(element.attrs.data ?? element.attrs.content ?? element.attrs))
      } else {
        if (element.type === 'a' && typeof element.attrs.href === 'string') {
          parts.push(element.attrs.href)
        }
        if (!['img', 'audio', 'video', 'file'].includes(element.type)) {
          visit(element.children)
        }
      }
    }
  }
  visit(session.elements)
  const raw = asRecord(session.event._data)
  const data = asRecord(raw.d ?? raw)
  if (data.ark_data) parts.push(...urlsFromArk(data.ark_data))
  return parts.join('\n')
}
