import { randomUUID } from 'node:crypto'
import { catalog } from './platforms.ts'
import { type DB, one, Problem } from './db.ts'
import { skillNotes, type Group, type SkillNote } from './input.ts'

const entities = {
  user: { table: 'people', keys: ['user_id'] },
  profile: { table: 'profiles', keys: ['user_id', 'profile_id'] },
  resume: { table: 'resumes', keys: ['user_id', 'profile_id', 'resume_id'] },
}
export type Params = Record<string, any>
export const empty = { profile: null, rules: [] }
function instruction(browser: string | null, useGithub: boolean) {
  const route = browser === 'chrome' || browser === 'edge'
    ? 'Используй только назначенный браузер и профиль.'
    : 'Только встроенный браузер (iab). Не переходи в Chrome или Edge через расширение.'
  return [
    route,
    'До чтения и отправки сверь владельца и ID резюме. Переключай только подтверждённый сохранённый вход. Вход и SMS выполняет владелец в браузере. Не запрашивай секреты в чате.',
    'При поиске до откликов, между сериями и в конце проверь непрочитанные чаты, приглашения и собеседования, включая прочитанные без ответа. Сначала вопросы HR и сроки. Открывай проверенные ссылки на анкеты и интервью по BROWSER.md. Продолжение отклика не увеличивает счётчик.',
    'Для чата, сопроводительного и анкеты открой полное описание конкретной вакансии. Раздели обязательные и желательные требования к техническим навыкам и работе с людьми. Сначала ответь на вопрос, затем приведи только относящиеся к нему факты кандидата. Требование не доказывает опыт. Следуй проектному write-like-me.',
    ...(useGithub ? [
      'Для IT сначала сверь факты, резюме и profile.skills. При пробеле проверь profile skill_list по технологии, особенно при more_skills. Только за недостающим иди на GitHub по profile.github_profiles. Проверь код, личный вклад и видимость. Сохрани подтверждённое действие через profile skill_save без деталей проекта. Различай прямой и смежный опыт. Не раскрывай закрытые проекты. Публичные примеры и ссылки давай только по запросу после проверки видимости.',
    ] : []),
  ].join(' ')
}
export async function entity(db: DB, group: keyof typeof entities, action: string, p: Params) {
  const { table, keys } = entities[group]
  const key = keys.at(-1)!
  const params = keys.map((k) => p[k])
  const where = keys.map((k, i) => k + '=$' + (i + 1))
  const columns = keys.join(',')
  const accountColumn = group === 'profile' ? ',account_id' : ''
  const fields = columns + ',data' + accountColumn
  if (action === 'list') {
    const parent = where.slice(0, -1).join(' AND ') || 'true'
    if (group !== 'user') {
      const parentTable = group === 'resume' ? 'profiles' : 'people'
      await one(db, `SELECT 1 FROM ${parentTable} WHERE ${parent}`, params.slice(0, -1))
    }
    const values = params.slice(0, -1)
    const filter = group === 'profile' && p.account_id ? ' AND account_id=$2' : ''
    if (filter) values.push(p.account_id)
    return (
      await db.query(
        `SELECT ${columns}${accountColumn},data->>'name' AS name FROM ${table}
        WHERE ${parent}${filter} ORDER BY name,${key}`,
        values,
      )
    ).rows
  }
  if (action === 'create') {
    params[keys.length - 1] ??= randomUUID()
    const values = [...params, p.data]
    if (group === 'profile') {
      values.push(p.account_id ?? null)
      if (p.account_id) {
        const account = await one(db, 'SELECT platform FROM accounts WHERE user_id=$1 AND account_id=$2',
          [p.user_id, p.account_id])
        values.push(JSON.stringify([account.platform]))
      }
    }
    const placeholders = values.map((_, i) => '$' + (i + 1)).join(',')
    return one(db, `INSERT INTO ${table} (${fields}${group === 'profile' && p.account_id ? ',platforms' : ''}) VALUES (${placeholders}) RETURNING ${fields}`, values)
  }
  const condition = where.join(' AND ')
  if (action === 'update') {
    return one(
      db,
      `UPDATE ${table} SET data=data || $${keys.length + 1}::jsonb WHERE ${condition} RETURNING ${fields}`,
      [...params, p.data],
    )
  }
  return one(db, `SELECT ${fields} FROM ${table} WHERE ${condition}`, params)
}
function linkedSkills(notes: SkillNote[], links: string[]) {
  const allowed = new Set(links.map((url) => url.toLowerCase()))
  return notes.filter((n) => allowed.has(n.github_profile.toLowerCase()))
}

