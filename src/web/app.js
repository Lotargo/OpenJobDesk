import {
  h,
  box,
  icon,
  btn,
  tool,
  field,
  check,
  link,
  note,
  title,
  row,
  lines,
  date,
  call,
  toast,
  dialog,
} from './ui.js'

const topBar = document.querySelector('#top'),
  side = document.querySelector('#side'),
  main = document.querySelector('main')
const pages = [
  ['home', 'user', 'Обо мне'],
  ['skills', 'skill', 'Навыки'],
  ['resume', 'doc', 'Резюме'],
  ['style', 'feather', 'Стиль письма'],
  ['vacancies', 'bag', 'Вакансии'],
  ['history', 'send', 'Отклики'],
  ['words', 'tag', 'Ключевые слова'],
  ['rules', 'agent', 'Правила агента'],
  ['settings', 'settings', 'Настройки поиска'],
]
function selection() {
  try {
    return JSON.parse(localStorage.getItem('jobs.selection')) || {}
  } catch {
    return {}
  }
}
const saved = selection()
let { user, profile, resume } = saved
let page = 'home',
  epoch = 0,
  filter = 'all',
  query = '',
  order = 'position',
  vacancyStatus = '',
  offset = 0,
  goal = ''
const l = (name, value, opts) => field(name, 'name', value, { required: true, maxLength: 200, ...opts })
const text = (name, value, maxLength = 2000) =>
  field(name, 'text', value, { rows: 5, required: true, maxLength })
const add = (label, fn) => btn(label, 'plus', fn)
const edit = (label, fn) => tool('Изменить ' + label, 'pen', fn)
const count = (n) => h('span', { className: 'count' }, n)
const badge = (s) => h('span', { className: 'badge' }, s)
const empty = (message, action) => box('empty', note(message), action)
const list = (items) => box('list', items)
const heading = (label, info, action) =>
  box('heading', box('copy', h('h1', {}, label), info && note(info)), action)
