import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { run } from '../src/core.ts'
import { pool } from '../src/db.ts'
import { empty } from '../src/entities.ts'

test('one owner, two HH accounts, local browser routes and portable profile bindings', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1')
  const user_id = randomUUID(), other = randomUUID()
  const user = { user_id }, file = user_id + '.json', path = '/tmp/' + file
  const a = { ...user, profile_id: 'a', account_id: 'first' }
  const b = { ...user, profile_id: 'b', account_id: 'second' }
  const s = { ...a, resume_id: 'cv', platform: 'hh' }
  const clear = async () => {
    for (const table of ['applications', 'feeds', 'resumes', 'profiles', 'people'])
      await pool.query('DELETE FROM ' + table + ' WHERE user_id=ANY($1)', [[user_id, other]])
  }
  t.after(async () => {
    await clear()
    await unlink(path).catch(() => {})
    await pool.end()
  })
  for (const owner of [user_id, other]) {
    await run('user', 'create', { user_id: owner, data: { name: 'Демо' } })
  }
  for (const p of [a, b]) {
    await run('profile', 'create', { ...user, profile_id: p.profile_id, data: { name: 'Поиск' } })
    await run('platforms', 'update', { ...p, platform: 'hh', enabled: true })
    await run('resume', 'create', { ...p, resume_id: 'cv', data: { name: 'CV', site_id: 'external' } })
  }
  await run('profile', 'create', { ...b, profile_id: 'b2', data: { name: 'Ещё один' } })
  await assert.rejects(run('profile', 'create', { ...a, user_id: other, data: { name: 'Чужой' } }))
  await run('platforms', 'browser', {
    ...user, account_id: 'first', browser: 'chrome', browser_profile: 'OnlyOnDevice',
  })
  await run('platforms', 'browser', { ...user, account_id: 'second', browser: 'iab' })
  assert.equal((await run('platforms', 'accounts', user)).length, 2)
  assert.equal((await run('profile', 'list', { ...user, account_id: 'second' })).length, 2)
  assert.equal((await run('profile', 'context', a)).profile.browser, 'chrome')
  assert.equal((await run('profile', 'context', { ...b, profile_id: 'b2' })).profile.browser, 'iab')
  assert.equal((await run('promotion', 'status', s)).browser_profile, 'OnlyOnDevice')
  await t.test('two bindings to iab still require the selected account and resume', async () => {
    assert.doesNotMatch((await run('profile', 'context', a)).rules[0], /только встроенный/i)
    await run('platforms', 'browser', { ...user, account_id: 'first', browser: 'iab' })
    await run('resume', 'update', { ...b, resume_id: 'cv', data: { site_id: 'second-cv' } })
    for (const p of [a, b]) {
      const ctx = await run('profile', 'context', { ...p, resume_id: 'cv' })
      assert.equal(ctx.profile.account_id, p.account_id)
      assert.equal(ctx.profile.browser, 'iab')
      assert.equal(ctx.profile.browser_profile, null)
      assert.equal(ctx.profile.resume_site_id, p === a ? 'external' : 'second-cv')
      assert.match(ctx.rules[0], /Не переходи в Chrome или Edge/)
      assert.equal((await run('profile', 'context', p)).profile.resume_site_id, undefined)
    }
    const wrongResume = { account: 'first', resume: 'second-cv' }
    await assert.rejects(run('recommendations', 'refresh', {
      ...s, packet: { before: wrongResume, after: wrongResume, mode: 'resume', complete: true, items: [], empty_confirmed: true },
    }), /RESUME_NOT_VERIFIED/)
    await run('platforms', 'browser', {
      ...user, account_id: 'first', browser: 'chrome', browser_profile: 'OnlyOnDevice',
    })
  })
  await run('user', 'update', { ...user, data: { facts: [{ key: 'Общее', text: 'Да', source: 'user' }] } })
  for (const p of [a, b]) assert.equal((await run('profile', 'context', p)).profile.facts.length, 1)
  const wrong = { ...s, account_id: 'second' }
  assert.deepEqual(await run('profile', 'context', { ...a, account_id: 'second' }), empty)
  for (const [group, action] of [['promotion','enable'], ['applications','list'],
    ['recommendations','list'], ['resume','refresh']] as const)
    await assert.rejects(run(group, action, wrong), /NOT_FOUND_IN_SCOPE/)
  await assert.rejects(run('platforms', 'update', {
    ...a, account_id: 'second', platform: 'hh', enabled: true,
  }), /PROFILE_ALREADY_LINKED/)
  const before = { account: 'second', resume: 'external' }
  await assert.rejects(run('recommendations', 'refresh', {
    ...s, packet: { before, after: before, mode: 'resume', complete: true, items: [], empty_confirmed: true },
  }), /ACCOUNT_NOT_VERIFIED/)
  const stamp = '2026-01-02T03:04:05.123456Z'
  const proof = { account: 'first', resume: 'external' }
  await run('recommendations', 'refresh', {
    ...s, packet: { before: proof, after: proof, mode: 'resume', complete: true, items: [], empty_confirmed: true },
  })
  await pool.query('UPDATE feeds SET updated_at=$2 WHERE user_id=$1', [user_id, stamp])
  await run('applications', 'record', {
    ...s, confirmed: true, observed: proof, sent_at: stamp,
    data: { external_id: '1', title: 'Test', url: 'https://hh.ru/vacancy/1', letter: '' },
  })
  const { counts } = await run('transfer', 'export', { ...user, file })
  assert.equal(counts.accounts, 2)
  const raw = await readFile(path, 'utf8')
  assert.ok(!raw.includes('OnlyOnDevice') && !raw.includes('"browser"'))
  await clear()
  await run('transfer', 'import', { file })
  const restored = await pool.query(
    'SELECT updated_at=$2 AS feed, sent_at=$2 AS sent FROM feeds JOIN applications USING(user_id) WHERE user_id=$1',
    [user_id, stamp],
  )
  assert.deepEqual(restored.rows, [{ feed: true, sent: true }])
  assert.equal((await run('profile', 'get', b)).account_id, 'second')
  assert.equal((await run('profile', 'context', a)).profile.browser, null)
  assert.equal((await run('platforms', 'accounts', user)).length, 2)
  await clear()
  const legacy = JSON.parse(raw)
  legacy.format = 'job-search-local/3'
  delete legacy.discovery_searches
  await writeFile(path, JSON.stringify(legacy))
  await run('transfer', 'import', { file })
  assert.deepEqual(await run('recommendations', 'discovery_list', a), [])
  await clear()
  legacy.format = 'job-search-local/2'
  for (const name of ['writing_samples', 'writing_styles', 'application_goals', 'application_attempts'])
    delete legacy[name]
  for (const app of legacy.applications) delete app.goal_id
  await writeFile(path, JSON.stringify(legacy))
  await run('transfer', 'import', { file })
  assert.equal((await run('applications', 'list', s))[0].goal_id, null)
  await clear()
  legacy.format = 'job-search-local/1'
  legacy.people[0].accounts = { hh: 'old' }
  delete legacy.accounts
  for (const profile of legacy.profiles) delete profile.account_id
  await writeFile(path, JSON.stringify(legacy))
  await run('transfer', 'import', { file })
  assert.equal((await run('profile', 'get', { ...user, profile_id: 'b' })).account_id, 'old')
  assert.equal((await run('platforms', 'accounts', user)).length, 1)
})
