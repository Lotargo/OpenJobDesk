import { schema, checkContent, packet, resumeData, type Group } from './input.ts'
import { transaction, Problem, one, type DB } from './db.ts'
import { context, entity, settings, skills, type Params } from './entities.ts'
import { lookup, search, replaceFeed, ids, verify } from './search.ts'
import { readJson, transfer } from './transfer.ts'
import { startBrowser } from './bridge.ts'
import { history } from './applications.ts'
import { writing } from './writing.ts'
import { promotion } from './promotion.ts'
import { site } from './platforms.ts'
import { discovery } from './discovery.ts'

export async function run(group: Group, action: string, raw: unknown, before?: (db: DB) => Promise<void>): Promise<any> {
  const p: Params = schema(group, action).parse(raw)
  checkContent(p)
  const isDiscovery = group === 'recommendations' && action.startsWith('discovery_')
  return transaction(async (db) => {
    if (before) await before(db)
    if (group === 'transfer') return transfer(db, action, p)
    if (group === 'profile' && action === 'context') return context(db, p)
    // A profile has one fixed account. An explicit account is an additional assertion.
    if (p.account_id && p.profile_id &&
        !(group === 'platforms' && action === 'update') &&
        !(group === 'profile' && action === 'create')) {
      await one(db, 'SELECT 1 FROM profiles WHERE user_id=$1 AND profile_id=$2 AND account_id=$3',
        [p.user_id, p.profile_id, p.account_id])
    }
    if (group === 'profile' && action === 'select') {
      const selected = await one(db, `SELECT user_id,profile_id,resume_id,account_id FROM resumes
        JOIN profiles USING(user_id,profile_id) WHERE user_id=$1 AND profile_id=$2 AND resume_id=$3`,
        [p.user_id, p.profile_id, p.resume_id])
      await db.query(`INSERT INTO active_search(user_id,profile_id,resume_id,account_id) VALUES ($1,$2,$3,$4)
        ON CONFLICT (singleton) DO UPDATE SET user_id=$1,profile_id=$2,resume_id=$3,account_id=$4`,
        [p.user_id, p.profile_id, p.resume_id, selected.account_id])
      return selected
    }
    if (group === 'profile' && action === 'clear') {
      await db.query('DELETE FROM active_search')
      return { selected: null }
    }
    if (group === 'profile' && action === 'current') {
      const { rows } = await db.query(`SELECT s.user_id,s.profile_id,s.resume_id,s.account_id,a.platform,g.goal_id
        FROM active_search s JOIN profiles p USING(user_id,profile_id)
        LEFT JOIN accounts a ON a.user_id=s.user_id AND a.account_id=s.account_id
        LEFT JOIN application_goals g ON g.user_id=s.user_id AND g.profile_id=s.profile_id
          AND g.resume_id=s.resume_id AND g.platform=a.platform AND g.state='active'
        WHERE p.account_id IS NOT DISTINCT FROM s.account_id
        ORDER BY g.created_at DESC, g.goal_id LIMIT 2`)
      if (rows.length > 1) return { selected: { ...rows[0], goal_id: null }, multiple_goals: true }
      return { selected: rows[0] ?? null }
    }
    if (group === 'profile' && action.startsWith('skill_')) return skills(db, action, p)
    if (group === 'resume' && action === 'refresh') {
      const binding = await lookup(db, p)
      if (!binding.enabled || !binding.account || !binding.cv) throw new Problem('LINK_PLATFORM_FIRST')
      if (!p.packet) return startBrowser({ ...p, account_id: binding.account }, 'resume')
      const { before, after, owner, name, text, facts } = p.packet
      verify(binding, before, 'resume')
      verify(binding, after, 'resume')
      const person = await entity(db, 'user', 'get', p)
      const cv = await entity(db, 'resume', 'get', p)
      if (person.data.name !== owner) throw new Problem('ACCOUNT_NOT_VERIFIED')
      if (cv.data.name !== name) throw new Problem('RESUME_NOT_VERIFIED')
      const source = p.platform + ':resume'
      const manual = (cv.data.facts ?? []).filter((f: { source: string }) => f.source !== source)
      const imported = facts.map((f: { key: string; text: string }) => ({ ...f, source }))
      const data = resumeData.parse({ ...cv.data, text, facts: [...manual, ...imported] })
      await entity(db, 'resume', 'update', { ...p, data })
      return { saved: true, chars: text.length, imported_facts: imported.length, kept_facts: manual.length }
    }
    if (group === 'user' || group === 'profile' || group === 'resume') return entity(db, group, action, p)
    if (group === 'rules' && action !== 'list' && action !== 'update') return writing(db, action, p)
    if (group === 'rules' || group === 'keywords' || group === 'platforms')
      return settings(db, group, action, p)
    if (isDiscovery) return discovery(db, action, p)
    const writingApplication = group === 'applications' && ['prepare', 'record', 'goal_create'].includes(action)
    const binding = await lookup(db, p, writingApplication)
    if (group === 'promotion') {
      if (!site(p.platform).promotion) throw new Problem('PROMOTION_UNSUPPORTED')
      return promotion(db, action, p, binding)
    }
    if (group === 'applications') return history(db, p, action, binding)
    if (action === 'refresh') {
      if (p.packet && p.file) throw new Problem('CHOOSE_ONE_SOURCE')
      if (!binding.enabled || !binding.account) throw new Problem('LINK_PLATFORM_FIRST')
      if (!p.packet && !p.file) return startBrowser({ ...p, account_id: binding.account })
      const data = p.file ? packet.parse(await readJson(p.file)) : p.packet
      return replaceFeed(db, p, binding, data)
    }
    if (action === 'get') {
      const { rows } = await db.query(
        `SELECT * FROM vacancies WHERE user_id=$1 AND profile_id=$2 AND resume_id=$3
        AND platform=$4 AND external_id=$5`,
        [...ids(p), p.id],
      )
      if (!rows.length) throw new Problem('NOT_FOUND_IN_SCOPE')
      return rows[0]
    }
    return search(db, p, binding)
  }, !before && (group === 'applications' || action === 'discovery_save' || (group === 'profile' && action.startsWith('skill_'))))
}
