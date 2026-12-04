import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { pool, init } from '../src/db.ts'
import { run } from '../src/core.ts'
import { collect } from '../src/bridge.ts'

test('platform scopes share a person, never a feed, account, application or resume', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1')
  await init()
  const user_id = randomUUID()
  const user = { user_id }
  const file = user_id + '.json'
  const path = '/tmp/' + file
  const clear = async () => {
    for (const table of ['applications', 'feeds', 'resumes', 'profiles', 'people'])
      await pool.query('DELETE FROM ' + table + ' WHERE user_id=$1', [user_id])
  }
  t.after(async () => { await clear(); await unlink(path).catch(() => {}); await pool.end() })
  const profile = (key: string) => ({ ...user, profile_id: key })
  const scope = (key: string, platform = key) => ({ ...profile(key), platform, resume_id: 'cv' })
  const observed = (key: string) => ({ account: 'account-' + key, resume: 'external' })
  const card = (url: string) => ({ external_id: '123', title: 'AI', url, description: 'SQL', status: 'open' })
  const packet = (key: string, url: string) => ({
    before: observed(key), after: observed(key), mode: 'resume', complete: true, items: [card(url)],
  })
  const hh = 'https://moscow.hh.ru/vacancy/123', habr = 'https://career.habr.com/vacancies/123'
  await run('user', 'create', { ...user, data: { name: 'Демо' } })
  for (const [key, platform, url] of [['hh', 'hh', hh], ['habr', 'habr', habr],
    ['trud', 'trudvsem.ru', 'https://trudvsem.ru/vacancy/card/company/123'],
    ['manual', 'jobs.example.uz', 'https://jobs.example.uz/post/123']]) {
    const p = profile(key), s = scope(key, platform), who = observed(key)
    await run('profile', 'create', { ...p, data: { name: 'IT' } })
    await run('platforms', 'update', { ...p, platform, account: who.account, enabled: true })
    const list = await run('platforms', 'list', p)
    assert.deepEqual(list.filter((x: any) => x.enabled).map((x: any) => x.platform), [platform])
    assert.equal((await run('profile', 'context', p)).profile.platform, platform)
    await run('resume', 'create', { ...p, resume_id: 'cv', data: { name: 'CV', site_id: 'external' } })
    await run('resume', 'refresh', { ...s, packet: { before: who, after: who, owner: 'Демо', name: 'CV',
      text: key, facts: [{ key: 'Опыт', text: key }] } })
    const cv = await run('resume', 'get', { ...p, resume_id: 'cv' })
    assert.equal(cv.data.facts[0].source, platform + ':resume')
    await run('recommendations', 'refresh', { ...s, packet: packet(key, url) })
    const { goal_id } = await run('applications', 'goal_create', { ...s, target: 2 })
    const choice = { ...p, resume_id: 'cv', account_id: who.account }
    await run('profile', 'select', choice)
    await assert.rejects(run('profile', 'select', { ...choice, account_id: 'wrong' }))
    await assert.rejects(run('profile', 'select', { ...choice, resume_id: 'missing' }))
    assert.deepEqual(await run('profile', 'current', {}), { selected: { ...choice, platform, goal_id } })
    if (key === 'manual') {
      const second = await run('applications', 'goal_create', { ...s, target: 5 })
      assert.deepEqual(await run('profile', 'current', {}), {
        selected: { ...choice, platform, goal_id: null }, multiple_goals: true,
      })
      await run('applications', 'goal_close', { ...s, goal_id: second.goal_id })
      assert.equal((await run('profile', 'current', {})).selected.goal_id, goal_id)
    }
    await run('profile', 'clear', {})
    assert.deepEqual(await run('profile', 'current', {}), { selected: null })
    const { attempt_id } = await run('applications', 'prepare', { ...s, goal_id, observed: who, external_id: '123' })
    await run('applications', 'record', { ...s, goal_id, attempt_id, confirmed: true, observed: who,
      data: { url, title: 'AI', external_id: '123', letter: key } })
  }
  await assert.rejects(run('platforms', 'update', { ...profile('hh'), platform: 'habr',
    enabled: true, account: 'account-hh' }), /ACCOUNT_PLATFORM_MISMATCH/)
  await assert.rejects(run('recommendations', 'list', scope('hh', 'habr')), /NOT_FOUND_IN_SCOPE/)
  await assert.rejects(run('promotion', 'enable', scope('habr')), /PROMOTION_UNSUPPORTED/)
  await assert.rejects(run('recommendations', 'refresh', scope('manual', 'jobs.example.uz')), /BROWSER_IMPORT_UNSUPPORTED/)
  for (const url of [hh, habr + '0', habr.replace('.com/', '.com.example.org/'), habr.replace('vacancies','vacancy')]) {
    await assert.rejects(run('recommendations', 'refresh', { ...scope('habr'), packet: packet('habr', url) }),
      /VACANCY_URL_MISMATCH/)
  }
  assert.throws(() => collect('x', packet('habr', hh), Infinity, 'habr'), /VACANCY_URL_MISMATCH/)
  assert.equal(collect('y', packet('habr', habr), Infinity, 'habr').packet?.items.length, 1)
  const ru = scope('trud', 'trudvsem.ru')
  for (const url of ['https://trudvsem.ru/vacancy/card/company/456', 'https://trudvsem.ru/vacancy/search',
    'https://trudvsem.ru/auth/candidate/cvs', 'https://other.ru/vacancy/card/company/123']) {
    await assert.rejects(run('recommendations', 'refresh', { ...ru, packet: packet('trud', url) }),
      /VACANCY_URL_MISMATCH/)
  }
  assert.equal((await run('recommendations', 'list', ru)).feed_count, 1)
  const [{ goal_id }] = await run('applications', 'goal_list', scope('habr'))
  const target = { ...scope('habr'), goal_id, observed: observed('habr') }
  const { attempt_id } = await run('applications', 'prepare', { ...target, external_id: '456' })
  await assert.rejects(run('applications', 'record', { ...target, attempt_id, confirmed: true,
    data: { url: 'https://hh.ru/vacancy/456', title: 'AI', external_id: '456', letter: '' } }), /VACANCY_URL_MISMATCH/)
  await run('applications', 'release', { ...scope('habr'), goal_id, attempt_id, reason: 'cancelled' })
  const feed = packet('habr', habr)
  feed.items[0].status = 'applied'
  await run('recommendations', 'refresh', { ...scope('habr'), packet: feed })
  assert.equal((await run('recommendations', 'list', { ...scope('habr'), status: 'open' })).total, 0)
  assert.equal((await run('recommendations', 'list', { ...scope('hh'), status: 'open' })).total, 1)
  await run('profile', 'select', { ...profile('hh'), resume_id: 'cv' })
  await run('transfer', 'export', { ...user, file })
  const raw = await readFile(path, 'utf8')
  const altered = JSON.parse(raw)
  altered.vacancies.find((v: any) => v.platform === 'habr').url = hh
  await clear()
  await writeFile(path, JSON.stringify(altered))
  await assert.rejects(run('transfer', 'import', { file }), /VACANCY_URL_MISMATCH/)
  await writeFile(path, raw)
  await run('transfer', 'import', { file })
  assert.deepEqual(await run('profile', 'current', {}), { selected: null })
  assert.equal((await run('recommendations', 'get', { ...ru, id: '123' })).url,
    'https://trudvsem.ru/vacancy/card/company/123')
  for (const key of ['hh', 'habr']) {
    const s = scope(key)
    assert.equal((await run('applications', 'list', s)).length, 1)
    assert.equal((await run('applications', 'goal_list', s))[0].confirmed, 1)
    assert.equal((await run('recommendations', 'get', { ...s, id: '123' })).url, key === 'hh' ? hh : habr)
  }
})
