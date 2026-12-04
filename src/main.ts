import { run } from './core.ts'
import { errorCode, init, pool, Problem } from './db.ts'
import { empty } from './entities.ts'
import { actions, type Group } from './input.ts'
import { bridge } from './bridge.ts'

const print = (v: unknown) => console.log(JSON.stringify(v))
async function stdin() {
  const chunks: Buffer[] = []
  for await (const part of process.stdin) chunks.push(part)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function args(tokens: string[]) {
  const data: Record<string, unknown> = {}
  for (let i = 0; i < tokens.length; i++) {
    const flag = tokens[i]
    if (!/^--[a-z][\w-]*$/.test(flag)) throw new Problem('INVALID_OPTION')
    const option = flag.slice(2).replaceAll('-', '_')
    const key = ['user', 'profile', 'resume'].includes(option) ? option + '_id' : option
    const value = tokens[i + 1]
    if (key === 'stdin') {
      if (tokens.length !== 1) throw new Problem('STDIN_MUST_BE_ONLY_OPTION')
      return await stdin()
    }
    if (!value || value.startsWith('--')) {
      data[key] = true
      continue
    }
    i++
    if (['data', 'items', 'packet', 'observed', 'sample_ids'].includes(key)) data[key] = JSON.parse(value)
    else if (['offset', 'limit', 'interval_minutes', 'target', 'expected_limit'].includes(key)) data[key] = Number(value)
    else if (['enabled', 'confirmed', 'approved', 'active', 'include_original', 'all', 'titles_only', 'include_description', 'whole_words'].includes(key))
      data[key] = JSON.parse(value)
    else data[key] = value
  }
  return data
}
const [command, action, ...tokens] = process.argv.slice(2)
async function main() {
  if (command === 'web') {
    const { web } = await import('./web.ts')
    web().listen(8080, '0.0.0.0')
    return
  }
  if (command === 'serve') {
    await init()
    if (process.env.JOBS_PORT) bridge()
    process.on('SIGTERM', () => process.exit(0))
    setInterval(() => {}, 2 ** 30)
    return
  }
  if (command === 'health') {
    await pool.query('SELECT 1 FROM people LIMIT 0')
    await pool.end()
    return
  }
  if (command === 'mcp') {
    const { mcp } = await import('./mcp.ts')
    await mcp()
    return
  }
  try {
    if (!command || command === '--help') {
      print(Object.fromEntries(Object.entries(actions).map(([name, group]) => [name, Object.keys(group)])))
      return
    }
    if (command === 'hook') {
      const { JOBS_USER: user_id, JOBS_PROFILE: profile_id, JOBS_RESUME: resume_id, JOBS_ACCOUNT } = process.env
      const context =
        user_id && profile_id
          ? await run('profile', 'context', {
              user_id,
              profile_id,
              account_id: JOBS_ACCOUNT || undefined,
              resume_id: resume_id || undefined,
            }).catch(() => ({ profile: null, rules: ['Локальная база недоступна. Профиль не загружен.'] }))
          : empty
      const body = JSON.stringify(context)
      print(
        action === 'agy'
          ? { injectSteps: [{ userMessage: body }] }
          : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: body } },
      )
      return
    }
    print(await run(command as Group, action, await args(tokens)))
  } finally {
    await pool.end()
  }
}
main().catch((e) => {
  console.error(JSON.stringify({ error: errorCode(e) }))
  process.exitCode = 1
})
