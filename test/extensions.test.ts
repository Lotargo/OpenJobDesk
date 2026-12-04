import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { run } from '../src/core.ts'
import { pool } from '../src/db.ts'

const u = 'ext_' + randomUUID(), v = 'ext_' + randomUUID()
const profile = { user_id: u, profile_id: 'search' }
const scope = { ...profile, resume_id: 'cv', platform: 'hh' }
const observed = { account: 'login', resume: 'visible' }
const file = u + '.json', filename = u + '.txt'
const rules = (action: string, params = {}) => run('rules', action, { user_id: u, ...params })
const app = (action: string, params = {}) => run('applications', action, { ...scope, ...params })
const data = (id: string) => ({
  external_id: id, title: 'Одинаковое название', url: 'https://hh.ru/vacancy/' + id, letter: 'Письмо ' + id,
})
const cli = (args: string[], env = {}) => JSON.parse(execFileSync('jobs', args,
  { encoding: 'utf8', env: { ...process.env, ...env } }))
function hook(client: string, user_id = u) {
  const out = cli(['hook', client], { JOBS_USER: user_id, JOBS_PROFILE: 'search', JOBS_RESUME: 'cv', JOBS_ACCOUNT: 'login' })
  return JSON.parse(client === 'agy' ? out.injectSteps[0].userMessage : out.hookSpecificOutput.additionalContext)
}
async function clear(user: string) {
  for (const table of ['applications', 'feeds', 'resumes', 'profiles', 'people'])
    await pool.query('DELETE FROM ' + table + ' WHERE user_id=$1', [user])
}
test('Writing and application goals on isolated PostgreSQL', async (t) => {
  assert.equal(process.env.JOBS_FIXTURES, '1')
  assert.equal(process.env.EXCHANGE, '/tmp')
  t.after(async () => {
    for (const user of [u, v]) await clear(user)
    for (const f of [file, filename, u + '.pdf']) await unlink('/tmp/' + f).catch(() => {})
    await pool.end()
  })
  for (const user_id of [u, v]) {
    await run('user', 'create', { user_id, data: { name: 'Автор' } })
    await run('profile', 'create', { ...profile, user_id, data: { name: 'Поиск' } })
    await run('platforms', 'update', { ...profile, user_id, platform: 'hh', account: 'login', enabled: true })
    await run('resume', 'create', { ...profile, user_id, resume_id: 'cv', data: { name: 'Резюме', site_id: 'visible' } })
  }
  const client = new Client({ name: 'extensions', version: '1' })
  await client.connect(new StdioClientTransport({ command: 'jobs', args: ['mcp'],
    env: { ...process.env } as Record<string, string>, stderr: 'pipe' }))
  t.after(() => client.close())
  const mcp = async (name: string, action: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: { action, ...args } })
    const value = JSON.parse((result.content as { text: string }[])[0].text)
    assert.ok(!result.isError, value.error)
    return value
  }
  const chat = 'Привет!\n\nДа, завтра удобно.  \n'
  const ownerRule = 'Без длинных тире.'
  const style = 'Краткие ответы. В письме сразу к делу. В резюме конкретные задачи.'
  let doc: string, sample: string
  await t.test('A15: verbatim TXT, attachment, authors, rules and references', async () => {
    const entry = await mcp('rules', 'sample_add', { user_id: u, title: 'Встреча', source: 'chat', purpose: 'chat', body: chat })
    sample = entry.sample_id
    assert.equal(entry.filename, 'Встреча.txt')
    assert.equal(entry.body, undefined)
    const saved = await rules('sample_get', { sample_id: sample, include_original: true })
    assert.equal(saved.body, chat)
    const excerpt = await rules('sample_get', { sample_id: sample, limit: 3, offset: 1, include_original: true })
    assert.equal(excerpt.body, chat.slice(1, 4))
    assert.equal(excerpt.original_base64, saved.original_base64)
    assert.equal(Buffer.from(saved.original_base64, 'base64').toString(), chat)
    const body = 'Авторский абзац.\n'
    await writeFile('/tmp/' + filename, body)
    doc = (await rules('sample_add', { filename, title: 'Опыт', source: 'file', purpose: 'resume' })).sample_id
    assert.equal((await rules('sample_get', { sample_id: doc })).body, body)
    assert.equal((await rules('sample_list', { limit: 1, offset: 1 }))[0].sample_id, sample)
    assert.equal((await rules('sample_list', { purpose: 'resume' }))[0].sample_id, doc)
    const binary = { filename: u + '.pdf', title: 'Вложение', source: 'file', purpose: 'cover_letter' }
    await writeFile('/tmp/' + binary.filename, Buffer.from('%PDF-1.4\n%fictional fixture'))
    await assert.rejects(rules('sample_add', binary), /AUTHOR_TEXT_REQUIRED/)
    await rules('sample_add', { ...binary, body: 'Мой фрагмент.' })
    await assert.rejects(rules('sample_add', { ...binary, filename: '../no.txt' }))
    await assert.rejects(rules('sample_add', { ...binary, body: '  ' }))
    await assert.rejects(rules('sample_get', { user_id: v, sample_id: sample }), /NOT_FOUND/)
    await assert.rejects(rules('style_update', { user_id: v, summary: style, sample_ids: [doc] }), /NOT_FOUND/)
    await rules('style_rule_add', { user_id: v, text: 'Другой автор' })
    await rules('sample_add', { user_id: v, source: 'chat', purpose: 'chat', title: 'Другой автор', body: 'Чужой текст' })
    const a = await rules('style_rule_add', { text: 'До изменения' })
    await rules('style_rule_update', { rule_id: a.rule_id, text: ownerRule })
    await assert.rejects(rules('style_rule_update', { user_id: v, rule_id: a.rule_id, active: false }), /NOT_FOUND/)
    const b = await rules('style_rule_add', { text: 'Отключено' })
    cli(['rules', 'style_rule_update', '--user', u, '--rule-id', b.rule_id, '--active', 'false'])
    await rules('style_update', { summary: 'Кратко', sample_ids: [sample] })
    cli(['rules', 'style_update', '--user', u, '--summary', style, '--sample-ids', JSON.stringify([sample, doc])])
    await rules('update', { profile_id: 'search', items: [{ text: 'Правило профиля' }] })
    const current = await mcp('rules', 'style_get', { user_id: u })
    assert.equal(current.rules[0].text, ownerRule)
    assert.equal(current.rules[1].active, false)
    assert.deepEqual(current.sample_ids, [sample, doc])
  })
  const github = 'https://github.com/example-developer'
  await t.test('GitHub sources are scoped, portable profile links, not repository URLs', async () => {
    const update = (github_profiles: string[]) =>
      run('profile', 'update', { ...profile, data: { github_profiles } })
    for (const urls of [
      [github + '/repo'], [github + '?token=example'], [github + '#fragment'],
      ['https://github.com.example.org/demo'], ['https://user@github.com/demo'],
      ['http://github.com/demo'], ['https://github.com/a--b'], [github, 'https://github.com/Example-Developer/'],
    ]) await assert.rejects(update(urls))
    const linked = await mcp('profile', 'update', { ...profile, data: { github_profiles: [github + '/'] } })
    assert.deepEqual(linked.data.github_profiles, [github])
    await update([])
    const cleared = await run('profile', 'context', profile)
    assert.equal(cleared.profile.github_profiles, undefined)
    assert.doesNotMatch(cleared.rules[0], /github_profiles/)
    await update([github])
    await run('profile', 'create', { user_id: u, profile_id: 'other', data: { name: 'Другой поиск' } })
    const other = await run('profile', 'context', { user_id: u, profile_id: 'other' })
    assert.equal(other.profile.github_profiles, undefined)
    assert.doesNotMatch(other.rules[0], /github_profiles/)
  })
  await t.test('Verified skills follow the person and linked source, with bounded hook and local lookup', async () => {
    const other = { user_id: u, profile_id: 'other' }
    const note = { github_profile: github, skill: 'LangGraph', detail: 'Настраивал ветвления графа.', visibility: 'private' }
    const save = (params = {}) => run('profile', 'skill_save', { ...profile, ...note, ...params })
    const link = (p: typeof profile, urls: string[]) =>
      run('profile', 'update', { ...p, data: { github_profiles: urls } })
    for (const detail of ['', 'a'.repeat(161), 'https://example.org/repo', 'x\ny', 'github.com/a/b'])
      await assert.rejects(save({ detail }))
    await assert.rejects(save({ account_id: 'other' }), /NOT_FOUND_IN_SCOPE/)
    await assert.rejects(save({ ...other }), /GITHUB_PROFILE_NOT_LINKED/)
    await assert.rejects(save({ github_profile: 'https://github.com/someone' }), /GITHUB_PROFILE_NOT_LINKED/)
    await assert.rejects(save({ visibility: 'unknown' }))
    assert.deepEqual(await mcp('profile', 'skill_save', { ...profile, ...note }), { saved: true, updated: false })
    await link(other, ['https://github.com/Example-Developer'])
    assert.deepEqual(await run('profile', 'skill_list', other), [note])
    assert.equal((await save({ ...other, skill: 'langgraph', detail: 'Уточнение' })).updated, true)
    assert.deepEqual(await mcp('profile', 'skill_list', { ...profile, skill: 'GRAPH' }),
      [{ ...note, github_profile: 'https://github.com/Example-Developer', skill: 'langgraph', detail: 'Уточнение' }])
    await link({ ...profile, user_id: v }, [github])
    assert.deepEqual(await run('profile', 'skill_list', { ...profile, user_id: v }), [])
    assert.equal(hook('agy', v).profile.skills, undefined)
    await link({ ...profile, user_id: v }, [])
    await link(other, ['https://github.com/other'])
    assert.equal((await run('profile', 'context', other)).profile.skills, undefined)
    await link(other, [])
    await save()
    await Promise.all(Array.from({ length: 18 }, (_, i) => save({ skill: 'Test' + i, detail: 'x'.repeat(160) })))
    const full = hook('agy').profile
    assert.equal(full.more_skills, true)
    assert.ok(JSON.stringify(full.skills).length <= 2400)
    assert.ok(!JSON.stringify(full.skills).includes('LangGraph'))
    assert.ok(full.skill_index.includes('LangGraph'))
    assert.ok(JSON.stringify(full.skill_index).length <= 1200)
    assert.equal((await run('profile', 'skill_list', profile)).length, 19)
    assert.deepEqual(cli(['profile', 'skill_list', '--user', u, '--profile', 'search', '--skill', 'langgraph']), [note])
    for (let i = 0; i < 18; i++) {
      const result = await run('profile', 'skill_remove', { ...profile, github_profile: github, skill: 'test' + i })
      assert.equal(result.removed, true)
    }
    await link(profile, [])
    assert.equal(hook('codex').profile.skills, undefined)
    await link(profile, [github])
    assert.deepEqual(hook('codex').profile.skills, [{ skill: note.skill, detail: note.detail }])
  })
  const before = hook('codex')
  await t.test('A16: large documents stay out of both hooks and users switch cleanly', async () => {
    assert.deepEqual(Object.keys(before).sort(), ['profile', 'rules'])
    assert.equal(before.profile.resume_site_id, 'visible')
    assert.deepEqual(before.profile.github_profiles, [github])
    assert.match(before.rules[0], /profile.skills.*skill_list.*github_profiles.*личный вклад.*skill_save.*смежный опыт.*закрытые проекты/)
    assert.equal(before.profile.more_skills, false)
    assert.match(before.rules[0], /встроенный браузер \(iab\)/)
    assert.match(before.rules[0], /непрочитанные чаты, приглашения и собеседования/)
    assert.match(before.rules[0], /ссылки на анкеты и интервью/)
    assert.match(before.rules[0], /не увеличивает счётчик/)
    assert.match(before.rules[0], /чата, сопроводительного и анкеты.*полное описание конкретной вакансии/)
    assert.match(before.rules[0], /обязательные и желательные требования.*техническим навыкам и работе с людьми/)
    assert.match(before.rules[0], /Требование не доказывает опыт/)
    assert.equal(before.profile.writing_style, style)
    assert.deepEqual(before.rules.slice(1), [ownerRule, 'Правило профиля'])
    await rules('sample_add', { title: 'Большой', source: 'chat', purpose: 'general', body: 'Х'.repeat(900000) })
    for (const name of ['codex', 'agy']) {
      assert.deepEqual(hook(name), before)
      const other = hook(name, v)
      assert.equal(other.profile.github_profiles, undefined)
      assert.doesNotMatch(other.rules[0], /github_profiles/)
      assert.equal(other.profile.writing_style, undefined)
      assert.deepEqual(other.rules.slice(1), ['Другой автор'])
    }
  })
  const goal = await mcp('applications', 'goal_create', { ...scope, target: 200 })
  const g = { goal_id: goal.goal_id }
  const prepare = (external_id: string) => app('prepare', { ...g, observed, external_id })
  const confirm = (entry: any) => app('record', { ...g, observed, confirmed: true,
    attempt_id: entry.attempt_id, data: data(entry.external_id) })
  const status = () => app('goal_status', g)
  const refresh = (items: any[]) => run('recommendations', 'refresh', { ...scope,
    packet: { before: observed, after: observed, mode: 'resume', complete: true, items, empty_confirmed: true } })
  await t.test('A17: reconciliation, rejection, replay and two clients at 199/200', async () => {
    await assert.rejects(app('goal_create', { target: 0 }))
    await assert.rejects(app('goal_status', { ...g, user_id: v }), /NOT_FOUND/)
    await assert.rejects(app('prepare', { ...g, external_id: '1', observed: { ...observed, resume: 'wrong' } }), /RESUME_NOT_VERIFIED/)
    await assert.rejects(app('record', { observed, confirmed: true, data: data('1') }), /GOAL_AND_ATTEMPT/)
    const failed = await prepare('0')
    await app('release', { ...g, attempt_id: failed.attempt_id, reason: 'rejected' })
    await assert.rejects(confirm(failed), /NOT_FOUND/)
    const pending = await prepare('1')
    assert.equal((await prepare('1')).allowed, false)
    assert.equal((await status()).available, 199)
    assert.equal((await status()).confirmed, 0)
    await assert.rejects(app('goal_close', g), /RECONCILE/)
    await assert.rejects(confirm({ ...pending, external_id: '2' }), /ATTEMPT_MISMATCH/)
    const [recovered] = await app('goal_pending', g)
    assert.equal(recovered.attempt_id, pending.attempt_id)
    const [first, repeat] = await Promise.all([confirm(recovered), confirm(recovered)])
    assert.deepEqual(first, repeat)
    await assert.rejects(confirm({ ...pending, external_id: '2' }), /ATTEMPT_MISMATCH/)
    for (let i = 2; i <= 199; i++) {
      await confirm(await prepare(String(i)))
      if (i === 100) {
        const half = await status()
        assert.deepEqual([half.confirmed, half.pending, half.available], [100, 0, 100])
      }
    }
    const last = await Promise.all([prepare('200'), prepare('201')])
    assert.equal(last.filter((x) => x.allowed).length, 1)
    assert.equal((await status()).pending, 1)
    const win = last.find((x) => x.allowed)
    const result = await confirm(win)
    assert.deepEqual(await confirm(win), result)
    assert.equal((await status()).state, 'completed')
    assert.equal((await app('list', { ...g, limit: 250 })).length, 200)
  })
  let second: string, third: string
  await t.test('A18: explicit single extension, stale approval, independent target and early close', async () => {
    const blocked = await prepare('202')
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.message, 'Следующий отклик 201 из 200. Требуется подтверждение пользователя')
    for (const approved of [undefined, false]) {
      await assert.rejects(app('goal_extend', { ...g, expected_limit: 200, approved }))
      assert.deepEqual(await prepare('202'), blocked)
    }
    const extended = await app('goal_extend', { ...g, expected_limit: 200, approved: true })
    assert.deepEqual([extended.target, extended.extra, extended.available], [200, 1, 1])
    await confirm(await prepare('202'))
    await assert.rejects(app('goal_extend', { ...g, expected_limit: 200, approved: true }), /GOAL_LIMIT_CHANGED/)
    assert.equal((await prepare('203')).allowed, false)
    const fresh = cli(['applications', 'goal_create', '--user', u, '--profile', 'search',
      '--resume', 'cv', '--platform', 'hh', '--target', '30'])
    second = fresh.goal_id
    assert.deepEqual([fresh.confirmed, fresh.available], [0, 30])
    const { letter, ...card } = data('300')
    await refresh([card])
    const attempt = await mcp('applications', 'prepare', { ...scope, goal_id: second, observed, external_id: '300' })
    await mcp('applications', 'record', { ...scope, goal_id: second, attempt_id: attempt.attempt_id,
      observed, confirmed: true, data: { ...card, letter } })
    const closed = await app('goal_close', { goal_id: second })
    assert.deepEqual([closed.state, closed.confirmed, closed.available], ['closed', 1, 0])
    assert.equal((await app('prepare', { goal_id: second, observed, external_id: '301' })).allowed, false)
    third = (await app('goal_create', { target: 2 })).goal_id
    await app('prepare', { goal_id: third, observed, external_id: '400' })
    await refresh([])
  })
  await t.test('A19: owner-only export, invalid total rollback, history, pending and hooks', async () => {
    await run('transfer', 'export', { user_id: u, file })
    const raw = await readFile('/tmp/' + file, 'utf8')
    assert.ok(!raw.includes(v) && !raw.includes('Другой автор') && !raw.includes('Чужой текст'))
    await clear(u)
    const invalid = JSON.parse(raw)
    invalid.applications.pop()
    invalid.application_goals.find((x: any) => x.goal_id === g.goal_id).target = 100
    await writeFile('/tmp/' + file, JSON.stringify(invalid))
    await assert.rejects(run('transfer', 'import', { file }), /INVALID_GOAL/)
    await writeFile('/tmp/' + file, raw)
    await run('transfer', 'import', { file })
    assert.equal((await status()).confirmed, 201)
    assert.equal((await app('goal_status', { goal_id: third })).pending, 1)
    const [pending] = await app('goal_pending', { goal_id: third })
    await app('release', { goal_id: third, attempt_id: pending.attempt_id, reason: 'verified_not_sent' })
    const all = await app('goal_list')
    assert.equal(all.length, 3)
    for (const item of all) {
      const rows = await app('list', { goal_id: item.goal_id, limit: 300 })
      assert.equal(item.confirmed, rows.length)
      if (item.goal_id === second) {
        const saved = await app('get', { id: rows[0].id })
        for (const [k, val] of Object.entries(data('300'))) assert.equal(saved[k], val)
        assert.ok(saved.sent_at && saved.resume_id === 'cv')
      }
    }
    assert.equal((await rules('sample_get', { sample_id: sample })).body, chat)
    const original = (await rules('sample_get', { sample_id: doc, include_original: true })).original_base64
    assert.equal(Buffer.from(original, 'base64').toString(), 'Авторский абзац.\n')
    assert.deepEqual(hook('codex'), before)
    assert.deepEqual(hook('agy'), before)
  })
})
