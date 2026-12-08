import { z } from 'zod'
import { platformKey } from './platforms.ts'
export { checkLinks } from './platforms.ts'
import { Problem } from './db.ts'

const obj = z.strictObject
const text = z.string().trim().min(1)
export const id = text.max(96).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
export const platform = z.string().refine(platformKey)
export const who = { user_id: id }
export const profile = { ...who, profile_id: id }
export const resume = { ...profile, resume_id: id }
export const storedScope = { ...resume, platform }
const accountOption = { account_id: id.optional() }
const selected = { ...profile, ...accountOption }
export const scope = { ...storedScope, ...accountOption }
const label = text.max(200)
const facts = z.array(obj({ key: label, text: text.max(2000), source: text.max(260) })).max(500)
// Store only GitHub profile roots. Repository paths and access URLs never belong in a hook.
const githubProfile = text.regex(/^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/?$/)
  .transform((url) => url.replace(/\/$/, ''))
const githubProfiles = z.array(githubProfile).max(5)
  .refine((urls) => new Set(urls.map((url) => url.toLowerCase())).size === urls.length)
const noteText = text.regex(/^[^\r\n`\\]+$/).refine((s) => !/(?:https?:|www\.|github\.com\/|\S\/\S+\/\S)/i.test(s))
const skillKey = { github_profile: githubProfile, skill: noteText.max(64) }
const skillNote = obj({ ...skillKey, detail: noteText.max(160), visibility: z.enum(['public', 'private']) })
export type SkillNote = z.infer<typeof skillNote>
export const skillNotes = z.array(skillNote).max(500).refine((notes) =>
  new Set(notes.map((n) => JSON.stringify([n.github_profile, n.skill]).toLowerCase())).size === notes.length)
export const personData = obj({ name: label, contacts: z.array(label).optional(), facts: facts.optional() })
export const storedPersonData = personData.extend({ github_skills: skillNotes.optional() })
export const profileData = obj({
  name: label,
  github_profiles: githubProfiles.optional(),
  roles: z.array(label).optional(),
  work_formats: z.array(label).optional(),
  conditions: z.string().trim().max(3000).optional(),
  facts: facts.optional(),
})
export const resumeData = obj({
  name: label,
  text: text.max(200000).optional(),
  facts: facts.optional(),
  site_id: id.optional(),
})
export const keywordList = z
  .array(
    obj({
      phrase: label,
      whole_words: z.boolean().optional(),
      weight: z.number().int().min(-1000).max(1000).default(1),
      exclude: z.boolean().default(false),
    }),
  )
  .max(500)
export const ruleList = z.array(obj({ text: text.max(1500), active: z.boolean().default(true) })).max(100)
export const address = z.url().refine((value) => {
  if (!URL.canParse(value)) return false
  const u = new URL(value)
  return (
    u.protocol === 'https:' &&
    !u.search &&
    !u.hash &&
    !u.username &&
    !u.password &&
    !u.port && !/[?#\\]/.test(value)
  )
})
const vacancyStatus = z.enum(['open', 'applied', 'archived'])
export const card = obj({
  status: vacancyStatus.nullish(),
  external_id: id,
  title: text.max(500),
  url: address,
  description: text.max(150000).nullish(),
  employer: label.nullish(),
  conditions: text.max(4000).nullish(),
})
export const letter = obj({
  external_id: id,
  title: text.max(500),
  url: address,
  letter: z.string().max(50000),
})
export const observed = obj({ account: id, resume: id.optional() })
export const packet = obj({
  before: observed,
  after: observed,
  mode: z.enum(['account', 'resume']),
  complete: z.literal(true),
  empty_confirmed: z.literal(true).optional(),
  items: z.array(card),
})
const discoveryItem = obj({
  title: card.shape.title,
  url: address,
  employer: card.shape.employer,
  location: label.nullish(),
  work_format: z.enum(['onsite', 'remote', 'hybrid', 'rotation']).nullish(),
  status: z.enum(['open', 'unconfirmed', 'archived', 'contact']),
  published_on: z.iso.date().nullish(),
  updated_on: z.iso.date().nullish(),
  pay: text.max(300).nullish(),
  schedule: text.max(300).nullish(),
  training: text.max(300).nullish(),
  notes: text.max(1000).nullish(),
  evidence_urls: z.array(address).max(8).optional(),
})
export const discoveryData = obj({
  query: text.max(500),
  location: label.nullish(),
  from_date: z.iso.date().nullish(),
  to_date: z.iso.date().nullish(),
  sources: z.array(obj({
    name: label,
    status: z.enum(['checked', 'partial', 'blocked', 'unavailable']),
    note: text.max(500).optional(),
  })).min(1).max(40),
  items: z.array(discoveryItem).max(250),
}).refine(({ from_date, to_date }) => !from_date || !to_date || from_date <= to_date)
const file = text.regex(/^[A-Za-z0-9_-]{1,100}\.json$/)
const page = {
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
}
const createEntity = <T extends z.ZodRawShape>(parent: T, key: string, data: z.ZodObject) => ({
  list: obj({ ...parent }),
  create: obj({ ...parent, [key]: id.optional(), data }),
  get: obj({ ...parent, [key]: id }),
  update: obj({ ...parent, [key]: id, data: data.partial().strict() }),
})
export const purpose = z.enum(['chat', 'cover_letter', 'resume', 'general'])
export const filename = z.string().max(240).regex(/^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*\.(txt|md|docx|pdf)$/iu)
export const body = z.string().max(1000000).refine((s) => s.trim().length > 0 && !s.includes('\0'))
export const summary = z.string().trim().max(1500)
export const sampleIds = z.array(z.uuid()).max(100).refine((ids) => new Set(ids).size === ids.length)
const ruleText = text.max(250)
export const authorRules = z.array(obj({ rule_id: z.uuid(), text: ruleText, active: z.boolean() })).max(24)
  .refine((items) => new Set(items.map((r) => r.rule_id)).size === items.length)
export const target = z.number().int().positive().max(2147483647)
const goal = { ...scope, goal_id: z.uuid() }
export const actions = {
  user: createEntity({}, 'user_id', personData),
  profile: {
    ...createEntity({ ...who, ...accountOption }, 'profile_id', profileData),
    select: obj({ ...selected, resume_id: id }),
    current: obj({}),
    clear: obj({}),
    context: obj({ ...selected, resume_id: id.optional() }),
    skill_save: obj({ ...selected, ...skillNote.shape }),
    skill_list: obj({ ...selected, skill: label.optional() }),
    skill_remove: obj({ ...selected, ...skillKey }),
  },
  resume: {
    ...createEntity(selected, 'resume_id', resumeData),
    refresh: obj({
      ...scope,
      packet: obj({
        before: observed,
        after: observed,
        owner: label,
        name: label,
        text: text.max(200000),
        facts: z.array(obj({ key: label, text: text.max(2000) })).max(500).default([]),
      }).optional(),
    }),
  },
  rules: {
    list: obj(selected),
    update: obj({ ...selected, items: ruleList }),
    sample_add: obj({ ...who, title: label, source: z.enum(['chat', 'file']), purpose,
      filename: filename.optional(), body: body.optional() }),
    sample_list: obj({ ...who, ...page, purpose: purpose.optional() }),
    sample_get: obj({ ...who, ...page, sample_id: z.uuid(), include_original: z.boolean().optional() }),
    style_get: obj(who),
    style_update: obj({ ...who, summary, sample_ids: sampleIds }),
    style_rule_add: obj({ ...who, text: ruleText }),
    style_rule_update: obj({ ...who, rule_id: z.uuid(), text: ruleText.optional(), active: z.boolean().optional() }),
  },
  keywords: { list: obj(selected), update: obj({ ...selected, items: keywordList }) },
  platforms: {
    list: obj(selected),
    accounts: obj(who),
    browser: obj({
      ...who, account_id: id, browser: z.enum(['iab', 'chrome', 'edge', 'none']),
      browser_profile: label.optional(),
    }),
    update: obj({ ...selected, platform, enabled: z.boolean(), account: id.optional() }),
  },
  recommendations: {
    refresh: obj({ ...scope, file: file.optional(), packet: packet.optional() }),
    list: obj({
      ...scope,
      ...page,
      query: label.optional(),
      whole_words: z.boolean().optional(),
      search_in: z.enum(['title', 'description', 'both']).optional(),
      sort: z.enum(['position', 'relevance']).optional(),
      titles_only: z.boolean().optional(),
      status: vacancyStatus.optional(),
      include_description: z.boolean().optional(),
    }),
    get: obj({ ...scope, id }),
    discovery_save: obj({ ...selected, search_id: z.uuid(), checked_at: z.iso.datetime({ offset: true }), data: discoveryData }),
    discovery_list: obj({ ...selected, ...page, location: label.optional() }),
    discovery_get: obj({ ...selected, search_id: z.uuid() }),
  },
  applications: {
    goal_create: obj({ ...scope, target }),
    goal_status: obj(goal),
    goal_list: obj({ ...scope, ...page }),
    goal_pending: obj({ ...goal, ...page }),
    goal_close: obj(goal),
    goal_extend: obj({ ...goal, approved: z.literal(true), expected_limit: target }),
    prepare: obj({ ...goal, observed, external_id: id }),
    release: obj({ ...goal, attempt_id: z.uuid(), reason: z.enum(['cancelled', 'rejected', 'verified_not_sent']) }),
    list: obj({ ...scope, ...page, goal_id: z.uuid().optional() }),
    get: obj({ ...scope, id }),
    record: obj({
      ...scope,
      goal_id: z.uuid().optional(),
      attempt_id: z.uuid().optional(),
      data: letter,
      observed,
      confirmed: z.literal(true),
      sent_at: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  promotion: {
    status: obj(scope),
    enable: obj(scope),
    disable: obj(scope),
    configure: obj({ ...scope, interval_minutes: z.number().int().min(240).max(525600) }),
    start: obj({ ...scope, owner: label, site_id: id, title: label }),
    finish: obj({
      ...scope,
      attempt: z.uuid(),
      outcome: z.enum([
        'lifted',
        'cooldown',
        'unavailable',
        'unconfirmed',
        'wrong_account',
        'login_required',
      ]),
      retry_at: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  transfer: {
    export: obj({ file, user_id: id.optional(), all: z.literal(true).optional() }),
    import: obj({ file }),
  },
} as const
export type Group = keyof typeof actions
export const labels: Record<Group, string> = {
  user: 'Люди и общие факты',
  profile: 'OpenJobDesk. Только для задач поиска работы. current возвращает выбранные идентификаторы и активную цель, select запоминает выбор, clear сбрасывает. Загружай context по запросу. data.github_profiles задаёт ссылки на GitHub, [] отключает их. До поиска проверь skill_list по названию. skill_save сохраняет или уточняет один проверенный навык без названий проектов, кода и ссылок. skill_remove удаляет одну заметку',
  resume: 'Резюме профиля. refresh без packet открывает приём данных из браузера по BROWSER.md',
  rules: 'Правила профиля и стиль автора. Для sample_add передай body из чата или filename из exchange. См. .agents/skills/write-like-me/SKILL.md',
  keywords: 'Фразы и веса. update заменяет список',
  platforms: 'Один аккаунт на профиль. Сбор через браузер для hh, habr и trudvsem.ru. При недоступности подбора не заменяй рекомендации поиском. Для ручного импорта укажи точный домен сайта как platform.',
  applications: 'Цели и журнал. Перед кликом по цели обязателен prepare с allowed=true. После подтверждения передай goal_id и attempt_id в record. goal_extend только с явного согласия на один отклик',
  recommendations:
    'Обновить выдачу или выбрать порцию SQL. Без packet/file refresh возвращает одноразовый URL. Передай страницы по инструкции BROWSER.md и проверь итог в браузере. При сборе рекомендаций не выводи карточки в чат. Для истории открытого поиска используй discovery_list, discovery_get и discovery_save по профилю. Перед повтором discovery_save сохраняй тот же search_id и данные.',
  promotion:
    'Таймер поднятия одного резюме hh. Проверяй status, затем start с видимыми данными. Только разрешённое действие выполняй в браузере по PROMOTION.md. Запиши результат через finish.',
  transfer: 'Экспорт одного человека или всех, импорт JSON из папки обмена',
}
export function schema(group: string, action: string): z.ZodObject {
  if (!Object.hasOwn(actions, group)) throw new Problem('UNKNOWN_GROUP')
  const choices = actions[group as Group]
  if (!Object.hasOwn(choices, action)) throw new Problem('UNKNOWN_ACTION')
  return (choices as Record<string, z.ZodObject>)[action]
}

// Refuse credential-shaped input at the boundary, never echo invalid values.
export function checkContent(value: unknown): void {
  if (
    typeof value === 'string' &&
    /(?:(?:password|пароль|authorization|set-cookie|cookie|access[_-]?token|refresh[_-]?token|sms[_-]?code)\s*[:=]|\bBearer\s+\S+|[?&](?:token|code|auth|key|session)=)/iu.test(
      value,
    )
  ) {
    throw new Problem('PRIVATE_INPUT')
  }
  if (value && typeof value === 'object') for (const item of Object.values(value)) checkContent(item)
}