const picker = (label, entries, selected, change, create) => {
  const names = new Map()
  for (const [, name] of entries) names.set(name, (names.get(name) || 0) + 1)
  const select = h(
    'select',
    { 'aria-label': label },
    entries.map(([id, name]) => h('option', { value: id }, names.get(name) > 1 ? name + ' · ' + id : name)),
    create && h('option', { value: '+' }, '+ ' + create[0]),
  )
  select.value = selected || ''
  select.onchange = () => {
    const next = select.value
    select.value = selected || ''
    if (next === '+') create[1]()
    else change(next)
  }
  return box('picker', select, icon('down'))
}
function reset(next = page) {
  page = next
  query = goal = vacancyStatus = ''
  offset = 0
  filter = 'all'
  return load()
}
async function write(group, action, params, prev, after) {
  const result = await call(group, action, params, prev?.version)
  if (after) after(result.value)
  await load(true)
  toast('Изменения сохранены')
}
function newUser() {
  dialog('Добавить человека', [l('Имя и фамилия')], (d) =>
    write('user', 'create', { data: d }, null, (r) => {
      user = r.user_id
      profile = resume = undefined
      page = 'home'
      filter = 'all'
    }),
  )
}
function newProfile() {
  dialog('Новый профиль поиска', [l('Название профиля', '', { placeholder: 'Например, разработка' })], (d) =>
    write('profile', 'create', { user_id: user, data: d }, null, (r) => {
      profile = r.profile_id
      resume = undefined
      page = 'settings'
    }),
  )
}
function cvEditor(c, create = false) {
  const cv = create ? {} : c.cv.value.data
  dialog(
    create ? 'Добавить резюме' : 'Изменить резюме',
    [
      l('Название', cv.name),
      field('ID резюме на площадке', 'site_id', cv.site_id, {
        maxLength: 96,
        pattern: '[a-zA-Z0-9][a-zA-Z0-9_\\-]*',
        required: !!cv.site_id,
      }),
      field('Текст резюме', 'text', cv.text, { rows: 13, maxLength: 200000, required: !!cv.text }),
      note('Изменения останутся в локальной базе. Резюме на площадке не изменится.'),
    ],
    (d) =>
      write(
        'resume',
        create ? 'create' : 'update',
        {
          ...(create ? c.p : c.r),
          data: { name: d.name, ...(d.site_id && { site_id: d.site_id }), ...(d.text && { text: d.text }) },
        },
        create ? null : c.cv,
        (r) => {
          resume = r.resume_id
          page = 'resume'
        },
      ),
  )
}
function profileEditor(c) {
  const data = c.profile.value.data
  dialog(
    'Профиль поиска',
    [
      l('Название', data.name),
      field('Должности', 'roles', data.roles?.join('\n'), { rows: 3, hint: 'Каждая должность с новой строки' }),
      field('Формат работы', 'formats', data.work_formats?.join('\n'), {
        rows: 2,
        hint: 'Каждый вариант с новой строки',
      }),
      field('Условия', 'conditions', data.conditions, { rows: 3, maxLength: 3000 }),
      field('Профили GitHub', 'github', data.github_profiles?.join('\n'), {
        rows: 2,
        placeholder: 'https://github.com/username',
        hint: 'До пяти ссылок, каждая с новой строки. Удаление привязки скроет соответствующие навыки в этом профиле.',
      }),
    ],
    (d) => {
      const urls = lines(d.github)
      if (urls.some((s) => !/^https:\/\/github\.com\/[a-z\d-]+\/?$/i.test(s)))
        throw Error('Укажите ссылку на профиль GitHub без пути к репозиторию.')
      return write(
        'profile',
        'update',
        {
          ...c.p,
          data: {
            name: d.name,
            roles: lines(d.roles),
            work_formats: lines(d.formats),
            conditions: d.conditions,
            github_profiles: urls,
          },
        },
        c.profile,
      )
    },
  )
}
function personEditor(c) {
  const data = c.person.value.data
  dialog(
    'Личные данные',
    [
      l('Имя и фамилия', data.name),
      field('Контакты', 'contacts', data.contacts?.join('\n'), {
        rows: 4,
        hint: 'По одному контакту на строку. Доступны во всех профилях этого человека.',
      }),
    ],
    (d) => write('user', 'update', { ...c.u, data: { name: d.name, contacts: lines(d.contacts) } }, c.person),
  )
}
function nav(c) {
  const people = c.users.map((x) => [x.user_id, x.name])
  const change = (id) => {
    user = id
    profile = resume = undefined
    reset('home')
  }
  topBar.replaceChildren(
    box('brand', icon('bag'), 'OpenJobDesk'),
    box('flex'),
    tool('Обновить данные', 'refresh', () => load(true)),
    box('vline'),
    people.length
      ? box('who', icon('people'), picker('Человек', people, user, change, ['Добавить человека', newUser]))
      : add('Добавить человека', newUser),
  )
  const items = []
  if (c.person) {
    items.push(
      box('caption', 'Профиль поиска'),
      profile
        ? picker(
            'Профиль поиска',
            c.profiles.map((x) => [x.profile_id, x.name]),
            profile,
            (id) => {
              profile = id
              resume = undefined
              reset('home')
            },
            ['Новый профиль', newProfile],
          )
        : add('Создать профиль', newProfile),
    )
    for (const [i, [id, image, label]] of pages.entries()) {
      if (i === 0 || i === 4 || i === 7)
        items.push(box('caption', i === 0 ? 'Личный кабинет' : i === 4 ? 'Поиск работы' : 'Управление'))
      const tab = btn(label, image, () => reset(id), 'tab')
      if (page === id) tab.setAttribute('aria-current', 'page')
      items.push(tab)
    }
  }
  side.replaceChildren(...items, box('flex'), box('connection', icon('db'), 'Локальная база', box('dot')))
}
async function load(keepScroll = false) {
  const ticket = ++epoch,
    y = keepScroll ? main.scrollTop : 0
  const c = { ticket }
  main.setAttribute('aria-busy', 'true')
  main.inert = side.inert = topBar.inert = true
  try {
    c.users = (await call('user', 'list')).value
    if (ticket !== epoch) return
    if (!c.users.some((v) => v.user_id === user)) {
      user = c.users[0]?.user_id
      profile = resume = undefined
    }
    if (user) {
      c.u = { user_id: user }
      const [person, profiles] = await Promise.all([call('user', 'get', c.u), call('profile', 'list', c.u)])
      if (ticket !== epoch) return
      c.person = person
      c.profiles = profiles.value
      const selected = c.profiles.find((v) => v.profile_id === profile) || c.profiles[0]
      if (profile !== selected?.profile_id) resume = undefined
      profile = selected?.profile_id
      if (profile) {
        c.p = { ...c.u, profile_id: profile, ...(selected.account_id && { account_id: selected.account_id }) }
        const [record, cvs, platforms] = await Promise.all([
          call('profile', 'get', c.p), call('resume', 'list', c.p), call('platforms', 'list', c.p),
        ])
        if (ticket !== epoch) return
        c.platforms = platforms
        c.site = platforms.value.find((entry) => entry.account_id)
        c.profile = record
        c.cvs = cvs.value
        if (!c.cvs.some((v) => v.resume_id === resume)) resume = c.cvs[0]?.resume_id
        if (resume) {
          c.r = { ...c.p, resume_id: resume }
          if (c.site) c.scope = { ...c.r, platform: c.site.platform }
          c.cv = await call('resume', 'get', c.r)
        }
      }
    }
    if (ticket !== epoch) return
    try {
      localStorage.setItem('jobs.selection', JSON.stringify({ user, profile, resume }))
    } catch {
      /* storage disabled */
    }
    const navScroll = side.scrollLeft
    nav(c)
    side.scrollLeft = navScroll
    if (side.scrollWidth > side.clientWidth)
      side.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const area = box('content')
    if (!user)
      area.append(
        heading('Личный кабинет'),
        empty(
          'Создайте первую карточку, чтобы хранить свои данные и заметки.',
          add('Добавить человека', newUser),
        ),
      )
    else if (!profile && !['home', 'style'].includes(page))
      area.append(empty('Добавьте профиль для этого направления поиска.', add('Создать профиль', newProfile)))
    else if (!c.site && ['vacancies', 'history'].includes(page))
      area.append(empty('Сначала выберите площадку для этого профиля.', btn('Настройки поиска', 'settings', () => reset('settings'))))
    else if (!resume && ['resume', 'vacancies', 'history'].includes(page))
      area.append(
        empty(
          'В этом профиле пока нет резюме.',
          add('Добавить резюме', () => cvEditor(c, true)),
        ),
      )
    else {
      if (resume && ['resume', 'vacancies', 'history', 'settings'].includes(page)) {
        area.append(
          box(
            'scope',
            icon('doc'),
            c.site && badge(c.site.name),
            picker(
              'Текущее резюме',
              c.cvs.map((v) => [v.resume_id, v.name]),
              resume,
              (id) => {
                resume = id
                reset()
              },
              ['Добавить резюме', () => cvEditor(c, true)],
            ),
          ),
        )
      }
      area.append(...(await views[page](c)))
    }
    if (ticket === epoch) {
      main.replaceChildren(area)
      main.scrollTop = y
      if (!keepScroll) main.parentElement.scrollTop = 0
    }
  } catch (e) {
    if (ticket === epoch) {
      side.replaceChildren()
      topBar.replaceChildren(box('brand', icon('bag'), 'OpenJobDesk'))
      main.replaceChildren(
        empty(
          e.message,
          btn('Повторить', 'refresh', () => load()),
        ),
      )
    }
  } finally {
    if (ticket === epoch) {
      main.inert = side.inert = topBar.inert = false
      main.removeAttribute('aria-busy')
    }
  }
}

