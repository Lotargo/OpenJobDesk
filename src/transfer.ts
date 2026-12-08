import { z } from 'zod'
import { constants } from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type DB, Problem } from './db.ts'
import {
  storedPersonData,
  profileData,
  resumeData,
  discoveryData,
  keywordList,
  ruleList,
  platform,
  who,
  profile,
  resume,
  storedScope as scope,
  card,
  id,
  letter,
  checkLinks,
  checkContent,
} from './input.ts'
import { attachment, maxBytes } from './writing.ts'
import { authorRules, body, filename, purpose, sampleIds, summary, target } from './input.ts'
import type { Params } from './entities.ts'

const date = z.iso.datetime({ offset: true })
const tables = {
  people: z.strictObject({ ...who, data: storedPersonData }),
  accounts: z.strictObject({ ...who, account_id: id, platform }),
  profiles: z.strictObject({
    ...profile,
    account_id: id.nullable(),
    data: profileData,
    keywords: keywordList,
    rules: ruleList,
    platforms: z.array(platform),
  }),
  discovery_searches: z.strictObject({ ...profile, search_id: z.uuid(), checked_at: date, data: discoveryData }),
  resumes: z.strictObject({ ...resume, data: resumeData }),
  feeds: z.strictObject({ ...scope, updated_at: date, mode: z.enum(['account', 'resume']) }),
  vacancies: card.extend({ ...scope, position: z.number().int().positive() }),
  writing_samples: z.strictObject({
    ...who, sample_id: z.uuid(), title: z.string().trim().min(1).max(200), filename, purpose, body,
    source: z.enum(['chat', 'file']), original_base64: z.string().max(4 * Math.ceil(maxBytes / 3)).nullable(),
    created_at: date,
  }),
  writing_styles: z.strictObject({ ...who, summary, sample_ids: sampleIds, rules: authorRules }),
  application_goals: z.strictObject({
    ...scope, goal_id: z.uuid(), account: id, site_id: id, target, extra: z.number().int().nonnegative(),
    state: z.enum(['active', 'closed', 'completed']), created_at: date, closed_at: date.nullable(),
  }),
  application_attempts: z.strictObject({
    ...scope, goal_id: z.uuid(), attempt_id: z.uuid(), external_id: id, created_at: date,
  }),
  applications: letter.extend({ ...scope, id, sent_at: date, goal_id: z.uuid().nullable() }),
}
const names = Object.keys(tables) as (keyof typeof tables)[]
function path(name: string) {
  if (!/^[A-Za-z0-9_-]{1,100}\.json$/.test(name)) throw new Problem('INVALID_FILE')
  return join(process.env.EXCHANGE || '/exchange', name)
}
export async function readJson(name: string) {
  const handle = await open(path(name), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw new Problem('INVALID_FILE')
    const data = JSON.parse(await handle.readFile('utf8'))
    checkContent(data)
    return data
  } finally {
    await handle.close()
  }
}
// Version 1 had at most one HH login per person. Never match owners by display name.
function upgradeAccounts(data: Params) {
  if (data?.format !== 'job-search-local/1') return data
  if (!Array.isArray(data.people) || !Array.isArray(data.profiles) || 'accounts' in data)
    throw new Problem('INVALID_FORMAT')
  const legacy = tables.people.extend({ accounts: z.strictObject({ hh: id.optional() }) })
  const index = new Map<string, string>()
  const people = data.people.map((raw: unknown) => {
    const { accounts, ...person } = legacy.parse(raw)
    if (accounts.hh) index.set(person.user_id, accounts.hh)
    return person
  })
  const accounts = [...index].map(([user_id, account_id]) => ({ user_id, account_id, platform: 'hh' }))
  const profiles = data.profiles.map((raw: unknown) => {
    const p = tables.profiles.omit({ account_id: true }).parse(raw)
    return { ...p, account_id: index.get(p.user_id) ?? null }
  })
  return { ...data, format: 'job-search-local/2', people, accounts, profiles }
}

function upgrade(raw: Params) {
  let data = upgradeAccounts(raw)
  if (data?.format === 'job-search-local/2') {
    if (!Array.isArray(data.applications) || Object.keys(data).length !== 8) throw new Problem('INVALID_FORMAT')
    const legacy = tables.applications.omit({ goal_id: true })
    data = { ...data, format: 'job-search-local/3',
      writing_samples: [], writing_styles: [], application_goals: [], application_attempts: [],
      applications: data.applications.map((row: unknown) => ({ ...legacy.parse(row), goal_id: null })) }
  }
  if (data?.format !== 'job-search-local/3') return data
  if (Object.hasOwn(data, 'discovery_searches')) throw new Problem('INVALID_FORMAT')
  return { ...data, format: 'job-search-local/4', discovery_searches: [] }
}

function checkSample(row: Params) {
  if (row.source === 'chat') {
    if (row.original_base64 !== null || !row.filename.endsWith('.txt')) throw new Problem('INVALID_ATTACHMENT')
  } else {
    if (!row.original_base64) throw new Problem('INVALID_ATTACHMENT')
    const bytes = Buffer.from(row.original_base64, 'base64')
    if (bytes.toString('base64') !== row.original_base64) throw new Problem('INVALID_ATTACHMENT')
    attachment(row.filename, bytes, row.body)
  }
}

