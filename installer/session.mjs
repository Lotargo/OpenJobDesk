const hint = [
  'OpenJobDesk доступен для поиска работы.',
  'Для поиска вакансий в открытом интернете используй openjobdesk-discovery и его порядок чтения профиля.',
  'Для резюме, личных рекомендаций и откликов открой openjobdesk, прочти references/AGENTS.md и загрузи состояние из БД:',
  'profile current -> profile context -> profile skill_list -> rules list -> rules style_get (и applications goal_status при активной цели).',
  'Перед откликами проверь первичную подготовку пользователя по SKILL.md. Для поиска по открытым источникам при недоступном профиле используй условия из чата.',
  'Во всех текстах запрещены длинные тире, маркеры списка «•» и символы, которых нет на стандартной клавиатуре (например знаки валют вне клавиатуры - пиши руб., EUR).',
  'До запроса пользователя по поиску работы личные данные не загружай.'
].join(' ')
const client = process.argv[2]
if (client === 'codex') {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: hint } }))
} else if (client === 'agy') {
  console.log(JSON.stringify({ injectSteps: [{ userMessage: hint }] }))
} else process.exitCode = 1