function home(c) {
  const person = c.person.value.data,
    github = c.profile?.value.data.github_profiles || []
  const initials = person.name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase()
  const parts = [
    ['user', 'Личные', c.u, c.person],
    ['profile', 'Профиль', c.p, c.profile],
    ['resume', 'Резюме', c.r, c.cv],
  ].filter((item) => item[3])
  const entries = parts.flatMap(([group, label, , record]) =>
    (record.value.data.facts || []).map((f, i) => ({ group, label, f, i })),
  )
  function editor(item) {
    const old = item?.f
    const target = item?.group || (filter === 'all' ? 'user' : filter)
    const save = (d, remove = false) => {
      const [group, , params, record] = parts.find(([g]) => g === (item?.group || d.scope))
      const facts = [...(record.value.data.facts || [])]
      if (remove) facts.splice(item.i, 1)
      else {
        if (facts.some((f, i) => i !== item?.i && f.key.trim().toLowerCase() === d.key.trim().toLowerCase()))
          throw Error('Заметка с таким названием уже есть в этом разделе.')
        if (group === 'resume' && d.source.trim().endsWith(':resume'))
          throw Error('Для своей заметки укажите другой источник.')
        facts[item?.i ?? facts.length] = { key: d.key, text: d.text, source: d.source }
      }
      return write(group, 'update', { ...params, data: { facts } }, record, () => {
        if (!item && filter !== 'all') filter = group
      })
    }
    dialog(
      old ? 'Изменить заметку' : 'Новая заметка',
      [
        old
          ? note('Раздел «' + item.label + '»')
          : field('Раздел', 'scope', target, {
              options: parts.map(([g, n]) => [
                g,
                g === 'user'
                  ? 'Личные, для всех моих профилей'
                  : g === 'profile'
                    ? 'Профиль «' + c.profile.value.data.name + '»'
                    : 'Резюме «' + c.cv.value.data.name + '»',
              ]),
            }),
        field('Название', 'key', old?.key, {
          maxLength: 200,
          required: true,
          placeholder: 'Например, работа в команде',
        }),
        text('Содержание', old?.text),
        field(
          'Источник',
          'source',
          old?.source.endsWith(':resume') ? 'Моя правка' : old?.source || 'Личная заметка',
          { maxLength: 200, required: true },
        ),
        old?.source.endsWith(':resume') &&
          note(
            'Правка останется локальной. При следующей загрузке с площадки могут появиться разные значения одного факта.',
          ),
      ],
      (d) => save(d),
      { remove: old && (() => save(null, true)) },
    )
  }
  const body = box('notes')
  const render = () => {
    const selected = entries.filter((e) => filter === 'all' || e.group === filter)
    const tabs = [['all', 'Все'], ...parts.map(([g, n]) => [g, n])]
    body.replaceChildren(
      box(
        'filters',
        tabs.map(([id, name]) => {
          const t = btn(
            name,
            null,
            () => {
              filter = id
              render()
            },
            'filter',
          )
          t.setAttribute('aria-pressed', String(filter === id))
          return t
        }),
      ),
      selected.length
        ? list(
            selected.map((e) =>
              row(
                e.f.key,
                e.f.text,
                h(
                  'span',
                  { className: 'source', title: e.f.source },
                  e.f.source.endsWith(':resume') ? (c.site?.name || e.label) : e.label,
                ),
                edit('заметку «' + e.f.key + '»', () => editor(e)),
              ),
            ),
          )
        : empty(
            'В этом разделе пока нет заметок.',
            add('Добавить заметку', () => editor()),
          ),
    )
  }
  render()
  const cvChoice = c.cv
    ? picker(
        'Текущее резюме',
        c.cvs.map((v) => [v.resume_id, v.name]),
        resume,
        (id) => {
          resume = id
          reset()
        },
        ['Добавить резюме', () => cvEditor(c, true)],
      )
    : null
  return [
    heading(
      'Обо мне',
      null,
      btn('Редактировать', 'pen', () => personEditor(c), 'secondary'),
    ),
    box(
      'person',
      box('avatar', initials),
      box(
        'copy',
        h('h2', {}, person.name),
        cvChoice,
        person.contacts?.length && person.contacts.length > 0 ? note(person.contacts.join(' · ')) : null,
        box(
          'metadata',
          github.map((url) => link(url.replace('https://', ''), url)),
          c.p?.account_id && box('account', icon('bag'), c.site?.name, h('span', {}, c.p.account_id)),
        ),
      ),
      !profile
        ? add('Создать профиль', newProfile)
        : !resume
          ? add('Добавить резюме', () => cvEditor(c, true))
          : null,
    ),
    title(
      'Заметки',
      count(entries.length),
      box('flex'),
      add('Добавить заметку', () => editor()),
    ),
    body,
  ]
}
async function skillsView(c) {
  const urls = c.profile.value.data.github_profiles || []
  if (!urls.length)
    return [
      heading('Навыки'),
      empty(
        'Для заметок о навыках добавьте ссылку на свой профиль GitHub.',
        btn('Настроить профиль', 'settings', () => profileEditor(c)),
      ),
    ]
  const record = await call('profile', 'skill_list', c.p)
  function editor(item) {
    const key = item && { github_profile: item.github_profile, skill: item.skill }
    dialog(
      item ? 'Изменить навык' : 'Новый навык',
      [
        item
          ? note(item.skill + ' · ' + item.github_profile)
          : field('Профиль GitHub', 'github_profile', urls[0], { options: urls.map((u) => [u, u]) }),
        !item && field('Навык', 'skill', '', { required: true, maxLength: 64 }),
        field('Что делали', 'detail', item?.detail, {
          rows: 4,
          required: true,
          maxLength: 160,
          hint: 'До 160 символов, без названий проектов и ссылок.',
        }),
        field('Источник', 'visibility', item?.visibility || 'private', {
          options: [
            ['private', 'Закрытый репозиторий'],
            ['public', 'Публичный репозиторий'],
          ],
        }),
      ],
      (d) => {
        if (
          !item &&
          record.value.some(
            (n) =>
              n.github_profile === d.github_profile && n.skill.toLowerCase() === d.skill.trim().toLowerCase(),
          )
        )
          throw Error('Этот навык уже есть. Откройте его для изменения.')
        return write('profile', 'skill_save', { ...c.p, ...key, ...d }, record, () => {
          query = ''
        })
      },
      { remove: item && (() => write('profile', 'skill_remove', { ...c.p, ...key }, record)) },
    )
  }
  const results = box('results')
  const render = () => {
    const rows = record.value.filter((n) =>
      (n.skill + ' ' + n.detail).toLowerCase().includes(query.toLowerCase()),
    )
    results.replaceChildren(
      rows.length
        ? list(
            rows.map((n) =>
              row(
                n.skill,
                n.detail,
                badge(n.visibility === 'private' ? 'Закрытый' : 'Публичный'),
                edit('навык «' + n.skill + '»', () => editor(n)),
              ),
            ),
          )
        : empty(query ? 'Совпадений нет.' : 'Пока нет сохранённых навыков.'),
    )
  }
  render()
  return [
    heading(
      'Навыки',
      'Подтверждённый опыт из GitHub · ' + record.value.length,
      add('Добавить навык', () => editor()),
    ),
    box(
      'search',
      icon('search'),
      h('input', {
        type: 'search',
        value: query,
        'aria-label': 'Найти навык',
        placeholder: 'Найти навык или описание',
        oninput: (e) => {
          query = e.target.value
          render()
        },
      }),
    ),
    results,
  ]
}
function resumeView(c) {
  const data = c.cv.value.data
  return [
    heading(
      'Резюме',
      null,
      btn('Редактировать', 'pen', () => cvEditor(c)),
    ),
    box(
      'card',
      title(data.name),
      note(data.site_id ? (c.site?.name || 'ID') + ' · ' + data.site_id : 'Локальная копия'),
      box('prose', data.text || 'Текст пока не заполнен.'),
    ),
    add('Добавить резюме', () => cvEditor(c, true)),
  ]
}
async function editableList(c, group) {
  const words = group === 'keywords'
  const label = words ? 'Ключевые слова' : 'Правила агента'
  const record = await call(group, 'list', c.p)
  const items = record.value.items
  function editor(i) {
    const old = items[i]
    const persist = (obj) => {
      const next = [...items]
      if (!obj) next.splice(i, 1)
      else next[i ?? next.length] = obj
      return write(group, 'update', { ...c.p, items: next }, record)
    }
    dialog(
      words ? 'Ключевая фраза' : 'Правило агента',
      words
        ? [
            field('Фраза', 'phrase', old?.phrase, { maxLength: 200, required: true }),
            field('Вес', 'weight', old?.weight ?? 1, { type: 'number', min: -1000, max: 1000, required: true }),
            check('Искать целые слова', 'whole_words', old?.whole_words),
            check('Исключать такие вакансии', 'exclude', old?.exclude),
          ]
        : [text('Инструкция', old?.text, 1500), check('Активно', 'active', old?.active ?? true)],
      (d) =>
        persist(
          words
            ? { phrase: d.phrase, weight: Number(d.weight), whole_words: !!d.whole_words, exclude: !!d.exclude }
            : { text: d.text, active: !!d.active },
        ),
      { remove: old && (() => persist(null)) },
    )
  }
  return [
    heading(
      label,
      words
        ? 'Слова и их вес влияют на сортировку по релевантности.'
        : 'Инструкции для выбранного профиля поиска.',
      add(words ? 'Добавить фразу' : 'Добавить правило', () => editor()),
    ),
    items.length
      ? list(
          items.map((v, i) =>
            row(
              words ? v.phrase : v.text,
              words && v.whole_words ? 'Только целые слова' : null,
              badge(words ? (v.exclude ? 'Исключить' : 'Вес ' + v.weight) : v.active ? 'Активно' : 'Выключено'),
              edit('запись ' + (i + 1), () => editor(i)),
            ),
          ),
        )
      : empty('Записей пока нет.'),
  ]
}
async function styleView(c) {
  const [rec, samples] = await Promise.all([
    call('rules', 'style_get', c.u),
    call('rules', 'sample_list', { ...c.u, limit: 25, offset }),
  ])
  const s = rec.value
  const editor = (item) =>
    dialog(
      'Правило стиля',
      [text('Текст правила', item?.text, 250), item && check('Активно', 'active', item.active)],
      (d) =>
        write(
          'rules',
          item ? 'style_rule_update' : 'style_rule_add',
          { ...c.u, text: d.text, ...(item && { rule_id: item.rule_id, active: !!d.active }) },
          rec,
        ),
    )
  const sample = () =>
    dialog(
      'Новый образец',
      [
        field('Название', 'title', '', { required: true, maxLength: 200 }),
        field('Назначение', 'purpose', 'general', {
          options: [
            ['general', 'Общее'],
            ['chat', 'Переписка'],
            ['cover_letter', 'Письмо'],
            ['resume', 'Резюме'],
          ],
        }),
        field('Авторский текст', 'body', '', { rows: 9, maxLength: 1000000, required: true }),
      ],
      (d) =>
        write('rules', 'sample_add', { ...c.u, ...d, source: 'chat' }, null, () => {
          offset = 0
        }),
    )
  return [
    heading('Стиль письма', 'Общие настройки автора для всех профилей.'),
    box(
      'card',
      title(
        'Как я пишу',
        box('flex'),
        edit('стиль', () =>
          dialog(
            'Стиль письма',
            [field('Описание стиля', 'summary', s.summary, { rows: 8, maxLength: 1500 })],
            (d) => write('rules', 'style_update', { ...c.u, ...d, sample_ids: s.sample_ids }, rec),
          ),
        ),
      ),
      box('prose', s.summary || 'Описание пока не заполнено.'),
    ),
    title(
      'Правила стиля',
      box('flex'),
      add('Добавить правило', () => editor()),
    ),
    list(
      s.rules.map((item, i) =>
        row(
          item.text,
          null,
          badge(item.active ? 'Активно' : 'Выключено'),
          edit('правило ' + (i + 1), () => editor(item)),
        ),
      ),
    ),
    title('Образцы', box('flex'), add('Добавить текст', sample)),
    samples.value.length
      ? list(
          samples.value.map((v) =>
            row(
              v.title,
              v.filename,
              tool('Открыть ' + v.title, 'arrow', () =>
                detail(c, 'rules', 'sample_get', { ...c.u, sample_id: v.sample_id }, (x) => [
                  box('prose', x.body),
                ]),
              ),
            ),
          ),
        )
      : empty('Образцов пока нет.'),
    pager(samples.value.length === 25, 25),
  ]
}

