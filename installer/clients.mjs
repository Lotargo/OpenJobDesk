import { accessSync, constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, statSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { market, plugin, read } from './package.mjs'

export function find(name) {
  const windows = process.platform === 'win32'
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  if (windows && name === 'agy') dirs.push(join(homedir(), 'AppData/Local/agy/bin'))
  if (windows && name === 'codex') dirs.push(join(homedir(), 'AppData/Roaming/npm'))
  for (const dir of dirs) {
    for (const ext of windows ? ['.exe', '.cmd', '.ps1'] : ['']) {
      const file = resolve(dir.replace(/^"|"$/g, ''), name + ext)
      try {
        accessSync(file, constants.X_OK)
        if (statSync(file).isFile()) return file
      } catch {}
    }
  }
}

export function invocation(file, args, env = {}) {
  // npm shims on Windows need a shell. Keep paths and arguments out of the script text.
  if (process.platform === 'win32' && /\.(cmd|ps1)$/i.test(file)) {
    env = { ...env, OJD_PROGRAM: file, OJD_ARGS: JSON.stringify(args) }
    file = 'powershell.exe'
    args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $a = @(ConvertFrom-Json $env:OJD_ARGS); & $env:OJD_PROGRAM @a; exit $LASTEXITCODE']
  }
  return { file, args, options: { cwd: homedir(), env: { ...process.env, ...env }, windowsHide: true } }
}

export function run(file, args, { env = {}, input, timeout = 45000, quiet = false, cwd = homedir() } = {}) {
  const cmd = invocation(file, args, env)
  const r = spawnSync(cmd.file, cmd.args, { ...cmd.options, cwd, input, timeout, encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024 })
  if (r.error || r.status !== 0) {
    if (quiet) return ''
    throw Error(r.error?.message ?? (r.stderr || r.stdout || file + ' exit ' + r.status).trim().slice(-1400))
  }
  return r.stdout.trim()
}

const id = plugin + '@' + market
export function clientState(client, file, locations) {
  const query = (...args) => JSON.parse(run(file, ['plugin', ...args, '--json']))
  if (client === 'agy') {
    const entry = (query('list') ?? []).find(item => item.name === plugin)
    if (!entry) return {}
    const config = join(entry.path, 'mcp_config.json')
    if (!existsSync(config) || !read(config).mcpServers?.openjobdesk?.args?.includes(locations.app))
      throw Error('В agy уже есть другой плагин openjobdesk. Установка остановлена.')
    return { installed: true, enabled: entry.enabled, version: entry.version, path: entry.path }
  }
  const mp = query('marketplace', 'list').marketplaces.find(item => item.name === market)
  if (!mp) return {}
  if (resolve(mp.root) !== resolve(locations.marketplace))
    throw Error('Этот каталог Codex уже зарегистрирован из другой папки. Установка остановлена.')
  const entry = query('list', '--marketplace', market).installed.find(item => item.pluginId === id)
  return { marketplace: true, installed: !!entry, enabled: entry?.enabled, version: entry?.version }
}

export function register(client, file, locations, state) {
  if (client === 'codex') {
    if (!state.marketplace) run(file, ['plugin', 'marketplace', 'add', locations.marketplace])
    run(file, ['plugin', 'add', id, '--json'])
  } else {
    try {
      run(file, ['plugin', 'install', locations.agy])
    } catch (error) {
      // Windows watchers may lock either directory during agy's replacement step.
      // Only handle that specific failure, after strict validation, in the default plugin directory.
      const target = join(homedir(), '.gemini', 'config', 'plugins', plugin)
      const message = error.message.replaceAll('/', '\\')
      const finalRename = message.includes('rename ') && message.includes(' ' + target + ':')
      const movePrevious = state.path === target && message.includes('rename ' + target + ' ') &&
        message.includes('moving the installed plugin ' + target + ' aside')
      if (process.platform !== 'win32' || !message.includes('failed to copy plugin') ||
          !(finalRename || movePrevious) ||
          (existsSync(target) && (state.path !== target || lstatSync(target).isSymbolicLink()))) throw error
      console.log('Windows заблокировала переименование папки agy. Копирую проверенный пакет в каталог плагинов.')
      if (!existsSync(target)) mkdirSync(target)
      for (const item of ['skills', 'icon.svg', 'mcp_config.json', 'hooks.json'])
        cpSync(join(locations.agy, item), join(target, item), { recursive: true })
      copyFileSync(join(locations.agy, 'plugin.json'), join(target, 'plugin.json'))
    }
  }
  const check = clientState(client, file, locations)
  if (!check.installed) throw Error(client + ' не подтвердил установку плагина')
  return check
}

export function remove(client, file, state) {
  if (client === 'codex') {
    if (state.installed) run(file, ['plugin', 'remove', id])
    if (state.marketplace) run(file, ['plugin', 'marketplace', 'remove', market])
  } else if (state.installed) run(file, ['plugin', 'uninstall', plugin])
}
