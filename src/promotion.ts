import { randomInt, randomUUID } from 'node:crypto'
import { type DB, one, Problem } from './db.ts'
import type { Params } from './entities.ts'
import { ids } from './search.ts'

const where = 'user_id=$1 AND profile_id=$2 AND resume_id=$3 AND platform=$4'
const minute = 60_000

// The scheduler can wake early. A pending click without confirmation is
// treated conservatively for one interval, including after a process crash.
function state(row: Params, binding: Params, now: number) {
  const minutes = row.interval_minutes ?? 240
  const matches = Boolean(
    binding.enabled &&
      binding.account &&
      binding.cv &&
      (!row.account || (binding.account === row.account && binding.cv === row.site_id)),
  )
  const last = Math.max(row.last_success?.getTime() ?? 0, row.started_at?.getTime() ?? 0)
  const delay = row.delay_minutes ?? 0
  const earliest = Math.max(last ? last + (minutes + delay) * minute : 0, row.retry_at?.getTime() ?? 0)
  const enabled = Boolean(row.enabled)
  return {
    enabled,
    interval_minutes: minutes,
    delay_minutes: delay,
    min_delay_minutes: 1,
    max_delay_minutes: 15,
    binding_ok: matches,
    due: enabled && matches && now >= earliest,
    next_at: enabled && matches ? new Date(earliest || now) : null,
    last_success: row.last_success ?? null,
    last_outcome: row.last_outcome ?? null,
  }
}

export async function promotion(db: DB, action: string, p: Params, binding: Params) {
  const keys = ids(p)
  const target = await one(
    db,
    `SELECT u.data->>'name' AS owner,r.data->>'name' AS title,
    r.data->>'site_id' AS site_id FROM resumes r JOIN people u USING(user_id)
    WHERE user_id=$1 AND profile_id=$2 AND resume_id=$3`,
    keys.slice(0, 3),
  )
  if (action === 'enable' || action === 'configure') {
    if (!binding.enabled || !binding.account || !binding.cv)
      throw new Problem('LINK_ACCOUNT_AND_RESUME_FIRST')
    await db.query(
      `INSERT INTO promotions (user_id,profile_id,resume_id,platform,account,site_id)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [...keys, binding.account, binding.cv],
    )
  }
  const current = (await db.query(`SELECT * FROM promotions WHERE ${where} FOR UPDATE`, keys)).rows[0] ?? {}
  const status = state(current, binding, Date.now())
  if (action === 'status') return {
    ...status, target, account_id: binding.account, browser: binding.browser, browser_profile: binding.browser_profile,
  }
  if (action === 'disable' && !current.enabled) return status
  let row
  switch (action) {
    case 'enable':
      row = await one(
        db,
        `UPDATE promotions SET enabled=true,account=$5,site_id=$6 WHERE ${where} RETURNING *`,
        [...keys, binding.account, binding.cv],
      )
      break
    case 'disable':
      row = await one(
        db,
        `UPDATE promotions SET enabled=false,attempt=NULL WHERE ${where} RETURNING *`,
        keys,
      )
      break
    case 'configure':
      row = await one(db, `UPDATE promotions SET interval_minutes=$5 WHERE ${where} RETURNING *`, [
        ...keys,
        p.interval_minutes,
      ])
      break
    case 'start': {
      if (!status.due) return { ...status, allowed: false }
      if (p.owner !== target.owner || p.title !== target.title || p.site_id !== target.site_id) {
        throw new Problem('PROMOTION_TARGET_MISMATCH')
      }
      const attempt = randomUUID()
      await one(
        db,
        `UPDATE promotions SET attempt=$5,started_at=now(),last_outcome='pending'
        WHERE ${where} RETURNING 1`,
        [...keys, attempt],
      )
      return { allowed: true, attempt, target }
    }
    case 'finish': {
      if (!current.attempt || current.attempt !== p.attempt || !current.enabled || !status.binding_ok)
        throw new Problem('STALE_PROMOTION_ATTEMPT')
      const ok = p.outcome === 'lifted'
      const retry = p.outcome === 'cooldown' && p.retry_at ? new Date(p.retry_at) : null
      if (p.retry_at && (!retry || retry.getTime() <= Date.now())) throw new Problem('INVALID_RETRY_TIME')
      row = await one(
        db,
        `UPDATE promotions SET attempt=NULL,last_outcome=$5,
        last_success=CASE WHEN $6 THEN now() ELSE last_success END,
        started_at=CASE WHEN $6 OR $7::timestamptz IS NOT NULL THEN NULL ELSE started_at END,
        retry_at=$7,delay_minutes=coalesce($8::int,delay_minutes) WHERE ${where} RETURNING *`,
        [...keys, p.outcome, ok, retry, ok ? randomInt(1, 16) : null],
      )
      break
    }
    default:
      throw new Problem('UNKNOWN_ACTION')
  }
  return state(row, binding, Date.now())
}