function pager(more, size, total) {
  const button = (label, delta, disabled) => {
    const action = btn(
      label,
      null,
      () => {
        offset += delta
        load()
      },
      'secondary',
    )
    action.disabled = disabled
    return action
  }
  return box(
    'pager',
    button('Назад', -size, !offset),
    note('Страница ' + (1 + offset / size) + (total ? ' из ' + Math.ceil(total / size) : '')),
    button('Далее', size, !more),
  )
}
async function detail(c, group, action, params, fields) {
  try {
    const { value } = await call(group, action, params)
    if (c.ticket === epoch) dialog(value.title, fields(value))
  } catch (e) {
    toast(e.message)
  }
}
async function vacancies(c) {
  const limit = 25
  const { value: r } = await call('recommendations', 'list', {
    ...c.scope,
    sort: order,
    ...(vacancyStatus && { status: vacancyStatus }),
    limit,
    offset,
    ...(query && { query }),
  })
  const input = h('input', {
    type: 'search',
    value: query,
    maxLength: 200,
    'aria-label': 'Поиск вакансий',
    placeholder: 'Должность или текст вакансии',
  })
  const search = h(
    'form',
    {
      className: 'bar',
      onsubmit: (e) => {
        e.preventDefault()
        query = input.value.trim()
        offset = 0
        load()
      },
    },
    box('search', icon('search'), input),
    picker(
      'Статус вакансии',
      [['', 'Все статусы'], ['open', 'Открытые'], ['applied', 'Уже откликались'], ['archived', 'В архиве']],
      vacancyStatus,
      (v) => {
        vacancyStatus = v
        query = input.value.trim()
        offset = 0
        load()
      },
    ),
    picker(
      'Сортировка',
      [
        ['position', 'Как на площадке'],
        ['relevance', 'По релевантности'],
      ],
      order,
      (v) => {
        order = v
        query = input.value.trim()
        offset = 0
        load()
      },
    ),
    h('button', { className: 'action' }, 'Найти'),
  )
  const show = (v) =>
    detail(c, 'recommendations', 'get', { ...c.scope, id: v.id }, (x) => [
      note([x.employer, x.conditions].filter(Boolean).join(' · ')),
      box('prose', x.description || 'Полное описание не загружено.'),
      link('Открыть на сайте ' + c.site.name, x.url),
    ])
  return [
    heading(
      'Вакансии',
      r.updated_at
        ? 'Найдено ' + r.total + ' из ' + r.feed_count + ' · Обновлено ' + date(r.updated_at)
        : 'Рекомендации ещё не загружены.',
    ),
    search,
    r.items.length
      ? list(r.items.map((v) => btn(v.title + (v.status === 'applied' ? ' · Вы откликнулись' : v.status === 'archived' ? ' · В архиве' : ''), 'bag', () => show(v), 'open-row')))
      : empty('Подходящих вакансий нет.'),
    pager(r.total > offset + limit, limit, r.total),
  ]
}
const states = { active: 'В работе', closed: 'Завершена досрочно', completed: 'Выполнена' }
async function history(c) {
  const [goals, results] = await Promise.all([
    call('applications', 'goal_list', { ...c.scope, limit: 500 }),
    call('applications', 'list', { ...c.scope, ...(goal && { goal_id: goal }), limit: 26, offset }),
  ])
  const newGoal = () =>
    dialog(
      'Новая цель',
      [
        field('Количество откликов', 'target', 30, { type: 'number', min: 1, max: 2147483647, required: true }),
        note('Создаёт счётчик для выбранного резюме. Отклики отправляет агент по вашему поручению.'),
      ],
      (d) =>
        write('applications', 'goal_create', { ...c.scope, target: Number(d.target) }, null, (g) => {
          goal = g.goal_id
          offset = 0
        }),
      { ok: 'Создать цель' },
    )
  const options = goals.value.map((g) => [
    g.goal_id,
    date(g.created_at) + ' · ' + g.confirmed + ' из ' + g.limit,
  ])
  const selected =
    goals.value.find((g) => g.goal_id === goal) ||
    goals.value.find((g) => g.state === 'active') ||
    goals.value[0]
  const card = selected
    ? box(
        'card',
        title('Цель от ' + date(selected.created_at), box('flex'), badge(states[selected.state])),
        box(
          'goal',
          h('strong', {}, selected.confirmed + ' из ' + selected.limit),
          h('progress', { max: selected.limit, value: selected.confirmed }),
          note('В ожидании ' + selected.pending),
        ),
        selected.state === 'active' &&
          btn(
            'Завершить цель',
            null,
            () =>
              dialog(
                'Завершить цель?',
                [note('Уже отправленные отклики останутся в журнале.')],
                () => write('applications', 'goal_close', { ...c.scope, goal_id: selected.goal_id }),
                { ok: 'Завершить' },
              ),
            'secondary',
          ),
      )
    : empty('Пока нет целей.')
  const show = (v) =>
    detail(c, 'applications', 'get', { ...c.scope, id: v.id }, (x) => [
      note('Отправлено ' + date(x.sent_at)),
      box('prose', x.letter || 'Без сопроводительного письма'),
      link('Открыть на сайте ' + c.site.name, x.url),
    ])
  return [
    heading('Отклики', null, add('Новая цель', newGoal)),
    card,
    title(
      'Журнал',
      box('flex'),
      picker('Отбор по цели', [['', 'Все отклики'], ...options], goal, (id) => {
        goal = id
        offset = 0
        load()
      }),
    ),
    results.value.length
      ? list(
          results.value.slice(0, 25).map((v) =>
            row(
              v.title,
              date(v.sent_at),
              tool('Открыть ' + v.title, 'arrow', () => show(v)),
            ),
          ),
        )
      : empty('В журнале нет откликов.'),
    pager(results.value.length > 25, 25),
  ]
}
async function settingsView(c) {
  const cfg = c.profile.value.data
  const platform = c.platforms
  const site = c.site
  const platformEdit = () => {
    const fields = []
    if (site) fields.push(note(site.name + ' · Для другой площадки создайте новый профиль поиска.'))
    else {
      const choice = field('Площадка', 'platform', platform.value[0].platform, {
        options: [...platform.value.map((entry) => [entry.platform, entry.name]), ['manual', 'Другой сайт (ручной импорт)']],
      })
      const domain = field('Домен площадки', 'domain', '', {
        maxLength: 253, placeholder: 'jobs.example.uz', hint: 'Без https:// и пути. Импорт через CLI или MCP.',
      })
      const select = choice.querySelector('select')
      const toggle = () => {
        domain.hidden = select.value !== 'manual'
        domain.querySelector('input').disabled = domain.hidden
        domain.querySelector('input').required = !domain.hidden
      }
      select.onchange = toggle
      toggle()
      fields.push(choice, domain)
    }
    dialog(
      'Подключение площадки',
      [
        ...fields,
        field('ID аккаунта в локальной базе', 'account', site?.account_id, {
          required: true,
          disabled: !!site?.account_id,
          maxLength: 96,
          hint: 'Уникальная метка аккаунта. После привязки её нельзя заменить. Не вводите пароль.',
        }),
        check('Использовать площадку', 'enabled', site?.enabled ?? true),
      ],
      (d) =>
        write(
          'platforms',
          'update',
          { ...c.p, platform: site?.platform || (d.platform === 'manual' ? d.domain.trim().toLowerCase() : d.platform),
            account: site?.account_id || d.account, enabled: !!d.enabled },
          platform,
        ),
    )
  }
  const blocks = [
    heading('Настройки поиска', null, add('Новый профиль', newProfile)),
    box(
      'card',
      title(
        cfg.name,
        box('flex'),
        edit('профиль', () => profileEditor(c)),
      ),
      row('Должности', cfg.roles?.join(', ') || 'Не указаны'),
      row('Формат работы', cfg.work_formats?.join(', ') || 'Не указан'),
      row('Условия', cfg.conditions || 'Не указаны'),
      row('GitHub', cfg.github_profiles?.join('\n') || 'Нет привязки'),
    ),
    title('Площадка'),
    list([
      row(
        site?.name || 'Выбрать площадку',
        site?.account_id || 'Аккаунт не привязан',
        badge(site?.enabled ? 'Включена' : 'Отключена'),
        edit('площадку', platformEdit),
      ),
    ]),
  ]
  if (c.cv && site?.promotion) {
    const { value: s } = await call('promotion', 'status', c.scope)
    blocks.push(title('Поднятие резюме'), note('Таймер для агента. Кабинет самостоятельно не открывает сайт.'))
    if (!s.binding_ok)
      blocks.push(note('Для включения таймера привяжите аккаунт и укажите ID резюме на площадке.'))
    else
      blocks.push(
        list([
          row(
            'Интервал',
            s.interval_minutes + ' мин · Дополнительная задержка от 1 до 15 минут',
            edit('интервал', () =>
              dialog(
                'Интервал поднятия',
                [
                  field('Минуты', 'interval', s.interval_minutes, {
                    type: 'number',
                    min: 240,
                    max: 525600,
                    required: true,
                  }),
                ],
                (d) => write('promotion', 'configure', { ...c.scope, interval_minutes: Number(d.interval) }),
              ),
            ),
          ),
          row(
            s.enabled ? 'Таймер включён' : 'Таймер выключен',
            s.enabled ? 'Следующая проверка ' + date(s.next_at) : null,
            btn(
              s.enabled ? 'Выключить' : 'Включить',
              null,
              () =>
                dialog(
                  'Настройка таймера',
                  [note(c.cv.value.data.name)],
                  () => write('promotion', s.enabled ? 'disable' : 'enable', c.scope),
                  { ok: s.enabled ? 'Выключить' : 'Включить' },
                ),
              'secondary',
            ),
          ),
        ]),
      )
  }
  return blocks
}
const views = {
  home,
  skills: skillsView,
  resume: resumeView,
  style: styleView,
  vacancies,
  history,
  words: (c) => editableList(c, 'keywords'),
  rules: (c) => editableList(c, 'rules'),
  settings: settingsView,
}
load()