export async function transfer(db: DB, action: string, p: Params) {
  const counts: Record<string, number> = {}
  if (action === 'export') {
    if (Boolean(p.all) === Boolean(p.user_id)) throw new Problem('CHOOSE_USER_OR_ALL')
    const out: Params = { format: 'job-search-local/4' }
    for (const table of names) {
      // Let PostgreSQL serialize timestamps. A JS Date would discard microseconds.
      const fields = table === 'accounts' ? 'user_id,account_id,platform' : '*'
      const filter = p.all ? '' : ' WHERE user_id=$1'
      const { rows } = await db.query(
        `SELECT to_jsonb(item) AS value FROM (SELECT ${fields} FROM ${table}${filter}) item`,
        p.all ? [] : [p.user_id],
      )
      if (table === 'people' && !rows.length && !p.all) throw new Problem('NOT_FOUND_IN_SCOPE')
      counts[table] = rows.length
      out[table] = rows.map((row) => row.value)
    }
    checkContent(out)
    const json = JSON.stringify(out)
    if (Buffer.byteLength(json) > 256 * 1024 * 1024) throw new Problem('EXPORT_TOO_LARGE')
    await writeFile(path(p.file), json, { flag: 'wx', mode: 0o600 })
  } else {
    const data = upgrade(await readJson(p.file))
    if (data?.format !== 'job-search-local/4' || Object.keys(data).length !== names.length + 1)
      throw new Problem('INVALID_FORMAT')
    const users = new Set<string>(),
      accounts = new Map<string, string>(),
      profiles = new Map<string, string | null>(),
      resumes = new Set<string>(),
      feeds = new Set<string>(),
      samples = new Set<string>()
    const goals = new Map<string, { state: string; limit: number; pending: Set<string>; sent: number }>()
    for (const table of names) {
      if (!Array.isArray(data[table])) throw new Problem('INVALID_FORMAT')
      counts[table] = data[table].length
      for (let i = 0; i < counts[table]; i += 250) {
        const rows = data[table].slice(i, i + 250).map((raw: unknown) => {
          const row: Params = tables[table].parse(raw)
          const u = row.user_id,
            p = u + '/' + row.profile_id,
            r = p + '/' + row.resume_id,
            f = r + '/' + row.platform
          if (table === 'people') users.add(u)
          else if (!users.has(u)) throw new Problem('INVALID_PARENT')
          else if (table === 'writing_samples') {
            checkSample(row)
            samples.add(u + '/' + row.sample_id)
          } else if (table === 'writing_styles') {
            if (row.sample_ids.some((sid: string) => !samples.has(u + '/' + sid))) throw new Problem('INVALID_PARENT')
          } else if (table === 'accounts') accounts.set(u + '/' + row.account_id, row.platform)
          else if (table === 'profiles') {
            const linked = accounts.get(u + '/' + row.account_id)
            if (row.account_id && !linked) throw new Problem('INVALID_PARENT')
            if (row.account_id && row.platforms.some((key: string) => key !== linked))
              throw new Problem('ACCOUNT_PLATFORM_MISMATCH')
            profiles.set(p, row.account_id)
          } else if (!profiles.has(p)) throw new Problem('INVALID_PARENT')
          else if (table === 'discovery_searches') return row
          else if (table === 'resumes') resumes.add(r)
          else if (!resumes.has(r)) throw new Problem('INVALID_PARENT')
          else if (!profiles.get(p) || accounts.get(u + '/' + profiles.get(p)) !== row.platform)
            throw new Problem('ACCOUNT_PLATFORM_MISMATCH')
          else if (table === 'feeds') feeds.add(f)
          else if (table === 'application_goals') {
            if (profiles.get(p) !== row.account || row.target + row.extra > 2147483647 ||
                (row.state === 'active') !== (row.closed_at === null)) throw new Problem('INVALID_GOAL')
            goals.set(f + '/' + row.goal_id, { state: row.state, limit: row.target + row.extra, pending: new Set(), sent: 0 })
          } else {
            if (table === 'vacancies' && !feeds.has(f)) throw new Problem('INVALID_PARENT')
            if (table !== 'application_attempts') checkLinks({ url: row.url, external_id: row.external_id }, row.platform)
            if (row.goal_id) {
              const goal = goals.get(f + '/' + row.goal_id)
              if (!goal) throw new Problem('INVALID_PARENT')
              if (table === 'application_attempts') goal.pending.add(row.attempt_id)
              else {
                if (goal.pending.has(row.id)) throw new Problem('INVALID_GOAL')
                goal.sent++
              }
            }
          }
          return row
        })
        await db.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table},$1)`, [
          JSON.stringify(rows),
        ])
      }
    }
    for (const goal of goals.values()) {
      if (goal.sent + goal.pending.size > goal.limit ||
          (goal.state !== 'active' && goal.pending.size > 0) ||
          (goal.state === 'completed') !== (goal.sent === goal.limit)) throw new Problem('INVALID_GOAL')
    }
  }
  return { file: p.file, counts }
}