export async function skills(db: DB, action: string, p: Params) {
  // Serialize edits from different search profiles of the same person.
  const row = await one(db, `SELECT u.data->'github_skills' AS notes, p.data->'github_profiles' AS links
    FROM people u JOIN profiles p USING(user_id)
    WHERE u.user_id=$1 AND p.profile_id=$2 AND ($3::text IS NULL OR p.account_id=$3)
    ${action === 'skill_list' ? '' : 'FOR UPDATE OF u,p'}`, [p.user_id, p.profile_id, p.account_id ?? null])
  const notes: SkillNote[] = row.notes ?? [], links: string[] = row.links ?? []
  if (action === 'skill_list') {
    const term = p.skill?.toLowerCase()
    return linkedSkills(notes, links).filter((n) => !term || n.skill.toLowerCase().includes(term))
  }
  const url = links.find((link) => link.toLowerCase() === p.github_profile.toLowerCase())
  if (!url) throw new Problem('GITHUB_PROFILE_NOT_LINKED')
  const next = notes.filter((n) => n.github_profile.toLowerCase() !== url.toLowerCase()
    || n.skill.toLowerCase() !== p.skill.toLowerCase())
  const existed = next.length < notes.length
  if (action === 'skill_save') {
    next.unshift({ github_profile: url, skill: p.skill, detail: p.detail, visibility: p.visibility })
  } else if (!existed) return { removed: false }
  await db.query("UPDATE people SET data=jsonb_set(data, '{github_skills}', $2::jsonb) WHERE user_id=$1",
    [p.user_id, JSON.stringify(skillNotes.parse(next))])
  return action === 'skill_save' ? { saved: true, updated: existed } : { removed: true }
}

function skillContext(notes: SkillNote[]) {
  if (!notes.length) return {}
  const skills = []
  let budget = 2400
  for (const { skill, detail } of notes) {
    const item = { skill, detail }
    budget -= JSON.stringify(item).length + 1
    if (budget < 0) break
    skills.push(item)
  }
  const more_skills = skills.length < notes.length
  const index: string[] = []
  let remaining = 1200
  for (const { skill } of notes.slice(skills.length)) {
    remaining -= JSON.stringify(skill).length + 1
    if (remaining < 0) break
    index.push(skill)
  }
  return { skills, more_skills, ...(more_skills ? { skill_index: index } : {}) }
}

