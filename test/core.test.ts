import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { run } from '../src/core.ts'
import { pool } from '../src/db.ts'
import { empty } from '../src/entities.ts'

const u = 'test_' + randomUUID(),
  other = 'test_' + randomUUID()
const file = u + '.json',
  path = '/tmp/' + file
const base = { user_id: u, profile_id: 'p1', resume_id: 'r1', platform: 'hh' }
const p = { user_id: u, profile_id: 'p1' }
const selection = { ...p, resume_id: 'r1' }
const proof = { account: 'demo1', resume: 'cv1' }
const makeCard = (n: number) => ({
  external_id: String(n),
  title: 'Разработчик ' + n,
  url: 'https://hh.ru/vacancy/' + n,
  description: 'Описание PostgreSQL ' + n,
})
const packet = (items: unknown[]) => ({
  before: proof,
  after: proof,
  items,
  mode: 'resume',
  complete: true,
})
const refresh = (items: unknown[]) => run('recommendations', 'refresh', { ...base, packet: packet(items) })
const list = (params = {}) => run('recommendations', 'list', { ...base, ...params })
const projectContext = () => run('profile', 'context', selection)
function cli(...args: string[]) {
  const result = spawnSync('jobs', args, { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}
async function clear() {
  for (const table of ['applications', 'feeds', 'resumes', 'profiles', 'people'])
    await pool.query('DELETE FROM ' + table + ' WHERE user_id=ANY($1)', [[u, other]])
}
test('Compose integration', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1', 'Use compose.test.yaml only')
  t.after(async () => {
    await clear()
    await unlink(path).catch(() => {})
    await pool.end()
  })
  await t.test('users, profile isolation and wrong parents', async () => {
    for (const user_id of [u, other]) {
      await run('user', 'create', {
        user_id,
        data: { name: 'Демо', facts: [{ key: 'sql', text: '2 года', source: 'user' }] },
      })
    }
    for (const [user_id, profile_id] of [
      [u, 'p1'],
      [u, 'p2'],
      [other, 'p3'],
    ]) {
      await run('profile', 'create', { user_id, profile_id, data: { name: 'Демо' } })
      await run('platforms', 'update', {
        user_id,
        profile_id,
        platform: 'hh',
        account: 'demo1',
        enabled: true,
      })
      for (const resume_id of profile_id === 'p1' ? ['r1', 'r2'] : ['r3']) {
        const keys = { user_id, profile_id, resume_id }
        await run('resume', 'create', { ...keys, data: { name: 'CV', site_id: 'cv1' } })
        await run('recommendations', 'refresh', { ...keys, platform: 'hh', packet: packet([makeCard(1)]) })
      }
    }
    assert.deepEqual(await run('profile', 'context', { ...p, user_id: other }), empty)
    await assert.rejects(list({ user_id: other }), /NOT_FOUND/)
    await assert.rejects(
      run('resume', 'update', { ...selection, profile_id: 'p2', data: { name: 'wrong' } }),
      /NOT_FOUND/,
    )
    await assert.rejects(run('resume', 'create', { ...selection, user_id: other, data: { name: 'wrong' } }))
    assert.equal((await run('resume', 'list', p)).length, 2)
  })
  await t.test('fact conflict, disabled rules, no credential inputs', async () => {
    await run('resume', 'update', {
      ...selection,
      data: { facts: [{ key: 'SQL', text: '8 лет', source: 'cv' }] },
    })
    await run('rules', 'update', { ...p, items: [{ text: 'Коротко' }, { text: 'Скрыть', active: false }] })
    const c = await projectContext()
    assert.deepEqual(c.profile.facts, [])
    assert.deepEqual(c.profile.conflicts, ['sql'])
    assert.deepEqual(c.rules.slice(1), ['Коротко'])
    assert.equal((await run('profile', 'context', p)).profile.facts.length, 1)
    await assert.rejects(run('user', 'update', { user_id: u, data: { password: 'SYNTHETIC' } }))
    await assert.rejects(
      run('rules', 'update', { ...p, items: [{ text: 'cookie=SYNTHETIC' }] }),
      /PRIVATE_INPUT/,
    )
    await assert.rejects(refresh([{ ...makeCard(1), url: 'https://hh.ru/vacancy/1?token=SYNTHETIC' }]))
    assert.equal(JSON.stringify(await projectContext()).includes('SYNTHETIC'), false)
  })
  await t.test('resume refresh verifies both observations, keeps manual facts and isolates other CVs', async () => {
    const cv = {
      before: proof, after: proof, owner: 'Демо', name: 'CV', text: 'Опыт работы',
      facts: [{ key: 'Формат', text: 'Удалённо' }],
    }
    const save = (patch = {}) => run('resume', 'refresh', { ...base, packet: { ...cv, ...patch } })
    const old = await run('resume', 'get', selection)
    for (const patch of [
      { owner: 'Другой' }, { name: 'Другой' }, { before: { ...proof, account: 'wrong' } },
      { after: { ...proof, resume: 'wrong' } }, { text: ' ' }, { text: 'cookie=fixture' },
    ]) await assert.rejects(save(patch))
    assert.deepEqual(await run('resume', 'get', selection), old)
    assert.deepEqual(await save(), { saved: true, chars: cv.text.length, imported_facts: 1, kept_facts: 1 })
    await save({ text: 'Новый текст' })
    const { data } = await run('resume', 'get', selection)
    assert.equal(data.text, 'Новый текст')
    assert.deepEqual(data.facts, [...old.data.facts, { ...cv.facts[0], source: 'hh:resume' }])
    assert.equal((await run('resume', 'get', { ...selection, resume_id: 'r2' })).data.text, undefined)
    assert.ok(!JSON.stringify(await projectContext()).includes(data.text))
  })
  await t.test('atomic replacement, duplicates, mismatched identity and incomplete lists', async () => {
    const a = makeCard(1),
      b = { ...makeCard(2), title: a.title, description: a.description }
    assert.equal((await refresh([a, a, b])).count, 2)
    for (const changes of [
      { complete: false },
      { items: [] },
      { after: { ...proof, account: 'other' } },
      { before: { ...proof, resume: 'other' } },
    ]) {
      await assert.rejects(
        run('recommendations', 'refresh', { ...base, packet: { ...packet([a]), ...changes } }),
      )
      assert.equal((await list()).total, 2)
    }
    const data = { external_id: a.external_id, url: a.url, title: a.title, letter: 'Письмо' }
    await assert.rejects(
      run('applications', 'record', {
        ...base,
        data,
        observed: { ...proof, account: 'other' },
        confirmed: true,
      }),
    )
    const { id } = await run('applications', 'record', { ...base, data, observed: proof, confirmed: true })
    assert.equal((await list()).total, 2)
    await refresh([makeCard(3)])
    await assert.rejects(run('recommendations', 'get', { ...base, id: '1' }), /NOT_FOUND/)
    assert.equal((await run('applications', 'get', { ...base, id })).letter, data.letter)
    assert.equal((await run('applications', 'list', { ...base, resume_id: 'r2' })).length, 0)
    await run('recommendations', 'refresh', { ...base, packet: { ...packet([]), empty_confirmed: true } })
    assert.equal((await list()).total, 0)
    for (const s of [
      { resume_id: 'r2' },
      { profile_id: 'p2', resume_id: 'r3' },
      { user_id: other, profile_id: 'p3', resume_id: 'r3' },
    ])
      assert.equal((await list(s)).total, 1)
  })
  await t.test('literal whole phrases, keyword exclusions and coverage across the entire feed', async () => {
    await refresh([
      { ...makeCard(1), description: 'S3 storage, Cxx, XNET' },
      { ...makeCard(2), description: 'RAG/LLM, C++, .NET, ML-инженер' },
      { ...makeCard(3), description: null },
    ])
    assert.equal((await list({ query: 'rag' })).total, 2)
    for (const query of ['rag', 'C++', '.NET', 'инженер']) {
      const r = await list({ query, search_in: 'description', whole_words: true })
      assert.equal(r.feed_count, 3)
      assert.equal(r.missing_descriptions, 1)
      assert.deepEqual(r.items.map((i: { id: string }) => i.id), ['2'])
    }
    assert.equal((await list({ query: '.*', whole_words: true })).total, 0)
    await run('keywords', 'update', { ...p, items: [{ phrase: 'rag', whole_words: true, exclude: true }] })
    assert.equal((await list()).total, 2)
    await run('keywords', 'update', { ...p, items: [] })
  })
  await t.test('400 x 25 cards, SQL projections, stable sort, no feed in context', async () => {
    const initial = await projectContext()
    const rows = Array.from({ length: 400 }, (_, page) =>
      Array.from({ length: 25 }, (_, i) => makeCard(page * 25 + i + 1)),
    ).flat()
    rows[75].description += ' Рейтинг'
    rows[76].description += ' Исключить'
    assert.equal((await refresh(rows)).count, 10000)
    for (const limit of [10, 25, 37, 50, 100]) {
      const r = await list({ limit, query: 'postgresql', search_in: 'description', titles_only: true })
      assert.equal(r.total, 10000)
      assert.equal(r.items.length, limit)
      assert.equal(typeof r.items[0], 'string')
    }
    assert.equal((await list({ limit: 25, offset: 25 })).items[0].id, '26')
    assert.equal((await list({ offset: 10000 })).total, 10000)
    assert.deepEqual(Object.keys((await list()).items[0]).sort(), ['id', 'title'])
    assert.equal((await list({ query: 'postgresql', search_in: 'title' })).total, 0)
    assert.equal((await list({ query: 'разработчик', search_in: 'title' })).total, 10000)
    await run('keywords', 'update', {
      ...p,
      items: [
        { phrase: 'рейтинг', weight: 4 },
        { phrase: 'исключить', exclude: true },
      ],
    })
    const result = await list({ sort: 'relevance', include_description: true })
    assert.equal(result.total, 9999)
    assert.equal(result.items[0].id, '76')
    assert.ok(result.items[0].description.includes('Рейтинг'))
    assert.deepEqual(await projectContext(), initial)
  })
  const discoveryId = randomUUID()
  const discoveryScope = { ...p, search_id: discoveryId, checked_at: '2026-12-07T07:00:00.001Z' }
  const discoveryBody = {
    query: 'Поддержка и услуги',
    location: 'Город',
    from_date: '2026-12-01',
    to_date: '2026-12-07',
    sources: [{ name: 'Публичный канал', status: 'partial' }],
    items: [{
      title: 'Открытый поиск',
      url: 'https://t.me/example/5',
      status: 'unconfirmed',
      published_on: '2026-12-05',
      pay: 'от 4000 руб. за смену',
      training: 'Стажировка',
      evidence_urls: ['https://t.me/example/4'],
    }],
  }
  await t.test('open searches are scoped, ordered, append-only and idempotent', async () => {
    const before = (await list()).total
    const saved = await Promise.all([
      run('recommendations', 'discovery_save', { ...discoveryScope, data: discoveryBody }),
      run('recommendations', 'discovery_save', { ...discoveryScope, data: discoveryBody }),
    ])
    assert.deepEqual(saved.map((row) => row.reused).sort(), [false, true])
    assert.equal(saved[0].items_count, 1)
    await assert.rejects(run('recommendations', 'discovery_save', {
      ...discoveryScope, data: { ...discoveryBody, query: 'Другая подборка' },
    }), /DISCOVERY_SEARCH_CONFLICT/)

    const later = { ...discoveryScope, search_id: randomUUID(), checked_at: '2026-12-08T08:00:00Z' }
    await run('recommendations', 'discovery_save', {
      ...later, data: { ...discoveryBody, sources: [{ name: 'Доска объявлений', status: 'blocked' }], items: [] },
    })
    await run('recommendations', 'discovery_save', {
      ...later, search_id: randomUUID(), data: { ...discoveryBody, location: 'Другой город' },
    })
    const found = await run('recommendations', 'discovery_list', { ...p, location: 'город' })
    assert.deepEqual(found.map((row: { search_id: string; items_count: number }) =>
      [row.search_id, row.items_count]), [[later.search_id, 0], [discoveryId, 1]])
    assert.deepEqual((await run('recommendations', 'discovery_get', { ...p, search_id: discoveryId })).data, discoveryBody)
    assert.deepEqual(await run('recommendations', 'discovery_list', { user_id: other, profile_id: 'p3' }), [])
    await assert.rejects(run('recommendations', 'discovery_get', {
      ...p, profile_id: 'p2', search_id: discoveryId,
    }), /NOT_FOUND_IN_SCOPE/)
    assert.equal((await list()).total, before)
  })
  await t.test('MCP stdio and CLI share all ten groups', async () => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(
      new StdioClientTransport({
        command: 'jobs',
        args: ['mcp'],
        env: { ...(process.env as Record<string, string>) },
        stderr: 'pipe',
      }),
    )
    try {
      const { tools } = await client.listTools()
      assert.equal(tools.length, 10)
      assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(cli('--help')).sort())
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args })
        const body = JSON.parse((result.content as { text: string }[])[0].text)
        assert.ok(!result.isError, body.error)
        return body
      }
      await call('profile', { ...p, action: 'update', data: { name: 'Из MCP' } })
      assert.equal(cli('profile', 'get', '--user', u, '--profile', 'p1').data.name, 'Из MCP')
      cli('user', 'update', '--user', u, '--data', JSON.stringify({ name: 'Из CLI' }))
      assert.equal((await call('user', { action: 'get', user_id: u })).data.name, 'Из CLI')
      assert.equal((await call('recommendations', { ...base, action: 'list', limit: 3 })).items.length, 3)
      for (const name of ['resume', 'keywords', 'rules', 'platforms'])
        assert.ok(await call(name, { ...p, action: 'list' }))
      assert.equal((await call('applications', { ...base, action: 'list' })).length, 1)
      assert.equal((await call('promotion', { ...base, action: 'status' })).enabled, false)
      assert.equal((await call('recommendations', {
        ...discoveryScope, action: 'discovery_save', data: discoveryBody,
      })).reused, true)
      assert.equal(cli('recommendations', 'discovery_list', '--user', u, '--profile', 'p1', '--location', 'Город').length, 2)
      await call('transfer', { action: 'export', user_id: u, file })
    } finally {
      await client.close()
    }
  })
  await t.test('parallel selections, malformed packet and both export scopes', async () => {
    const [a, b, missing] = await Promise.all([
      run('profile', 'context', selection),
      run('profile', 'context', { user_id: other, profile_id: 'p3', resume_id: 'r3' }),
      run('profile', 'context', { ...selection, user_id: other }),
    ])
    assert.equal(a.profile.name, 'Из CLI')
    assert.equal(b.profile.name, 'Демо')
    assert.equal(b.rules.length, 1)
    assert.deepEqual(missing, empty)
    const allFile = 'all_' + file
    try {
      const result = await run('transfer', 'export', { all: true, file: allFile })
      const all = JSON.parse(await readFile('/tmp/' + allFile, 'utf8'))
      assert.equal(all.people.length, result.counts.people)
      assert.ok(all.people.some((v: { user_id: string }) => v.user_id === other))
      assert.ok(all.people.some((v: { user_id: string }) => v.user_id === u))
      assert.equal(JSON.stringify(all).includes('SYNTHETIC'), false)
    } finally {
      await unlink('/tmp/' + allFile).catch(() => {})
    }
    const bad = spawnSync('jobs', ['user', 'update', '--user', u, '--data', '{"password":"SYNTHETIC"}'], {
      encoding: 'utf8',
    })
    assert.notEqual(bad.status, 0)
    assert.ok(!(bad.stdout + bad.stderr).includes('SYNTHETIC'))
    const wrong = await run('profile', 'context', { ...p, profile_id: 'p2' })
    assert.ok(!Object.hasOwn(wrong.profile, 'resume_id'))
    assert.ok(!wrong.profile.resume)
  })
  await t.test('portable subset, collision rollback, restore all rows', async () => {
    const backup = JSON.parse(await readFile(path, 'utf8'))
    assert.equal(backup.people.length, 1)
    assert.equal(backup.vacancies.length, 10002)
    assert.equal(backup.discovery_searches.length, 3)
    assert.equal(JSON.stringify(backup).includes(other), false)
    await assert.rejects(run('transfer', 'import', { file }))
    assert.equal((await list()).total, 9999)
    await clear()
    await run('transfer', 'import', { file })
    assert.equal((await list()).total, 9999)
    assert.equal((await run('applications', 'list', base)).length, 1)
    const snapshot = await run('recommendations', 'discovery_get', { ...p, search_id: discoveryId })
    assert.deepEqual(snapshot.data, discoveryBody)
    await assert.rejects(run('transfer', 'export', { file: '../hidden.json', all: true }))
  })
})
