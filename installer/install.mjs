import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientState, find, register, remove, run } from './clients.mjs'
import { pack, paths, read, toolNames, write } from './package.mjs'
import { agyPermissions, codexPermissions } from './permissions.mjs'
import { checkMcp, chooseProject, stack } from './stack.mjs'

const source = dirname(dirname(fileURLToPath(import.meta.url)))
const home = join(homedir(), '.openjobdesk')
const locations = paths(home)
const { app } = locations
const exchange = join(home, 'exchange')
const stateFile = join(home, 'installation.json')
const clients = { codex: 'Codex', agy: 'Antigravity (agy)' }

function managed(name) {
  const dir = resolve(home, name)
  if (dirname(dir) !== home || !['app', 'staging', 'previous', 'codex', 'agy'].includes(name) ||
      (existsSync(dir) && lstatSync(dir).isSymbolicLink())) throw Error('Недопустимый путь ' + dir)
  return dir
}

function copyApp() {
  if (source === app) return
  const staging = managed('staging')
  const previous = managed('previous')
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging)
  const files = ['install.sh', 'install.ps1', 'installer', 'Dockerfile', '.dockerignore', 'package.json',
    'package-lock.json', 'tsconfig.json', 'compose.yaml', 'compose.browser.yaml', 'src', 'test',
    'web.mjs', 'AGENTS.md', 'BROWSER.md', 'PROMOTION.md', 'README.md', 'LICENSE', 'docs/cli.md', 'docs/guide.md',
    'docs/assets', '.agents/skills/write-like-me/SKILL.md', '.agents/skills/resume-audit/SKILL.md', 'browser/recommendations.mjs',
    '.agents/skills/openjobdesk-discovery', 'browser/promote.mjs', 'browser/trudvsem.mjs']
  for (const item of files) {
    cpSync(join(source, item), join(staging, item), { recursive: true, filter(file) {
      const stat = lstatSync(file)
      return !stat.isSymbolicLink() && !basename(file).startsWith('.env') &&
        (stat.isDirectory() || !file.endsWith('.test.mjs'))
    } })
  }
  rmSync(previous, { recursive: true, force: true })
  if (existsSync(managed('app'))) renameSync(app, previous)
  try { renameSync(staging, app) }
  catch (error) {
    if (existsSync(previous)) renameSync(previous, app)
    throw error
  }
}

