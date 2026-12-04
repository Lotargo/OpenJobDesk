import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { writeFile, readFile, unlink, mkdir, readdir, stat } from 'node:fs/promises'
import { Problem, errorCode } from './db.ts'
import type { Params } from './entities.ts'
import { run } from './core.ts'
import { site } from './platforms.ts'
import { z } from 'zod'
import { packet as packetSchema, checkContent, checkLinks } from './input.ts'

const folder = '/tmp/jobs-inbox'
const ttl = 30 * 60 * 1000
const origin = 'http://127.0.0.1:' + process.env.JOBS_PORT
export async function startBrowser(scope: Params, kind: 'recommendations' | 'resume' = 'recommendations') {
  const adapter = site(scope.platform)
  if (!adapter.browser_import) throw new Problem('BROWSER_IMPORT_UNSUPPORTED')
  if (!process.env.JOBS_PORT) throw new Problem('BROWSER_NOT_ENABLED')
  const path = '/' + randomUUID()
  await mkdir(folder, { recursive: true, mode: 0o700 })
  for (const name of await readdir(folder)) {
    const old = folder + '/' + name
    const info = await stat(old).catch(() => null)
    if (info && info.mtimeMs < Date.now() - ttl) await unlink(old).catch(() => {})
  }
  await writeFile(folder + path, JSON.stringify({ scope, kind, expires: Date.now() + ttl }), {
    flag: 'wx',
    mode: 0o600,
  })
  return { status: 'awaiting_browser', platform: scope.platform, url: origin + path, expires_in_minutes: 30 }
}

const pageSchema = packetSchema.extend({
  page: z.number().int().positive().default(1),
  complete: z.boolean(),
})
type Page = z.infer<typeof pageSchema>
type Pending = {
  next: number
  expires: number
  items: Page['items']
  before: Page['before']
  mode: Page['mode']
}
const partial = new Map<string, Pending>()

// Only complete, consecutive batches with the same identity may replace a feed.
export function collect(key: string, raw: unknown, expires: number, platform: string) {
  checkContent(raw)
  const { page, ...batch } = pageSchema.parse(raw)
  const state = partial.get(key) ?? { next: 1, expires, items: [], before: batch.before, mode: batch.mode }
  if (page !== state.next) throw new Problem('UNEXPECTED_PAGE')
  for (const identity of [batch.before, batch.after]) {
    if (
      identity.account !== state.before.account ||
      identity.resume !== state.before.resume ||
      batch.mode !== state.mode
    ) {
      partial.delete(key)
      throw new Problem('IDENTITY_CHANGED')
    }
  }
  for (const item of batch.items) checkLinks(item, platform)
  for (const item of batch.items) state.items.push(item)
  state.next++
  if (!batch.complete) {
    partial.set(key, state)
    return { next: state.next, count: state.items.length }
  }
  partial.delete(key)
  return { packet: { ...batch, items: state.items } }
}

const form = `<!doctype html><html lang="ru"><meta charset="utf-8">
<title>Передача вакансий</title>
<h1>Передача вакансий в локальную базу</h1>
<p>Сверьте аккаунт и резюме. Передайте только данные вакансий. Не вставляйте пароли и коды.</p>
<form method="post" autocomplete="off">
<label>Пакет вакансий <textarea name="packet" rows="6" cols="55" required></textarea></label>
<button>Сохранить выдачу</button>
</form></html>`

const resumeForm = form
  .replaceAll('вакансий', 'резюме')
  .replace('Сохранить выдачу', 'Сохранить резюме')

export function bridge() {
  setInterval(() => {
    for (const [key, state] of partial) if (state.expires < Date.now()) partial.delete(key)
  }, 60000).unref()
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const fail = (code: number, message: string) => {
      res.statusCode = code
      res.end(message)
    }
    const path = req.url ?? ''
    if ('http://' + req.headers.host !== origin) return fail(403, 'Invalid host')
    if (process.env.JOBS_FIXTURES === '1' && req.method === 'GET' && /^\/sample\/[12]$/.test(path)) {
      const { sample } = await import('../test/sample.ts')
      return res.end(sample(Number(path.at(-1))))
    }
    if (!/^\/[a-f0-9-]{36}$/.test(path)) return fail(404, 'Нет такого обновления')
    try {
      const file = folder + path
      const pending = await readFile(file, 'utf8').catch(() => null)
      if (!pending) return fail(410, 'Обновление недоступно')
      const { scope, expires, kind } = JSON.parse(pending)
      if (expires < Date.now()) return fail(410, 'Время истекло')
      if (req.method === 'GET') return res.end(kind === 'resume' ? resumeForm : form)
      if (req.method !== 'POST') return fail(405, 'Требуется POST')
      if (req.headers.origin !== origin) return fail(403, 'Запрос из другого источника')
      if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))
        return fail(415, 'Неверный формат')
      const chunks: Buffer[] = []
      let length = 0
      for await (const part of req) {
        length += part.length
        if (length > 64 * 1024 * 1024) return fail(413, 'Пакет слишком большой')
        chunks.push(part)
      }
      const raw = JSON.parse(new URLSearchParams(Buffer.concat(chunks).toString()).get('packet') ?? '')
      if (kind === 'resume') {
        await unlink(file)
        const result = await run('resume', 'refresh', { ...scope, packet: raw })
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        return res.end(JSON.stringify(result))
      }
      const stage = collect(path, raw, expires, scope.platform)
      if (!stage.packet) {
        return res.end(
          form.replace(
            '<h1>',
            '<p>Получено: ' + stage.count + '. Следующая порция: ' + stage.next + '</p><h1>',
          ),
        )
      }
      await unlink(file)
      const result = await run('recommendations', 'refresh', { ...scope, packet: stage.packet })
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(result))
    } catch (e) {
      fail(400, errorCode(e))
    }
  })
  server.listen(8787, '0.0.0.0')
}
