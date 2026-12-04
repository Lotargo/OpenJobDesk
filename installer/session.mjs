const hint = 'OpenJobDesk доступен для поиска работы. Только по поручению о поиске работы или резюме открой навык openjobdesk и вызови profile current. До этого не загружай личные данные.'
const client = process.argv[2]
if (client === 'codex') {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: hint } }))
} else if (client === 'agy') {
  console.log(JSON.stringify({ injectSteps: [{ userMessage: hint }] }))
} else process.exitCode = 1