function describe(state) {
  if (!state.installed) return 'плагин не установлен'
  return 'плагин ' + state.version + (state.enabled ? ' включён' : ' отключён')
}
async function permissions(name, state, mode) {
  const count = name === 'codex' ? await codexPermissions(find(name), mode === 'install') : agyPermissions(mode, state)
  console.log(clients[name] + ', разрешения OpenJobDesk без подтверждения ' + count + '/' + toolNames.length)
  if (count < toolNames.length) console.warn('Проверьте индивидуальные настройки инструментов OpenJobDesk.')
}
function report(status) {
  console.log('Docker Compose ' + (status.healthy ? 'готов' : 'не готов'))
  if (status.web) console.log('Кабинет http://127.0.0.1:' + status.web)
  if (status.bridge) console.log('Локальный импорт, порт ' + status.bridge)
}
async function main() {
  const mode = (process.argv[2] ?? 'install').toLowerCase().replace(/^--?/, '')
  if (process.argv.length > 3 || !['install', 'update', 'status', 'uninstall', 'help'].includes(mode))
    throw Error('Используйте install, update, status или uninstall')
  if (mode === 'help') return console.log('Windows .\\install.ps1 [-Update|-Status|-Uninstall]\nLinux/macOS ./install.sh [--update|--status|--uninstall]')
  const found = Object.keys(clients).filter(name => {
    if (find(name)) return true
    console.log(clients[name] + ' не найден, пропускаю')
    return false
  })
  const installing = mode === 'install' || mode === 'update'
  if (!found.length && installing) throw Error('Сначала установите Codex CLI или Antigravity CLI (agy) и добавьте его в PATH.')
  if (Number(process.versions.node.split('.')[0]) < 20) throw Error('Требуется Node.js 20+')
  if (existsSync(home) && lstatSync(home).isSymbolicLink()) throw Error('Каталог установки не должен быть ссылкой')
  const saved = existsSync(stateFile) ? read(stateFile) : null
  if (saved && (saved.owner !== 'openjobdesk' || !/^[a-z0-9][a-z0-9_-]*$/.test(saved.project)))
    throw Error('Неизвестный формат installation.json')
  if (!saved && !installing) return console.log('OpenJobDesk ещё не установлен')
  if (!saved && existsSync(home) && readdirSync(home).length) throw Error('Папка занята ' + home)
  for (const name of ['app', 'staging', 'previous', 'codex', 'agy']) managed(name)
  const states = {}
  for (const name of found) {
    states[name] = clientState(name, find(name), locations)
    console.log(clients[name] + ' найден, ' + describe(states[name]))
  }
  const docker = find('docker')
  if (!docker) throw Error('Установите Docker с Compose v2')
  run(docker, ['compose', 'version'])
  run(docker, ['info', '--format', '{{.ServerVersion}}'])
  const project = saved?.project ?? chooseProject(docker, source)
  const runtime = stack(docker, app, project)
  const state = saved ?? { owner: 'openjobdesk', project, clients: [] }
  const save = () => {
    write(stateFile + '.tmp', state)
    renameSync(stateFile + '.tmp', stateFile)
  }
  if (mode === 'status') {
    if (state.removed || !existsSync(app)) return console.log('OpenJobDesk удалён. База и файлы обмена сохранены.')
    for (const name of found) if (states[name].installed) await permissions(name, state, 'status')
    const status = runtime.inspect()
    report(status)
    if (!status.healthy) process.exitCode = 1
    else {
      const name = found.find(c => states[c].installed)
      if (name) console.log('MCP, групп инструментов ' + checkMcp(read(join(locations[name], name === 'agy' ? 'mcp_config.json' : '.mcp.json'))))
    }
    return
  }
  if (mode === 'uninstall') {
    const missing = state.clients.filter(name => !found.includes(name))
    if (missing.length) throw Error('Для удаления плагина верните в PATH ' + missing.join(', '))
    // Codex removes its scoped settings with the plugin. agy keeps its global allow list.
    if (state.agyAdded?.length) {
      agyPermissions('uninstall', state)
      save()
    }
    for (const name of found) remove(name, find(name), states[name])
    if (!state.removed && existsSync(app)) runtime.down()
    state.clients = []
    state.removed = true
    save()
    for (const name of ['codex', 'agy', 'previous', 'staging', 'app'])
      rmSync(managed(name), { recursive: true, force: true })
    return console.log('OpenJobDesk удалён. База ' + project + '_data и файлы обмена сохранены.')
  }

  if (found.includes('agy')) agyPermissions('status', state)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(exchange, { recursive: true })
  save()
  copyApp()
  for (const name of found) {
    pack(home, name, docker, project)
    if (name === 'agy') run(find(name), ['plugin', 'validate', locations.agy, '--strict', '--json'])
  }
  const status = await runtime.up(state, exchange)
  Object.assign(state, { web: status.web, bridge: status.bridge, removed: false })
  save()
  report(status)
  const config = join(locations[found[0]], found[0] === 'agy' ? 'mcp_config.json' : '.mcp.json')
  console.log('MCP, групп инструментов ' + checkMcp(read(config)))
  for (const name of found) {
    const result = register(name, find(name), locations, states[name])
    if (!state.clients.includes(name)) state.clients.push(name)
    save()
    console.log(clients[name] + ', ' + describe(result))
    await permissions(name, state, 'install')
    save()
  }
  rmSync(managed('previous'), { recursive: true, force: true })
  console.log('Откройте новый чат. Если клиент запрашивает доверие к хуку, проверьте его команду.')
  console.log('Инструкция ' + join(app, 'README.md'))
}

main().catch(error => {
  console.error('OpenJobDesk. ' + error.message)
  process.exitCode = 1
})
