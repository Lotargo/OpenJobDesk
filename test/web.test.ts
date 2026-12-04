import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { web } from '../src/web.ts'
import { pool } from '../src/db.ts'
import { run } from '../src/core.ts'

test('Local cabinet uses the same records as CLI and hooks', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1')
  const user_id = randomUUID()
  const u = { user_id },
    p = { ...u, profile_id: 'it' },
    r = { ...p, resume_id: 'cv' }
  const server = web().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    for (const table of ['resumes', 'profiles', 'people'])
      await pool.query('DELETE FROM ' + table + ' WHERE user_id=$1', [user_id])
    await pool.end()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const origin = 'http://127.0.0.1:' + addr.port
  async function request(
    group: string,
    action: string,
    params: object,
    version?: string,
    status = 200,
    source = origin,
  ) {
    const response = await fetch(origin + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: source },
      body: JSON.stringify({ group, action, params, version }),
    })
    const out = (await response.json()) as any
    assert.equal(response.status, status, out.error)
    return out
  }
  await t.test('static assets, local origin and explicit operations', async () => {
    for (const url of ['/', '/app.js', '/ui.js', '/style.css', '/icon.svg', '/health']) {
      const response = await fetch(origin + url)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.match(response.headers.get('content-security-policy')!, /frame-ancestors 'none'/)
      assert.ok((await response.text()).length)
    }
    assert.equal((await fetch(origin + '/api')).status, 404)
    await request('user', 'list', {}, undefined, 403, 'https://example.org')
    for (const [group, action] of [
      ['transfer', 'export'],
      ['applications', 'record'],
      ['resume', 'refresh'],
      ['sql', 'query'],
    ])
      await request(group, action, {}, undefined, 400)
    await request(
      'rules',
      'sample_add',
      { ...u, title: 'File', purpose: 'chat', source: 'file', filename: 'file.txt' },
      undefined,
      400,
    )
  })
  const github_profile = 'https://github.com/example-person'
  await request('user', 'create', { ...u, data: { name: 'Алексей' } })
  await request('profile', 'create', { ...p, data: { name: 'IT', github_profiles: [github_profile] } })
  await request('resume', 'create', { ...r, data: { name: 'Инженер', text: 'Текст' } })
  await t.test('all three note scopes and linked skills survive unrelated edits', async () => {
    const note = { key: 'Практика', text: 'Обрабатывал документы', source: 'Личная заметка' }
    const user = await request('user', 'get', u)
    const initial = await request('profile', 'skill_list', p)
    const skill = { ...p, github_profile, skill: 'OCR', detail: 'Распознавал текст.', visibility: 'private' }
    await request('profile', 'skill_save', skill, initial.version)
    await request('profile', 'skill_save', { ...skill, detail: 'Устарело' }, initial.version, 409)
    await request('user', 'update', { ...u, data: { facts: [note] } }, user.version)
    const person = await request('user', 'get', u)
    assert.equal(person.value.data.github_skills, undefined)
    assert.equal((await run('profile', 'skill_list', p))[0].detail, skill.detail)
    for (const [group, params] of [
      ['profile', p],
      ['resume', r],
    ] as const) {
      const { version } = await request(group, 'get', params)
      await request(group, 'update', { ...params, data: { facts: [{ ...note, key: group }] } }, version)
    }
    const cli = JSON.parse(
      execFileSync('jobs', ['profile', 'context', '--user', user_id, '--profile', 'it', '--resume', 'cv'], {
        encoding: 'utf8',
      }),
    )
    assert.deepEqual(
      cli.profile.facts.map((f: { key: string }) => f.key),
      [note.key, 'profile', 'resume'],
    )
    assert.equal(cli.profile.skills[0].skill, 'OCR')
    assert.equal((await run('resume', 'get', r)).data.text, 'Текст')
  })
  await t.test('stale browser edits never replace newer agent notes or rules', async () => {
    const snapshot = await request('profile', 'get', p)
    await run('profile', 'update', { ...p, data: { conditions: 'Удалённо' } })
    await request('profile', 'update', { ...p, data: { facts: [] } }, snapshot.version, 409)
    const current = await request('profile', 'get', p)
    assert.equal(current.value.data.facts.length, 1)
    assert.equal(current.value.data.conditions, 'Удалённо')
    const { version } = await request('rules', 'list', p)
    await run('rules', 'update', { ...p, items: [{ text: 'Кратко' }] })
    await request('rules', 'update', { ...p, items: [] }, version, 409)
    assert.equal((await run('rules', 'list', p)).items.length, 1)
  })
})
