// Host-side port selection. Docker Desktop cannot see every listener on the Windows host.
import { createServer } from 'node:net'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const port = Number(process.argv[2] ?? process.env.JOBS_WEB_PORT ?? 17843)
if (!Number.isInteger(port) || port < 1 || port > 65535 || process.argv.length > 3) {
  console.error('Укажите порт от 1 до 65535. Пример: node web.mjs 18080')
  process.exit(2)
}
function compose(args, bind = 0, quiet = false) {
  const result = spawnSync('docker', ['compose', '--profile', 'web', ...args], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { ...process.env, JOBS_WEB_BIND: String(bind) },
    encoding: 'utf8',
    windowsHide: true,
    stdio: quiet ? 'pipe' : 'inherit',
  })
  if (result.error) throw result.error
  return result
}
function available(port) {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(() => resolve(true)))
  })
}
const running = compose(['ps', '--status', 'running', '--services'], 0, true)
if (running.status !== 0) {
  console.error(running.stderr)
  process.exit(1)
}
const services = running.stdout.trim().split(/\s+/)
const address = () => compose(['port', 'web', '8080'], 0, true).stdout.trim()
const ours = services.includes('web') && address() === '127.0.0.1:' + port
const preferred = ours || (await available(port))
const args = ['up', '-d', '--build', '--wait', '--wait-timeout', '120']
// Avoid recreating the CLI container with different browser/bridge settings.
if (services.includes('app') && services.includes('db')) args.push('--no-deps')
args.push('web')
if (!preferred) console.log('Порт ' + port + ' занят. Docker выберет свободный порт.')
let result = compose(args, preferred ? port : 0, true)
if (
  result.status &&
  preferred &&
  /port is already allocated|ports are not available|address already in use|failed to bind host port/i.test(
    result.stderr,
  )
) {
  console.log('Порт стал недоступен. Повторный запуск со свободным портом.')
  result = compose(args, 0, true)
}
if (result.status) {
  console.error(result.stderr || result.stdout)
  process.exit(1)
}
const host = address()
if (!/^127\.0\.0\.1:\d+$/.test(host)) throw Error('Проверьте адрес через docker compose port web 8080')
console.log('Личный кабинет  http://' + host + '/')
