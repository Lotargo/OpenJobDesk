import { createServer } from 'node:net'
import { basename, resolve } from 'node:path'
import { run } from './clients.mjs'
import { compose, toolNames } from './package.mjs'

export function chooseProject(docker, source) {
  const entries = JSON.parse(run(docker, ['compose', 'ls', '--all', '--format', 'json']))
  const fromHere = entries.filter(item => {
    const files = item.ConfigFiles.split(',').map(f => resolve(f))
    return files.includes(resolve(source, 'compose.yaml')) &&
      files.every(f => ['compose.yaml', 'compose.browser.yaml', 'restart.yaml'].includes(basename(f)))
  })
  if (fromHere.length === 1) return fromHere[0].Name
  const volumes = run(docker, ['volume', 'ls', '--format', '{{.Name}}']).split(/\r?\n/)
  const known = ['openjobdesk', 'job-search-local'].filter(name => volumes.includes(name + '_data'))
  if (fromHere.length > 1 || known.length > 1)
    throw Error('Найдено несколько баз. Запустите установку из папки нужного работающего проекта.')
  return known[0] ?? 'openjobdesk'
}

export async function freePort(wanted, used, avoid = 0) {
  const port = Number(wanted)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Некорректный порт ' + wanted)
  if (port && port === used && port !== avoid) return port
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', error => {
      if (port && ['EADDRINUSE', 'EACCES'].includes(error.code)) resolve(freePort(0, null, avoid))
      else reject(error)
    })
    server.listen(port === avoid ? 0 : port, '127.0.0.1', () => {
      const chosen = server.address().port
      server.close(() => resolve(chosen === avoid ? freePort(0, null, avoid) : chosen))
    })
  })
}

export function stack(docker, app, project) {
  const prefix = compose(app, project)
  const call = (args, opts) => run(docker, [...prefix, ...args], { cwd: app, ...opts })
  function inspect() {
    const lines = call(['ps', '--format', 'json']).trim()
    const rows = lines.startsWith('[') ? JSON.parse(lines) : lines.split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s))
    const service = name => rows.find(row => row.Service === name)
    const port = name => service(name)?.Publishers?.find(p => p.URL === '127.0.0.1')?.PublishedPort
    return { healthy: ['db', 'app', 'web'].every(name => service(name)?.Health === 'healthy'),
      web: port('web'), bridge: port('app') }
  }
  async function up(saved, exchange) {
    const existing = inspect()
    const bridge = await freePort(process.env.JOBS_PORT ?? existing.bridge ?? saved.bridge ?? 17842, existing.bridge)
    const web = await freePort(process.env.JOBS_WEB_PORT ?? process.env.JOBS_WEB_BIND ?? existing.web ?? saved.web ?? 17843,
      existing.web, bridge)
    const env = { JOBS_EXCHANGE: exchange, JOBS_PORT: String(bridge), JOBS_WEB_BIND: String(web) }
    console.log('Запускаю Docker Compose и проверяю готовность сервисов...')
    try {
      call(['up', '-d', '--build', '--wait', '--wait-timeout', '120'], { env, timeout: 900000 })
    } catch (error) {
      if (!/port is already allocated|address already in use|ports are not available/i.test(error.message)) throw error
      env.JOBS_PORT = String(await freePort(0))
      env.JOBS_WEB_BIND = '0'
      call(['up', '-d', '--wait', '--wait-timeout', '120'], { env, timeout: 180000 })
    }
    const status = inspect()
    if (!status.healthy || !status.bridge || !status.web) throw Error('Не удалось проверить сервисы и локальные порты')
    return status
  }
  return { inspect, up, down: () => call(['down'], { timeout: 120000 }) }
}

export function checkMcp(config) {
  const { command, args } = config.mcpServers.openjobdesk
  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'openjobdesk-installer', version: '1' } } },
    { method: 'notifications/initialized' }, { id: 2, method: 'tools/list', params: {} },
  ]
  const input = messages.map(msg => JSON.stringify({ jsonrpc: '2.0', ...msg })).join('\n') + '\n'
  const output = run(command, args, { input, timeout: 20000 })
  const tools = output.split(/\r?\n/).map(s => JSON.parse(s)).find(m => m.id === 2)?.result?.tools
  if (tools?.length !== toolNames.length || !toolNames.every(name => tools.some(t => t.name === name)) ||
      !tools.find(t => t.name === 'profile')?.inputSchema.properties.action.enum.includes('current'))
    throw Error('Проверка MCP не пройдена. Проверьте версию сервиса.')
  return tools.length
}
