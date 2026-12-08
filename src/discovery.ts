import { one, Problem, type DB } from './db.ts'
import type { Params } from './entities.ts'

export async function discovery(db: DB, action: string, p: Params) {
  const scope = [p.user_id, p.profile_id]
  if (action === 'discovery_get') {
    return one(db, `SELECT search_id,checked_at,data FROM discovery_searches
      WHERE user_id=$1 AND profile_id=$2 AND search_id=$3`, [...scope, p.search_id])
  }
  await one(db, 'SELECT 1 FROM profiles WHERE user_id=$1 AND profile_id=$2', scope)
  if (action === 'discovery_list') {
    const { rows } = await db.query(
      `SELECT search_id,checked_at,data->>'query' AS query,data->>'location' AS location,
        data->>'from_date' AS from_date,data->>'to_date' AS to_date,jsonb_array_length(data->'items') AS items_count
      FROM discovery_searches WHERE user_id=$1 AND profile_id=$2
        AND ($3::text IS NULL OR lower(data->>'location')=lower($3))
      ORDER BY checked_at DESC,search_id DESC LIMIT $4 OFFSET $5`,
      [...scope, p.location ?? null, Math.min(p.limit ?? 10, 50), p.offset ?? 0],
    )
    return rows
  }
  const values = [...scope, p.search_id, p.checked_at, JSON.stringify(p.data)]
  const { rows: [inserted] } = await db.query(
    `INSERT INTO discovery_searches(user_id,profile_id,search_id,checked_at,data)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,profile_id,search_id) DO NOTHING RETURNING checked_at`,
    values,
  )
  if (!inserted) {
    const existing = await one(db, `SELECT checked_at=$4::timestamptz AND data=$5::jsonb AS same
      FROM discovery_searches WHERE user_id=$1 AND profile_id=$2 AND search_id=$3`, values)
    if (!existing.same) throw new Problem('DISCOVERY_SEARCH_CONFLICT')
  }
  return { saved: true, reused: !inserted, search_id: p.search_id, items_count: p.data.items.length }
}