type Fact = { key: string; text: string; source: string }
export async function context(db: DB, p: Params) {
  const {
    rows: [row],
  } = await db.query(
    `SELECT u.data AS person,p.data AS search,p.rules,w.summary,w.rules AS author_rules,r.data AS cv,p.account_id,a.platform,a.browser,a.browser_profile
    FROM profiles p JOIN people u USING(user_id)
    LEFT JOIN writing_styles w ON w.user_id=p.user_id
    LEFT JOIN accounts a ON a.user_id=p.user_id AND a.account_id=p.account_id
    LEFT JOIN resumes r ON r.user_id=p.user_id AND r.profile_id=p.profile_id AND r.resume_id=$3
    WHERE p.user_id=$1 AND p.profile_id=$2 AND ($3 IS NULL OR r.resume_id IS NOT NULL)
      AND ($4::text IS NULL OR p.account_id=$4)`,
    [p.user_id, p.profile_id, p.resume_id ?? null, p.account_id ?? null],
  )
  if (!row) return empty
  const { person, search, cv } = row
  const githubProfiles: string[] = search.github_profiles ?? []
  const facts: Fact[] = [...(person.facts ?? []), ...(search.facts ?? []), ...(cv?.facts ?? [])]
  const seen = new Map<string, Fact>(),
    conflicts = new Set<string>()
  for (const fact of facts) {
    const key = fact.key.trim().toLowerCase()
    if (seen.has(key) && seen.get(key)?.text !== fact.text) conflicts.add(key)
    seen.set(key, fact)
  }
  const agreed = [...seen].filter(([key]) => !conflicts.has(key)).map(([, f]) => f)
  return {
    profile: {
      ...p,
      account_id: row.account_id,
      platform: row.platform,
      browser: row.browser,
      browser_profile: row.browser_profile,
      name: person.name,
      search: search.name,
      ...(githubProfiles.length ? { github_profiles: githubProfiles } : {}),
      ...skillContext(linkedSkills(person.github_skills ?? [], githubProfiles)),
      resume: cv?.name,
      ...(cv?.site_id ? { resume_site_id: cv.site_id } : {}),
      roles: search.roles,
      work_formats: search.work_formats,
      conditions: search.conditions,
      facts: agreed.slice(0, 10),
      conflicts: [...conflicts],
      ...(row.summary ? { writing_style: row.summary } : {}),
      more_facts: agreed.length > 10,
    },
    rules: [
      instruction(row.browser, githubProfiles.length > 0),
      ...(row.author_rules ?? []).filter((r: { active: boolean }) => r.active).map((r: { text: string }) => r.text),
      ...row.rules.filter((r: { active: boolean }) => r.active).map((r: { text: string }) => r.text),
    ],
  }
}
export async function settings(db: DB, group: Group, action: string, p: Params) {
  const keys = [p.user_id, p.profile_id]
  if (group === 'platforms') {
    if (action === 'accounts') {
      await one(db, 'SELECT 1 FROM people WHERE user_id=$1', [p.user_id])
      return (await db.query('SELECT * FROM accounts WHERE user_id=$1 ORDER BY account_id', [p.user_id])).rows
    }
    if (action === 'browser') {
      if (p.browser_profile && !['chrome', 'edge'].includes(p.browser))
        throw new Problem('INVALID_BROWSER_PROFILE')
      return one(db,
        `UPDATE accounts SET browser=$3,browser_profile=$4
         WHERE user_id=$1 AND account_id=$2 RETURNING *`,
        [p.user_id, p.account_id, p.browser === 'none' ? null : p.browser, p.browser_profile ?? null],
      )
    }
    if (action === 'update') {
      if (p.account && p.account_id && p.account !== p.account_id) throw new Problem('ACCOUNT_MISMATCH')
      const current = await one(db,
        'SELECT account_id FROM profiles WHERE user_id=$1 AND profile_id=$2 FOR UPDATE', keys)
      const account = p.account_id ?? p.account ?? current.account_id
      if (current.account_id && current.account_id !== account) throw new Problem('PROFILE_ALREADY_LINKED')
      if (p.enabled && !account) throw new Problem('LINK_PLATFORM_FIRST')
      if (account) {
        await db.query(
          'INSERT INTO accounts(user_id,account_id,platform) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          [p.user_id, account, p.platform],
        )
        const linked = await one(db, 'SELECT platform FROM accounts WHERE user_id=$1 AND account_id=$2',
          [p.user_id, account])
        if (linked.platform !== p.platform) throw new Problem('ACCOUNT_PLATFORM_MISMATCH')
      }
      await db.query(
        `UPDATE profiles SET platforms=$3,account_id=$4 WHERE user_id=$1 AND profile_id=$2`,
        [...keys, JSON.stringify(p.enabled ? [p.platform] : []), account],
      )
    }
    const row = await one(db,
      `SELECT p.account_id,a.platform,a.browser,a.browser_profile,p.platforms
       FROM profiles p LEFT JOIN accounts a USING(user_id,account_id)
       WHERE p.user_id=$1 AND p.profile_id=$2`, keys)
    return catalog(row.platform).map((entry) => {
      const selected = entry.platform === row.platform
      const account = selected ? row.account_id : null
      return { ...entry, account_id: account, account, enabled: selected && row.platforms.includes(entry.platform),
        browser: selected ? row.browser : null, browser_profile: selected ? row.browser_profile : null }
    })
  }
  if (group !== 'rules' && group !== 'keywords') throw new Problem('UNKNOWN_GROUP')
  const sql =
    action === 'list'
      ? `SELECT ${group} AS items FROM profiles WHERE user_id=$1 AND profile_id=$2`
      : `UPDATE profiles SET ${group}=$3 WHERE user_id=$1 AND profile_id=$2 RETURNING ${group} AS items`
  return one(db, sql, action === 'list' ? keys : [...keys, JSON.stringify(p.items)])
}
