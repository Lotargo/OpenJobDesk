import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { find } from './clients.mjs'
import { read, toolNames, write } from './package.mjs'
import { agyPermissions, codexPermissions } from './permissions.mjs'

function workspace(t) {
  const home = mkdtempSync(join(tmpdir(), 'openjobdesk permissions '))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }))
  return { home, path: join(home, '.gemini/antigravity-cli/settings.json') }
}

test('agy grants only the ten plugin tools and removes only its own rules', t => {
  const { home, path } = workspace(t)
  const state = {}
  const original = { model: 'demo', permissions: {
    allow: ['mcp(other/user)', 'mcp(openjobdesk_openjobdesk/profile)'],
    ask: ['command(git *)'], deny: ['mcp(other/delete)'],
  } }
  write(path, original)
  assert.equal(agyPermissions('status', state, home), 1)
  assert.equal(agyPermissions('install', state, home), 10)
  assert.equal(state.agyAdded.length, 9)
  const once = readFileSync(path, 'utf8')
  const restored = JSON.parse(JSON.stringify(state))
  assert.equal(agyPermissions('install', restored, home), 10)
  assert.equal(readFileSync(path, 'utf8'), once)
  const edited = read(path)
  assert.deepEqual(edited.permissions.allow, [...original.permissions.allow,
    ...toolNames.filter(n => n !== 'profile').map(n => 'mcp(openjobdesk_openjobdesk/' + n + ')')])
  edited.permissions.allow.push('mcp(other/new)')
  write(path, edited)
  assert.equal(agyPermissions('uninstall', restored, home), 1)
  original.permissions.allow.push('mcp(other/new)')
  assert.deepEqual(read(path), original)
  assert.deepEqual(restored, {})
})

test('agy status does not create settings and uninstall preserves later changes', t => {
  const { home, path } = workspace(t)
  const state = {}
  assert.equal(agyPermissions('status', state, home), 0)
  assert.equal(existsSync(path), false)
  agyPermissions('install', state, home)
  const settings = read(path)
  settings.permissions.deny = ['command(*)']
  write(path, settings)
  agyPermissions('uninstall', state, home)
  assert.deepEqual(read(path), { permissions: { deny: ['command(*)'] } })
  write(path, { model: 'demo' })
  agyPermissions('install', state, home)
  agyPermissions('uninstall', state, home)
  assert.deepEqual(read(path), { model: 'demo' })
})

test('agy refuses invalid settings without replacing them', t => {
  const { home, path } = workspace(t)
  for (const invalid of ['{', 'null', '[]', '{"permissions":false}', '{"permissions":{"allow":"all"}}']) {
    write(path, invalid)
    assert.throws(() => agyPermissions('install', {}, home), /agy/)
    assert.equal(readFileSync(path, 'utf8'), invalid)
  }
})

const codex = find('codex')
test('Codex native config writes are scoped, idempotent and preserve manual overrides', { skip: !codex }, async t => {
  const { home } = workspace(t)
  const original = process.env.CODEX_HOME
  process.env.CODEX_HOME = home
  t.after(() => {
    if (original === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = original
  })
  const path = join(home, 'config.toml')
  const header = '[plugins."openjobdesk@openjobdesk-local"'
  const before = '[plugins."other@local"]\nenabled = false\n\n' + header + ']\nenabled = true\n'
  writeFileSync(path, before)
  assert.equal(await codexPermissions(codex), 0)
  assert.equal(readFileSync(path, 'utf8'), before)
  assert.equal(await codexPermissions(codex, true), 10)
  const once = readFileSync(path, 'utf8')
  assert.ok(once.includes('[plugins."other@local"]\nenabled = false'))
  assert.ok(once.includes(header + '.mcp_servers.openjobdesk]'))
  assert.equal(await codexPermissions(codex, true), 10)
  assert.equal(readFileSync(path, 'utf8'), once)
  const custom = once + '\n' + header + '.mcp_servers.openjobdesk.tools.transfer]\napproval_mode = "prompt"\n'
  writeFileSync(path, custom)
  assert.equal(await codexPermissions(codex, true), 9)
  assert.equal(readFileSync(path, 'utf8'), custom)
})
