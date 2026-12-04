import { randomUUID } from 'node:crypto'
import { type DB, one, Problem } from './db.ts'
import type { Params } from './entities.ts'
import { checkLinks } from './input.ts'
import { ids, verify, where } from './search.ts'

const scoped = where + ' AND goal_id=$5'
const matchGoal = '(user_id,profile_id,resume_id,platform,goal_id)=(g.user_id,g.profile_id,g.resume_id,g.platform,g.goal_id)'
const totals = `SELECT g.*,
  (SELECT count(*)::int FROM applications WHERE ${matchGoal}) AS confirmed,
  (SELECT count(*)::int FROM application_attempts WHERE ${matchGoal}) AS pending
  FROM application_goals g WHERE ${where}`
function progress(row: Params): Params {
  const limit = row.target + row.extra
  const remaining = limit - row.confirmed
  return { ...row, limit, remaining, available: row.state === 'active' ? remaining - row.pending : 0 }
}
async function status(db: DB, keys: string[]) {
  return progress(await one(db, totals + ' AND goal_id=$5', keys))
}

async function record(db: DB, p: Params) {
  checkLinks(p.data, p.platform)
  return one(db, `INSERT INTO applications
    (user_id,profile_id,resume_id,platform,id,sent_at,external_id,title,url,letter,goal_id)
    VALUES ($1,$2,$3,$4,$5,coalesce($6,now()),$7,$8,$9,$10,$11)
    RETURNING id,sent_at,external_id,goal_id`,
    [...ids(p), p.attempt_id ?? randomUUID(), p.sent_at ?? null,
      p.data.external_id, p.data.title, p.data.url, p.data.letter, p.goal_id ?? null])
}

export async function history(db: DB, p: Params, action: string, binding: Params) {
  const scope = ids(p)
  const keys = [...scope, p.goal_id]
  const page = [p.limit ?? 10, p.offset ?? 0]
  if (action === 'get')
    return one(db, `SELECT * FROM applications WHERE ${where} AND id=$5`, [...scope, p.id])
  if (action === 'list')
    return (await db.query(`SELECT id,sent_at,external_id,title,url,goal_id FROM applications
      WHERE ${where} AND ($5::uuid IS NULL OR goal_id=$5)
      ORDER BY sent_at DESC,id LIMIT $6 OFFSET $7`, [...keys, ...page])).rows
  if (action === 'goal_list')
    return (await db.query(totals + ' ORDER BY created_at DESC,goal_id LIMIT $5 OFFSET $6',
      [...scope, ...page])).rows.map(progress)
  if (action === 'goal_status') return status(db, keys)
  if (action === 'goal_pending')
    return (await db.query(`SELECT attempt_id,external_id,created_at FROM application_attempts
      WHERE ${scoped} ORDER BY created_at,attempt_id LIMIT $6 OFFSET $7`, [...keys, ...page])).rows

  if (action === 'goal_create') {
    if (!binding.enabled || !binding.account || !binding.cv) throw new Problem('LINK_PLATFORM_FIRST')
    const row = await one(db, `INSERT INTO application_goals
      (user_id,profile_id,resume_id,platform,target,account,site_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING goal_id`, [...scope, p.target, binding.account, binding.cv])
    return status(db, [...scope, row.goal_id])
  }
  if (action === 'record') {
    verify(binding, p.observed, 'resume')
    if (Boolean(p.goal_id) !== Boolean(p.attempt_id)) throw new Problem('GOAL_AND_ATTEMPT_REQUIRED')
    if (!p.goal_id) {
      const existing = await db.query(`SELECT 1 FROM application_goals WHERE ${where} LIMIT 1`, scope)
      if (existing.rowCount) throw new Problem('GOAL_AND_ATTEMPT_REQUIRED')
      return record(db, p)
    }
  }

  // Under READ COMMITTED the count statement sees commits made while waiting for this lock.
  await one(db, `SELECT 1 FROM application_goals WHERE ${scoped} FOR UPDATE`, keys)
  const goal = await status(db, keys)
  if (action === 'goal_close') {
    if (goal.pending) throw new Problem('RECONCILE_PENDING_FIRST')
    if (goal.state === 'active')
      await db.query(`UPDATE application_goals SET state='closed',closed_at=now() WHERE ${scoped}`, keys)
    return status(db, keys)
  }
  if (action === 'goal_extend') {
    if (binding.account !== goal.account || binding.cv !== goal.site_id) throw new Problem('GOAL_BINDING_CHANGED')
    if (goal.state !== 'completed' || p.expected_limit !== goal.limit || goal.limit >= 2147483647)
      throw new Problem('GOAL_LIMIT_CHANGED')
    await db.query(`UPDATE application_goals SET state='active',closed_at=NULL,extra=extra+1
      WHERE ${scoped}`, keys)
    return status(db, keys)
  }
  if (action === 'prepare') {
    verify(binding, p.observed, 'resume')
    if (goal.state === 'closed') return { allowed: false, reason: 'GOAL_CLOSED' }
    if (goal.state === 'completed') return {
      allowed: false, reason: 'USER_CONFIRMATION_REQUIRED', limit: goal.limit,
      message: `Следующий отклик ${goal.limit + 1} из ${goal.limit}. Требуется подтверждение пользователя`,
    }
    if (!goal.available) return { allowed: false, reason: 'RECONCILE_PENDING_FIRST' }
    if (binding.account !== goal.account || binding.cv !== goal.site_id) throw new Problem('GOAL_BINDING_CHANGED')
    const attempt = await db.query(`INSERT INTO application_attempts
      (user_id,profile_id,resume_id,platform,goal_id,external_id)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING attempt_id,external_id,goal_id`,
      [...keys, p.external_id])
    if (!attempt.rowCount) return { allowed: false, reason: 'RECONCILE_PENDING_FIRST' }
    return { allowed: true, ...attempt.rows[0] }
  }
  const attempt = [...keys, p.attempt_id]
  if (action === 'record') {
    if (binding.account !== goal.account || binding.cv !== goal.site_id) throw new Problem('GOAL_BINDING_CHANGED')
    const prior = (await db.query(`SELECT id,sent_at,external_id,goal_id,
      (external_id=$7 AND title=$8 AND url=$9 AND letter=$10 AND ($11::timestamptz IS NULL OR sent_at=$11)) AS matches
      FROM applications WHERE ${scoped} AND id=$6`,
      [...attempt, p.data.external_id, p.data.title, p.data.url, p.data.letter, p.sent_at ?? null])).rows[0]
    if (prior) {
      const { matches, ...result } = prior
      if (!matches) throw new Problem('ATTEMPT_MISMATCH')
      return result
    }
  }
  const pending = await one(db, `DELETE FROM application_attempts WHERE ${scoped} AND attempt_id=$6
    RETURNING external_id`, attempt)
  if (action === 'release') return status(db, keys)
  if (pending.external_id !== p.data.external_id) throw new Problem('ATTEMPT_MISMATCH')
  const result = await record(db, p)
  if (goal.remaining === 1)
    await db.query(`UPDATE application_goals SET state='completed',closed_at=now() WHERE ${scoped}`, keys)
  return result
}
