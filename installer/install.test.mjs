import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { pack, paths, read } from './package.mjs'
import { freePort } from './stack.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'openjobdesk test '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('no clients stops before Docker or an install directory', t => {
  const dir = temp(t)
  const env = { HOME: dir, USERPROFILE: dir, PATH: dir, SystemRoot: process.env.SystemRoot }
  const r = spawnSync(process.execPath, [join(root, 'installer/install.mjs')], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Codex CLI.*agy/)
  assert.equal(existsSync(join(dir, '.openjobdesk')), false)
})

test('both clients share an absolute Compose invocation and include both self-contained skills', t => {
  const dir = temp(t)
  const { app } = paths(dir)
  for (const item of ['AGENTS.md', 'BROWSER.md', 'PROMOTION.md', 'package.json', 'src/web/icon.svg',
    'browser', 'docs/cli.md', 'docs/guide.md', 'src/input.ts', 'installer/skills', '.agents/skills'])
    cpSync(join(root, item), join(app, item), { recursive: true })
  const codex = pack(dir, 'codex', 'docker', 'example')
  const agy = pack(dir, 'agy', 'docker', 'example')
  const config = read(join(codex, '.mcp.json'))
  assert.deepEqual(config, read(join(agy, 'mcp_config.json')))
  const args = config.mcpServers.openjobdesk.args
  assert.ok(args.includes(join(app, 'compose.yaml')))
  assert.ok(args.includes('example'))
  assert.deepEqual(args.slice(-5), ['exec', '-T', 'app', 'jobs', 'mcp'])
  for (const client of [codex, agy]) {
    const discovery = 'openjobdesk-discovery'
    for (const item of ['SKILL.md', 'references/sources.md']) {
      assert.equal(readFileSync(join(client, 'skills', discovery, item), 'utf8'),
        readFileSync(join(app, '.agents/skills', discovery, item), 'utf8'))
    }
    const skill = join(client, 'skills/openjobdesk')
    for (const item of ['SKILL.md', 'references/AGENTS.md', 'references/BROWSER.md', 'references/PROMOTION.md',
      'references/docs/guide.md', 'references/docs/cli.md', 'references/writing.md', 'references/resume-audit.md']) {
      const file = join(skill, item)
      for (const [, link] of readFileSync(file, 'utf8').matchAll(/\]\(([^)]+)\)/g)) {
        if (link.startsWith('#') || link.startsWith('https:')) continue
        assert.ok(existsSync(resolve(dirname(file), link.split('#')[0])), item + ' -> ' + link)
      }
    }
  }
})

test('startup is static even with a legacy profile and no Docker', t => {
  const dir = temp(t)
  for (const client of ['codex', 'agy']) {
    const run = value => spawnSync(process.execPath, [join(root, 'installer/session.mjs'), client], {
      cwd: dir, encoding: 'utf8', env: { PATH: dir, JOBS_USER: value, JOBS_PROFILE: value, JOBS_RESUME: value },
    })
    const r = run('private-identity')
    assert.equal(r.status, 0)
    assert.equal(r.stdout, run('another-person').stdout)
    const result = JSON.parse(r.stdout)
    const text = client === 'agy' ? result.injectSteps[0].userMessage : result.hookSpecificOutput.additionalContext
    assert.match(text, /profile current/)
    assert.doesNotMatch(text, /private-identity/)
  }
})

test('occupied, already owned and invalid ports', async t => {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const port = server.address().port
  assert.notEqual(await freePort(port), port)
  assert.equal(await freePort(port, port), port)
  assert.notEqual(await freePort(port, port, port), port)
  await assert.rejects(freePort(65536))
})
