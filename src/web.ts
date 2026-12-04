import { createServer, type IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { run } from './core.ts'
import { errorCode, pool, Problem, type DB } from './db.ts'
import { entity, settings, skills, type Params } from './entities.ts'
import { writing } from './writing.ts'
import { type Group, schema } from './input.ts'

// No file import, browser actions, arbitrary SQL or writes to the application journal.
const allowed: Partial<Record<Group, string[]>> = {
  user: ['get', 'list', 'create', 'update'],
  profile: ['get', 'list', 'create', 'update', 'skill_list', 'skill_save', 'skill_remove'],
  resume: ['get', 'list', 'create', 'update'],
  keywords: ['list', 'update'],
  rules: [
    'list',
    'update',
    'style_get',
    'style_update',
    'style_rule_add',
    'style_rule_update',
    'sample_list',
    'sample_get',
    'sample_add',
  ],
  platforms: ['list', 'update'],
  recommendations: ['get', 'list'],
  applications: ['get', 'list', 'goal_list', 'goal_create', 'goal_close'],
  promotion: ['status', 'configure', 'enable', 'disable'],
}
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/ui.js', ['ui.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
])
function project(group: Group, action: string, result: any) {
  if (group === 'user' && action !== 'list') {
    const { github_skills, ...data } = result.data
    return { ...result, data }
  }
  return result
}
const version = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Check the editor's revision inside the same repeatable-read transaction as the write.
function compare(group: Group, action: string, p: Params, expected?: string) {
  let read: ((db: DB) => Promise<unknown>) | undefined
  if (action === 'update') {
    if (group === 'user' || group === 'profile' || group === 'resume')
      read = async (db) => project(group, 'get', await entity(db, group, 'get', p))
    else read = (db) => settings(db, group, 'list', p)
  } else if (action === 'skill_save' || action === 'skill_remove')
    read = (db) => skills(db, 'skill_list', { ...p, skill: undefined })
  else if (action === 'style_update' || action === 'style_rule_update')
    read = (db) => writing(db, 'style_get', p)
  if (read)
    return async (db: DB) => {
      if (!expected || version(await read(db)) !== expected) throw new Problem('CONCURRENT_CHANGE_RETRY')
    }
}
async function handle(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw new Problem('TOO_LARGE')
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const group: Group = body?.group,
    action = body?.action
  if (typeof group !== 'string' || !Object.hasOwn(allowed, group) || !allowed[group]?.includes(action))
    throw new Problem('UNKNOWN_ACTION')
  const p = schema(group, action).parse(body.params) as Params
  if ((action === 'sample_add' && p.source !== 'chat') || p.include_original) throw new Problem('INVALID_INPUT')
  const result = await run(group, action, p, compare(group, action, p, body.version))
  const value = project(group, action, result)
  return { value, version: version(value) }
}
export function web() {
  return createServer({ requestTimeout: 15000 }, async (req, res) => {
    const host = req.headers.host || ''
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    )
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    if (!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(host)) return json(403, { error: 'LOCAL_ONLY' })
    try {
      if (req.method === 'GET' && req.url === '/health') {
        await pool.query('SELECT 1 FROM people LIMIT 0')
        return json(200, { ok: true })
      }
      const asset = files.get(req.url || '')
      if (req.method === 'GET' && asset) {
        const data = await readFile(new URL('./web/' + asset[0], import.meta.url))
        res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' })
        return res.end(data)
      }
      if (req.method !== 'POST' || req.url !== '/api') return json(404, { error: 'NOT_FOUND' })
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json')
        return json(403, { error: 'LOCAL_ONLY' })
      json(200, await handle(req))
    } catch (e) {
      const error = errorCode(e)
      json(error === 'CONCURRENT_CHANGE_RETRY' ? 409 : error === 'OPERATION_FAILED' ? 500 : 400, { error })
    }
  })
}
