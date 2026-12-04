import { type DB, one, Problem } from './db.ts'
import { checkLinks, packet, observed, type Group } from './input.ts'
import type { Params } from './entities.ts'
import type { z } from 'zod'

export const where = 'user_id=$1 AND profile_id=$2 AND resume_id=$3 AND platform=$4'
export const ids = (p: Params) => [p.user_id, p.profile_id, p.resume_id, p.platform]
export async function lookup(db: DB, p: Params, lock = false) {
  return one(
    db,
    `SELECT a.account_id AS account,a.browser,a.browser_profile,r.data->>'site_id' AS cv,
    p.platforms ? $4 AS enabled,p.keywords
    FROM resumes r JOIN profiles p USING(user_id,profile_id)
    LEFT JOIN accounts a ON a.user_id=p.user_id AND a.account_id=p.account_id AND a.platform=$4
    WHERE r.user_id=$1 AND r.profile_id=$2 AND r.resume_id=$3
      AND (p.account_id IS NULL OR a.account_id IS NOT NULL) ${lock ? 'FOR SHARE OF p,r' : ''}`,
    ids(p),
  )
}
export function verify(binding: Params, value: z.infer<typeof observed>, mode: string) {
  if (!binding.enabled) throw new Problem('PLATFORM_DISABLED')
  if (!binding.account || binding.account !== value.account) throw new Problem('ACCOUNT_NOT_VERIFIED')
  if ((mode === 'resume' || value.resume) && (!binding.cv || binding.cv !== value.resume))
    throw new Problem('RESUME_NOT_VERIFIED')
}
export async function replaceFeed(db: DB, p: Params, binding: Params, input: z.infer<typeof packet>) {
  verify(binding, input.before, input.mode)
  verify(binding, input.after, input.mode)
  if (input.before.resume !== input.after.resume) throw new Problem('RESUME_CHANGED')
  if (!input.items.length && !input.empty_confirmed) throw new Problem('EMPTY_NOT_CONFIRMED')
  for (const item of input.items) checkLinks(item, p.platform)
  const keys = ids(p)
  await db.query(`DELETE FROM feeds WHERE ${where}`, keys)
  const feed = await one(
    db,
    `INSERT INTO feeds (user_id,profile_id,resume_id,platform,mode)
    VALUES ($1,$2,$3,$4,$5) RETURNING platform,mode,updated_at`,
    [...keys, input.mode],
  )
  let missing = 0,
    count = 0
  for (let i = 0; i < input.items.length; i += 250) {
    const batch = input.items.slice(i, i + 250).map((card, j) => ({ ...card, position: i + j + 1 }))
    const result = await db.query(
      `INSERT INTO vacancies (user_id,profile_id,resume_id,platform,external_id,title,description,url,employer,position,conditions,status)
      SELECT $1,$2,$3,$4,x.external_id,x.title,x.description,x.url,x.employer,x.position,x.conditions,x.status
      FROM jsonb_to_recordset($5) AS x(external_id text,title text,description text,url text,employer text,position int,conditions text,status text)
      ORDER BY x.position ON CONFLICT DO NOTHING RETURNING description IS NULL AS missing`,
      [...keys, JSON.stringify(batch)],
    )
    count += result.rows.length
    missing += result.rows.filter((r) => r.missing).length
  }
  return { ...feed, count, missing_descriptions: missing }
}
// Only literal phrases reach the PostgreSQL pattern, including terms like C++ and .NET.
function wholePhrase(phrase: string) {
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return '(^|[^[:alnum:]_])' + literal + '($|[^[:alnum:]_])'
}
export async function search(db: DB, p: Params, binding: Params) {
  if (p.titles_only && p.include_description) throw new Problem('INCOMPATIBLE_FIELDS')
  const feed = (await db.query(
    `SELECT updated_at,mode,
      (SELECT count(*)::int FROM vacancies WHERE ${where}) AS feed_count,
      (SELECT count(*)::int FROM vacancies WHERE ${where} AND description IS NULL) AS missing_descriptions
    FROM feeds WHERE ${where}`, ids(p),
  )).rows[0]
  if (!feed) return { updated_at: null, feed_count: 0, missing_descriptions: 0, total: 0, items: [] }
  const keywords = binding.keywords.map((k: Params) =>
    k.whole_words ? { ...k, pattern: wholePhrase(k.phrase) } : k,
  )
  const column =
    p.search_in === 'title'
      ? 'title'
      : p.search_in === 'description'
        ? "coalesce(description,'')"
        : "concat_ws(' ',title,description)"
  const match = p.query && p.whole_words
    ? `${column} ~* $6`
    : `strpos(lower(${column}),lower($6))>0`
  const order = (p.sort === 'relevance' ? 'score DESC,' : '') + 'position,external_id'
  const statusField = " || CASE WHEN status IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('status',status) END"
  const projection = p.titles_only
    ? 'to_jsonb(title)'
    : p.include_description
      ? "jsonb_build_object('id',external_id,'title',title,'description',description)" + statusField
      : "jsonb_build_object('id',external_id,'title',title)" + statusField
  const result = await one(
    db,
    `WITH matches AS (
    SELECT external_id,title,position,status,${p.include_description ? 'description,' : ''} weights.score
    FROM vacancies v CROSS JOIN LATERAL (
      SELECT coalesce(sum(k.weight),0) AS score, coalesce(bool_or(k.exclude),false) AS blocked
      FROM jsonb_to_recordset($5) AS k(phrase text,weight int,exclude boolean,pattern text)
      WHERE CASE WHEN k.pattern IS NOT NULL THEN concat_ws(' ',v.title,v.description) ~* k.pattern
        ELSE strpos(lower(concat_ws(' ',v.title,v.description)),lower(k.phrase))>0 END
    ) weights
    WHERE ${where} AND NOT weights.blocked AND ${match} AND ($9::text IS NULL OR status=$9)
  ), chosen AS (SELECT * FROM matches ORDER BY ${order} LIMIT $7 OFFSET $8)
  SELECT (SELECT count(*)::int FROM matches) AS total,
    coalesce(jsonb_agg(${projection} ORDER BY ${order}),'[]') AS items FROM chosen`,
    [...ids(p), JSON.stringify(keywords), p.query && p.whole_words ? wholePhrase(p.query) : p.query ?? '',
      p.limit ?? 10, p.offset ?? 0, p.status ?? null],
  )
  return { ...feed, ...result }
}
