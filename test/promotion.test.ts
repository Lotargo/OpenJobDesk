import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../src/core.ts'
import { pool } from '../src/db.ts'

test('promotion uses one scoped timer, site identity, atomic attempts and verified success', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1')
  const user_id = randomUUID()
  const profile = { user_id, profile_id: 'p' }
  const scope = { ...profile, resume_id: 'r1', platform: 'hh' }
  const target = { owner: 'Демо', title: 'Пекарь', site_id: 'demo_cv' }
  const call = (action: string, options = {}) => run('promotion', action, { ...scope, ...options })
  t.after(async () => {
    for (const name of ['resumes', 'profiles', 'people'])
      await pool.query('DELETE FROM ' + name + ' WHERE user_id=$1', [user_id])
    await pool.end()
  })
  await run('user', 'create', { user_id, data: { name: target.owner } })
  await run('profile', 'create', { ...profile, data: { name: 'Демо' } })
  for (const resume_id of ['r1', 'r2'])
    await run('resume', 'create', {
      ...profile,
      resume_id,
      data: { name: target.title, site_id: resume_id === 'r1' ? target.site_id : 'second' },
    })
  assert.equal((await call('status')).enabled, false)
  await assert.rejects(call('enable'), /LINK_ACCOUNT/)
  await run('platforms', 'update', { ...profile, platform: 'hh', enabled: true, account: 'demo1' })
  await assert.rejects(call('configure', { interval_minutes: 239 }))
  assert.equal((await call('enable')).due, true)
  assert.equal((await call('status', { resume_id: 'r2' })).enabled, false)
  for (const key of ['owner', 'site_id', 'title'])
    await assert.rejects(call('start', { ...target, [key]: 'other' }), /MISMATCH/)
  const attempts = await Promise.allSettled([call('start', target), call('start', target)])
  const approved = attempts.flatMap((a) =>
    a.status === 'fulfilled' && a.value.allowed ? [a.value.attempt] : [],
  )
  assert.equal(approved.length, 1)
  assert.equal((await call('start', target)).allowed, false)
  await assert.rejects(call('finish', { attempt: randomUUID(), outcome: 'lifted' }), /STALE/)
  const retry_at = new Date(Date.now() + 60000).toISOString()
  const deferred = await call('finish', { attempt: approved[0], outcome: 'cooldown', retry_at })
  assert.equal(deferred.next_at.toISOString(), retry_at)
  assert.equal(deferred.last_success, null)
  await pool.query("UPDATE promotions SET retry_at=now()-interval '1 minute' WHERE user_id=$1", [user_id])
  const { attempt } = await call('start', target)
  const result = await call('finish', { attempt, outcome: 'lifted' })
  assert.ok(result.delay_minutes >= 1 && result.delay_minutes <= 15)
  assert.equal(
    result.next_at.getTime() - result.last_success.getTime(),
    (240 + result.delay_minutes) * 60000,
  )
  assert.equal((await call('status')).next_at.getTime(), result.next_at.getTime())
  await assert.rejects(call('finish', { attempt, outcome: 'lifted' }), /STALE/)
  const changed = await call('configure', { interval_minutes: 360 })
  assert.equal(
    changed.next_at.getTime() - result.last_success.getTime(),
    (360 + result.delay_minutes) * 60000,
  )
  const delays = new Set<number>()
  for (let n = 0; n < 30; n++) {
    await pool.query("UPDATE promotions SET last_success=now()-interval '1 day' WHERE user_id=$1", [
      user_id,
    ])
    const next = await call('start', target)
    const saved = await call('finish', { attempt: next.attempt, outcome: 'lifted' })
    assert.ok(saved.delay_minutes >= 1 && saved.delay_minutes <= 15)
    assert.equal(
      saved.next_at.getTime() - saved.last_success.getTime(),
      (360 + saved.delay_minutes) * 60000,
    )
    delays.add(saved.delay_minutes)
  }
  assert.ok(delays.size > 1)
  assert.equal((await call('disable')).next_at, null)
  assert.equal((await call('enable')).due, false)
  await assert.rejects(
    run('platforms', 'update', { ...profile, platform: 'hh', enabled: true, account: 'changed' }),
    /PROFILE_ALREADY_LINKED/,
  )
  assert.equal((await call('status')).binding_ok, true)
  await run('resume', 'update', { ...profile, resume_id: 'r1', data: { site_id: 'changed' } })
  assert.equal((await call('status')).binding_ok, false)
  assert.equal((await call('start', target)).allowed, false)
})
