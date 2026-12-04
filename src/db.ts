import pg from 'pg'
import { readFile } from 'node:fs/promises'

export const pool = new pg.Pool({ max: 4, connectionTimeoutMillis: 3000 })
export type DB = pg.PoolClient
export class Problem extends Error {}
export async function init() {
  await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'))
}
export async function transaction<T>(fn: (db: DB) => Promise<T>, readCommitted = false) {
  const db = await pool.connect()
  try {
    await db.query(readCommitted ? 'BEGIN ISOLATION LEVEL READ COMMITTED' : 'BEGIN ISOLATION LEVEL REPEATABLE READ')
    const result = await fn(db)
    await db.query('COMMIT')
    return result
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    db.release()
  }
}

export async function one(db: DB, sql: string, params: unknown[]) {
  const { rows } = await db.query(sql, params)
  if (!rows.length) throw new Problem('NOT_FOUND_IN_SCOPE')
  return rows[0]
}

export function errorCode(e: unknown): string {
  if (e instanceof Problem) return e.message
  const code = (e as { code?: string })?.code
  if (code === '23505') return 'ID_CONFLICT'
  if (code === '23503') return 'INVALID_PARENT'
  if (code === '40001') return 'CONCURRENT_CHANGE_RETRY'
  if (code === 'EEXIST') return 'FILE_EXISTS'
  if (e instanceof SyntaxError || (e as Error)?.name === 'ZodError') return 'INVALID_INPUT'
  return 'OPERATION_FAILED'
}
