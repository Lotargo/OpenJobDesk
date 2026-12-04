import test from 'node:test'
import assert from 'node:assert/strict'
import { collect } from '../src/bridge.ts'
import { spawnSync } from 'node:child_process'
const before = { account: 'demo1', resume: 'cv1' }
function page(n: number, complete = false) {
  return {
    page: n,
    before,
    after: before,
    mode: 'resume',
    complete,
    items: [{ external_id: String(n), url: 'https://hh.ru/vacancy/' + n, title: 'Тест ' + n }],
  }
}
test('400 browser chunks return counts and only the last one completes', () => {
  for (let i = 1; i < 400; i++) {
    assert.deepEqual(collect('big', page(i), Infinity, 'hh'), { next: i + 1, count: i })
  }
  assert.equal(collect('big', page(400, true), Infinity, 'hh').packet?.items.length, 400)
})
test('wrong order, mixed identities and credential fields never become a complete feed', () => {
  collect('aborted', page(1), Infinity, 'hh')
  assert.throws(() => collect('aborted', page(3, true), Infinity, 'hh'), /UNEXPECTED_PAGE/)
  assert.throws(
    () => collect('aborted', { ...page(2, true), after: { account: 'other' } }, Infinity, 'hh'),
    /IDENTITY_CHANGED/,
  )
  assert.throws(() => collect('aborted', page(2, true), Infinity, 'hh'), /UNEXPECTED_PAGE/)
  assert.throws(() => collect('aborted', { ...page(1, true), cookie: 'fixture' }, Infinity, 'hh'))
  assert.throws(
    () =>
      collect(
        'aborted',
        { ...page(1, true), items: [{ ...page(1).items[0], description: 'пароль: fixture' }] },
        Infinity, 'hh',
      ),
    /PRIVATE_INPUT/,
  )
})
test('both hook formats expose no personal data without an active selection', () => {
  for (const name of ['codex', 'agy']) {
    const result = spawnSync('jobs', ['hook', name], {
      encoding: 'utf8',
      env: { ...process.env, JOBS_USER: '', JOBS_PROFILE: '' },
    })
    assert.equal(result.status, 0)
    const data = JSON.parse(result.stdout)
    const body =
      name === 'codex' ? data.hookSpecificOutput.additionalContext : data.injectSteps[0].userMessage
    assert.deepEqual(JSON.parse(body), { profile: null, rules: [] })
  }
})
