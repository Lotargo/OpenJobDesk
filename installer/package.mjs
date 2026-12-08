import { mkdirSync, readFileSync, writeFileSync, copyFileSync, cpSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const market = 'openjobdesk-local'
export const plugin = 'openjobdesk'
export const toolNames = ['user', 'profile', 'resume', 'rules', 'keywords', 'platforms', 'recommendations',
  'applications', 'promotion', 'transfer']
export const read = file => JSON.parse(readFileSync(file, 'utf8'))
export function write(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n')
}
export function paths(home) {
  const app = join(home, 'app')
  const marketplace = join(home, 'codex')
  return { app, marketplace, codex: join(marketplace, 'plugins', plugin), agy: join(home, 'agy', plugin) }
}
export const compose = (app, project) => ['compose', '--project-directory', app, '--env-file', join(app, 'installer/compose.env'),
  '-p', project, '-f', join(app, 'compose.yaml'),
  '-f', join(app, 'compose.browser.yaml'), '-f', join(app, 'installer', 'restart.yaml'), '--profile', 'web']

function quote(path) {
  if (process.platform === 'win32') {
    if (/["%`$\r\n]/.test(path)) throw Error('Для установки нужен путь без кавычек, %, $, обратной кавычки и переносов строки')
    return '"' + path + '"'
  }
  return "'" + path.replaceAll("'", "'\\''") + "'"
}

export function pack(home, client, docker, project) {
  const locations = paths(home)
  const { app, marketplace } = locations
  const root = locations[client]
  const skill = join(root, 'skills', plugin)
  const version = read(join(app, 'package.json')).version
  const description = 'Поиск работы, резюме, рекомендации и журнал откликов в локальной базе.'
  const manifest = { name: plugin, version, description }
  const mcpServers = { openjobdesk: { command: docker, args: [...compose(app, project), 'exec', '-T', 'app', 'jobs', 'mcp'] } }
  const command = [process.platform === 'win32' ? 'node' : quote(process.execPath), quote(join(app, 'installer', 'session.mjs')), client].join(' ')
  const action = { type: 'command', command, timeout: 5 }
  if (client === 'codex') {
    write(join(marketplace, '.agents/plugins/marketplace.json'), {
      name: market, interface: { displayName: 'OpenJobDesk' },
      plugins: [{ name: plugin, source: { source: 'local', path: './plugins/' + plugin },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }],
    })
    write(join(root, '.codex-plugin/plugin.json'), { ...manifest, skills: './skills/', mcpServers: './.mcp.json',
      hooks: './hooks/hooks.json', interface: { displayName: 'OpenJobDesk', shortDescription: description } })
    write(join(root, '.mcp.json'), { mcpServers })
    write(join(root, 'hooks/hooks.json'), { hooks: { SessionStart: [
      { matcher: 'startup|resume|compact', hooks: [action] },
    ] } })
  } else {
    write(join(root, 'plugin.json'), { ...manifest, displayName: 'OpenJobDesk', logo: 'icon.svg' })
    copyFileSync(join(app, 'src/web/icon.svg'), join(root, 'icon.svg'))
    write(join(root, 'mcp_config.json'), { mcpServers })
    write(join(root, 'hooks.json'), { openjobdesk: { enabled: true, SessionStart: [action] } })
  }
  mkdirSync(skill, { recursive: true })
  copyFileSync(join(app, 'installer/skills/openjobdesk/SKILL.md'), join(skill, 'SKILL.md'))
  cpSync(join(app, '.agents/skills/openjobdesk-discovery'), join(root, 'skills/openjobdesk-discovery'), { recursive: true })
  const writing = '.agents/skills/write-like-me/SKILL.md'
  const resumeAudit = '.agents/skills/resume-audit/SKILL.md'
  for (const file of ['AGENTS.md', 'BROWSER.md', 'PROMOTION.md', 'docs/cli.md', 'docs/guide.md', 'src/input.ts', writing, resumeAudit,
    'browser/recommendations.mjs', 'browser/trudvsem.mjs', 'browser/promote.mjs']) {
    const contents = readFileSync(join(app, file), 'utf8').replaceAll(writing, 'writing.md')
      .replaceAll(resumeAudit, 'resume-audit.md')
      .replaceAll('../../../BROWSER.md', 'BROWSER.md')
      .replace(/\[([^\]]+)\]\(\.\.\/README\.md[^)]*\)/g, '$1 (README.md в папке установки)')
    const target = file === writing ? 'writing.md' : file === resumeAudit ? 'resume-audit.md' : file
    write(join(skill, 'references', target), contents)
  }
  return root
}
