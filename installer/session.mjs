const hint = [
  'OpenJobDesk доступен для поиска работы.',
  'Только по поручению о поиске работы или резюме открой навык openjobdesk, прочти references/AGENTS.md и обязательно загрузи состояние из БД:',
  'profile current -> profile context -> profile skill_list -> rules list -> rules style_get (и applications goal_status при активной цели).',
  'Если пользователь не настроен или в БД нет отметки onboarding_completed, сначала проведи одноразовый этап первичной подготовки из SKILL.md.',
  'Во всех текстах запрещены длинные тире, маркеры списка «•» и символы, которых нет на стандартной клавиатуре (например знаки валют вне клавиатуры - пиши руб., EUR).',
  'До запроса пользователя по поиску работы личные данные не загружай.'
].join(' ')
const client = process.argv[2]
if (client === 'codex') {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: hint } }))
} else if (client === 'agy') {
  console.log(JSON.stringify({ injectSteps: [{ userMessage: hint }] }))
} else process.exitCode = 1
