import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { type DB, one, Problem } from './db.ts'
import type { Params } from './entities.ts'
import { authorRules, body, checkContent } from './input.ts'

export const maxBytes = 10 * 1024 * 1024
const metadata = 'sample_id,title,source,purpose,filename,created_at,length(body) AS chars'

export function attachment(name: string, bytes: Buffer, excerpt?: string) {
  if (!bytes.length || bytes.length > maxBytes) throw new Problem('INVALID_ATTACHMENT')
  if (/\.(txt|md)$/i.test(name)) {
    let raw: string
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new Problem('INVALID_UTF8')
    }
    checkContent(raw)
    return body.parse(excerpt ?? raw)
  }
  // The chat client extracts the author's paragraphs from PDF and DOCX.
  if (!excerpt) throw new Problem('AUTHOR_TEXT_REQUIRED')
  return body.parse(excerpt)
}

async function document(p: Params) {
  if (p.source === 'chat') {
    if (p.filename) throw new Problem('UNEXPECTED_FILENAME')
    const name = p.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '_').replace(/\.txt$/i, '')
    return { filename: name + '.txt', text: body.parse(p.body), original: null }
  }
  if (!p.filename) throw new Problem('FILENAME_REQUIRED')
  const file = await open(join(process.env.EXCHANGE || '/exchange', p.filename),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Problem('INVALID_ATTACHMENT')
    const bytes = await file.readFile()
    return { filename: p.filename, text: attachment(p.filename, bytes, p.body), original: bytes.toString('base64') }
  } finally {
    await file.close()
  }
}

export async function writing(db: DB, action: string, p: Params) {
  const user = [p.user_id]
  await one(db, 'SELECT 1 FROM people WHERE user_id=$1', user)
  if (action === 'sample_add') {
    const doc = await document(p)
    return one(db, `INSERT INTO writing_samples(user_id,title,source,purpose,filename,body,original_base64)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${metadata}`,
      [...user, p.title, p.source, p.purpose, doc.filename, doc.text, doc.original])
  }
  if (action === 'sample_list') {
    return (await db.query(`SELECT ${metadata} FROM writing_samples
      WHERE user_id=$1 AND ($2::text IS NULL OR purpose=$2)
      ORDER BY created_at DESC,sample_id LIMIT $3 OFFSET $4`,
      [...user, p.purpose ?? null, p.limit ?? 10, p.offset ?? 0])).rows
  }
  if (action === 'sample_get') {
    const fields = p.include_original
      ? ",coalesce(original_base64,replace(encode(convert_to(body,'UTF8'),'base64'),chr(10),'')) AS original_base64"
      : ''
    const row = await one(db, `SELECT ${metadata},substring(body FROM $3::int FOR $4::int) AS body${fields} FROM writing_samples
      WHERE user_id=$1 AND sample_id=$2`, [...user, p.sample_id, (p.offset ?? 0) + 1, p.limit ?? 1000000])
    return row
  }

  const read = 'SELECT summary,sample_ids,rules FROM writing_styles WHERE user_id=$1'
  if (action === 'style_get')
    return (await db.query(read, user)).rows[0] ?? { summary: '', sample_ids: [], rules: [] }

  await db.query('INSERT INTO writing_styles(user_id) VALUES ($1) ON CONFLICT DO NOTHING', user)
  if (action === 'style_update') {
    const found = await db.query('SELECT 1 FROM writing_samples WHERE user_id=$1 AND sample_id=ANY($2::uuid[])',
      [...user, p.sample_ids])
    if (found.rowCount !== p.sample_ids.length) throw new Problem('NOT_FOUND_IN_SCOPE')
    return one(db, `UPDATE writing_styles SET summary=$2,sample_ids=$3 WHERE user_id=$1
      RETURNING summary,sample_ids,rules`, [...user, p.summary, p.sample_ids])
  }
  const row = await one(db, read + ' FOR UPDATE', user)
  const rules = authorRules.parse(row.rules)
  if (action === 'style_rule_add') {
    rules.push({ rule_id: randomUUID(), text: p.text, active: true })
  } else {
    const rule = rules.find((item) => item.rule_id === p.rule_id)
    if (!rule) throw new Problem('NOT_FOUND_IN_SCOPE')
    if (p.text == null && p.active == null) throw new Problem('EMPTY_UPDATE')
    rule.text = p.text ?? rule.text
    rule.active = p.active ?? rule.active
  }
  await db.query('UPDATE writing_styles SET rules=$2 WHERE user_id=$1', [...user, JSON.stringify(authorRules.parse(rules))])
  return rules.find((item) => item.rule_id === p.rule_id) ?? rules.at(-1)
}
