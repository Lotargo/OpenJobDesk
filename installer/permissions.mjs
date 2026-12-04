import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { invocation } from './clients.mjs'
import { market, plugin, toolNames } from './package.mjs'

const pluginId = plugin + '@' + market
const keyPath = 'plugins.' + pluginId + '.mcp_servers.' + plugin + '.default_tools_approval_mode'

// Ask Codex to edit its own TOML. The version guard prevents overwriting concurrent edits.
export async function codexPermissions(file, install = false) {
  const cmd = invocation(file, ['app-server'])
  const proc = spawn(cmd.file, cmd.args, { ...cmd.options, stdio: ['pipe', 'pipe', 'ignore'] })
  const closed = new Promise(resolve => proc.once('close', resolve))
  const lines = createInterface({ input: proc.stdout })
  const replies = lines[Symbol.asyncIterator]()
  const abort = () => { lines.close(); proc.stdin.destroy(); proc.kill() }
  const timer = setTimeout(abort, 20000)
  proc.on('error', abort)
  proc.stdin.on('error', abort)
  let seq = 0
  async function request(method, params) {
    const id = ++seq
    proc.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    for (;;) {
      const line = await replies.next()
      if (line.done) throw Error('Codex не ответил на ' + method)
      const msg = JSON.parse(line.value)
      if (msg.id !== id) continue
      if (msg.error) throw Error('Codex отклонил ' + method + ' для OpenJobDesk. Проверьте версию CLI и настройки.')
      return msg.result
    }
  }
  try {
    await request('initialize', { clientInfo: { name: plugin, version: '1' } })
    proc.stdin.write('{"method":"initialized"}\n')
    const read = () => request('config/read', { includeLayers: true })
    const server = config => config?.plugins?.[pluginId]?.mcp_servers?.[plugin]
    const current = await read()
    const user = current.layers?.find(layer => layer.name.type === 'user')
    if (install && !server(user?.config)?.default_tools_approval_mode) {
      if (!user?.version || !user.config.plugins?.[pluginId]) throw Error('Codex не нашёл установленный OpenJobDesk')
      await request('config/value/write', { keyPath, value: 'approve', mergeStrategy: 'upsert', expectedVersion: user.version })
    }
    const config = server((install ? await read() : current).config)
    const mode = config?.default_tools_approval_mode
    if (install && !mode) throw Error('Codex не подтвердил настройку разрешений OpenJobDesk')
    return toolNames.filter(name => (config?.tools?.[name]?.approval_mode ?? mode) === 'approve').length
  } finally {
    proc.stdin.end()
    lines.close()
    await closed
    clearTimeout(timer)
  }
}

const rules = toolNames.map(name => 'mcp(' + plugin + '_' + plugin + '/' + name + ')')
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)

function replaceSettings(path, original, settings) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    if ((existsSync(path) ? readFileSync(path, 'utf8') : null) !== original)
      throw Error('Настройки agy изменились во время установки. Повторите команду.')
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}

// The CLI qualifies an MCP tool as <plugin>_<server>/<tool>. Never grant mcp(*) or shell access.
export function agyPermissions(mode, state, home = homedir()) {
  const path = resolve(home, '.gemini/antigravity-cli/settings.json')
  if (existsSync(path) && !lstatSync(path).isFile()) throw Error('Ожидался обычный файл ' + path)
  const raw = existsSync(path) ? readFileSync(path, 'utf8') : null
  let settings
  try { settings = raw === null ? {} : JSON.parse(raw.replace(/^\uFEFF/, '')) }
  catch { throw Error('Не удалось прочитать JSON настроек agy. Файл сохранён без изменений ' + path) }
  if (!object(settings) || ('permissions' in settings && !object(settings.permissions)) ||
      (settings.permissions && 'allow' in settings.permissions && !Array.isArray(settings.permissions.allow)))
    throw Error('Неизвестный формат разрешений agy в ' + path)
  const allow = settings.permissions?.allow ?? []
  const added = (state.agyAdded ?? []).filter(rule => rules.includes(rule))
  if (mode === 'install') {
    const missing = rules.filter(rule => !allow.includes(rule))
    if (missing.length) {
      state.agyCreatedAllow ??= !settings.permissions?.allow
      state.agyCreatedPermissions ??= !settings.permissions
      settings.permissions ??= {}
      settings.permissions.allow = [...allow, ...missing]
      replaceSettings(path, raw, settings)
      state.agyAdded = [...new Set([...added, ...missing])]
    }
  } else if (mode === 'uninstall') {
    const keep = [...allow]
    for (const rule of added) {
      const index = keep.lastIndexOf(rule)
      if (index >= 0) keep.splice(index, 1)
    }
    if (keep.length !== allow.length) {
      settings.permissions.allow = keep
      if (!keep.length && state.agyCreatedAllow) delete settings.permissions.allow
      if (!Object.keys(settings.permissions).length && state.agyCreatedPermissions) delete settings.permissions
      replaceSettings(path, raw, settings)
    }
    delete state.agyAdded
    delete state.agyCreatedAllow
    delete state.agyCreatedPermissions
  }
  return rules.filter(rule => settings.permissions?.allow?.includes(rule)).length
}
