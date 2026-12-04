// Fixed outline icons and neutral settings controls.
const shapes = {
  bag: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M9 7V4h6v3M3 11q9 5 18 0M12 12v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/>',
  people:
    '<circle cx="8.5" cy="8" r="3.5"/><path d="M2 20a6.5 6 0 0 1 13 0M15 5a3.5 3.5 0 0 1 0 7m2 3q4 0 5 5"/>',
  book: '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4M3 12h4M3 17h4M10 7h6M10 12h6M10 17h4"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 12h6m-6 4h5"/>',
  skill: '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  send: '<path d="m21 3-7 18-4-8-8-4zM10 13 21 3"/>',
  tag: '<path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1"/>',
  agent: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  settings:
    '<path d="M6 3v3m0 4v11M12 3v11m0 4v3M18 3v5m0 4v9"/><circle cx="6" cy="8" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="18" cy="10" r="2"/>',
  pen: '<path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
  feather: '<path d="M4 20 16 8M7 17v-5l8-8a4 4 0 0 1 6 6l-7 7zM11 13h7"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrow: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  refresh: '<path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5"/>',
  link: '<path d="m14 10-4 4m-1-4-3 3a4 4 0 0 0 6 6l3-3m0-2 3-3a4 4 0 0 0-6-6l-3 3"/>',
  out: '<path d="M14 4h6v6M10 14 20 4M10 5H4v15h15v-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m5 12 5 5L20 6"/>',
}
export function h(tag, props, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('aria-')) node.setAttribute(k, v)
    else if (v != null) node[k] = v
  }
  node.append(...children.flat().filter((c) => c != null && c !== false))
  return node
}
export const box = (className, ...kids) => h('div', { className }, ...kids)
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = shapes[name]
  return svg
}
export const btn = (label, name, onclick, cls = 'action') =>
  h('button', { type: 'button', className: cls, onclick }, name && icon(name), label)
export const tool = (label, name, onclick) =>
  h('button', { type: 'button', title: label, 'aria-label': label, className: 'tool', onclick }, icon(name))
export const field = (label, name, value = '', config = {}) => {
  const { rows, options, hint, ...attrs } = config
  const input = options
    ? h(
        'select',
        { name },
        options.map(([v, text]) => h('option', { value: v }, text)),
      )
    : h(rows ? 'textarea' : 'input', { name, rows, ...attrs })
  input.value = value ?? ''
  return h('label', { className: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint))
}
export const check = (text, name, checked) =>
  h('label', { className: 'check' }, h('input', { type: 'checkbox', name, checked }), text)
export const link = (label, href) => h('a', { href, target: '_blank', rel: 'noreferrer' }, label, icon('out'))
export const note = (text) => h('p', { className: 'muted' }, text)
export const title = (text, ...actions) => box('title', h('h2', {}, text), ...actions)
export const row = (label, value, ...actions) =>
  box('row', box('copy', h('strong', {}, label), value && box('detail', value)), ...actions)
export const lines = (value) =>
  value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
export const date = (iso) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : 'Нет данных'
const messages = {
  INVALID_INPUT: 'Проверьте заполненные поля и формат значений.',
  PRIVATE_INPUT: 'Пароли, коды и ключи доступа нельзя хранить в кабинете.',
  NOT_FOUND_IN_SCOPE: 'Запись не найдена в выбранном профиле. Обновите данные.',
  ID_CONFLICT: 'Такой идентификатор уже используется.',
  LINK_PLATFORM_FIRST: 'Сначала укажите аккаунт и ID резюме на площадке.',
  LINK_ACCOUNT_AND_RESUME_FIRST: 'Сначала укажите аккаунт и ID резюме на площадке.',
  RECONCILE_PENDING_FIRST: 'Сначала сверьте с агентом незавершённые попытки этой цели.',
  CONCURRENT_CHANGE_RETRY:
    'Данные уже изменились. Скопируйте свой текст и обновите страницу перед сохранением.',
  ACCOUNT_PLATFORM_MISMATCH: 'Эта метка аккаунта уже связана с другой площадкой. Выберите другую метку.',
  PROFILE_ALREADY_LINKED: 'Профиль уже связан с другим аккаунтом.',
  TOO_LARGE: 'Слишком большой объём данных.',
}
export async function call(group, action, params = {}, version) {
  const r = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ group, action, params, version }),
  }).catch(() => null)
  if (!r) throw Error('Нет связи с кабинетом. Проверьте Docker Compose.')
  const result = await r.json()
  if (!r.ok) throw Error(messages[result.error] || 'Не удалось выполнить операцию (' + result.error + ').')
  return result
}
let dismiss
export function toast(text) {
  const el = document.querySelector('#toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(dismiss)
  dismiss = setTimeout(() => {
    el.hidden = true
  }, 3200)
}
export function dialog(label, fields, save, options = {}) {
  const el = document.querySelector('#editor')
  const error = h('p', { className: 'error', role: 'alert' })
  const form = h(
    'form',
    {},
    box(
      'dialog-title',
      h('h2', { id: 'dialog-title' }, label),
      tool('Закрыть', 'x', () => el.close()),
    ),
    box('fields', fields, error),
  )
  let busy = false
  function submit(action) {
    return async (event) => {
      event.preventDefault()
      if (busy) return
      busy = true
      const data = Object.fromEntries(new FormData(form))
      const controls = form.querySelectorAll('button, input, select, textarea')
      const enabled = [...controls].filter((c) => !c.disabled)
      enabled.forEach((c) => {
        c.disabled = true
      })
      try {
        await action(data)
        el.close()
      } catch (e) {
        error.textContent = e.message
        error.scrollIntoView({ block: 'nearest' })
      } finally {
        busy = false
        enabled.forEach((c) => {
          c.disabled = false
        })
      }
    }
  }
  if (save) {
    form.onsubmit = submit(save)
    form.append(
      box(
        'actions',
        options.remove &&
          btn(
            'Удалить',
            null,
            (e) => {
              if (confirm('Удалить эту запись?')) submit(options.remove)(e)
            },
            'danger',
          ),
        btn('Отмена', null, () => el.close(), 'secondary'),
        h('button', { type: 'submit', className: 'action' }, options.ok || 'Сохранить'),
      ),
    )
  } else form.onsubmit = (e) => e.preventDefault()
  el.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  el.replaceChildren(form)
  el.showModal()
  el.querySelector('input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')?.focus()
}
