import { readTrudvsemCards } from './trudvsem.mjs'

// Browser client only. Use the signed-in tab chosen by the owner. No site API or login data.
function vacancy(url, platform) {
  const u = new URL(url)
  const match = platform === 'trudvsem.ru' && u.hostname === 'trudvsem.ru'
    ? /^\/vacancy\/card\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+)\/?$/.exec(u.pathname)
    : platform === 'habr' && u.hostname === 'career.habr.com'
    ? /^\/vacancies\/(\d+)\/?$/.exec(u.pathname)
    : platform === 'hh' && /(^|\.)hh\.ru$/.test(u.hostname)
      ? /^\/vacancy\/([a-zA-Z0-9_-]+)\/?$/.exec(u.pathname) : null
  if (!match || u.protocol !== 'https:' || u.username || u.password || u.port)
    throw Error('VACANCY_URL_MISMATCH')
  return { external_id: match[1], url: u.origin + u.pathname }
}

// Read the currently visible results. Follow only pagination links from this search.
export async function readPage(tab, platform) {
  if (platform === 'trudvsem.ru') return readTrudvsemCards(tab)
  const page = await tab.playwright.evaluate((site) => {
    const habr = site === 'habr'
    if (location.protocol !== 'https:' || location.port ||
        !(habr ? location.hostname === 'career.habr.com' && location.pathname === '/vacancies'
          : site === 'hh' && /(^|\.)hh\.ru$/.test(location.hostname))) throw Error('WRONG_FEED')
    const selector = habr ? '.vacancy-card__title-link' : 'a[data-qa="serp-item__title"]'
    const items = [...document.querySelectorAll(selector)].map((link) => {
      const card = link.closest(habr ? '.vacancy-card' : '[data-qa="vacancy-serp__vacancy"]')
      const title = link.innerText.trim()
      if (!card || !title) throw Error('INCOMPLETE_CARD')
      const company = habr ? '.vacancy-card__company a' :
        '[data-qa="vacancy-serp__vacancy-employer-text"], [data-qa="vacancy-serp__vacancy-employer"]'
      const fields = habr ? '.vacancy-card__salary, .basic-chip' :
        '[data-qa="vacancy-serp__vacancy-compensation"], [data-qa^="vacancy-serp__vacancy-work-experience"], [data-qa^="vacancy-label-"], [data-qa="vacancy-serp__vacancy-address"]'
      const lines = card.innerText.split('\n').map((s) => s.trim())
      return {
        title, url: link.href,
        employer: (card.querySelector(company) || (habr && card.querySelector('.vacancy-card__company')) || null)
          ?.innerText.trim().split('\n')[0] || null,
        conditions: [...card.querySelectorAll(fields)].map((e) => e.innerText.trim()).filter(Boolean).join(' · ') || null,
        status: lines.includes('Вакансия в архиве') ? 'archived' :
          lines.some((s) => /^(Вы откликнулись|Вы уже откликнулись|Отклик отправлен)$/.test(s)) ? 'applied' :
            lines.includes('Откликнуться') ? 'open' : null,
      }
    })
    const links = [...document.querySelectorAll(habr ? 'a.with-pagination__side-button--next, a.with-pagination__page' :
      'a[data-qa="pager-next"], a[data-qa="pager-page"]')]
    return { items, links: links.map(a => a.href), current: location.href }
  }, platform)
  if (!page.items.length) throw Error('CHECK_EMPTY_OR_LOADING')
  const from = new URL(page.current)
  if (platform === 'habr' && from.searchParams.get('type') !== 'suitable') throw Error('WRONG_FEED')
  const current = Number(from.searchParams.get('page') ?? (platform === 'habr' ? 1 : 0))
  const next = page.links.find(link => new URL(link).searchParams.get('page') === String(current + 1))
  if (next) {
    const to = new URL(next)
    if (to.origin !== from.origin || to.pathname !== from.pathname || to.username || to.password ||
        (platform === 'habr' && to.searchParams.get('type') !== 'suitable'))
      throw Error('WRONG_PAGINATION')
  }
  return { items: page.items.map((item) => ({ ...item, ...vacancy(item.url, platform) })), next: next ?? null }
}

// Use a separate tab for details. A closed vacancy or an image-only description has no searchable text.
export async function readDetail(tab, platform, item) {
  const target = vacancy(item.url, platform)
  if (target.external_id !== item.external_id) throw Error('VACANCY_URL_MISMATCH')
  if (await tab.url() !== target.url) await tab.goto(target.url)
  const result = await tab.playwright.evaluate((site) => {
    if (site === 'trudvsem.ru') {
      const content = document.querySelector('.tabs__content.tabs_active')?.innerText || ''
      const description = content.split('Контактная информация')[0].trim()
      const found = /(?:^|\n)(?:Должностные обязанности|Требования к кандидату)(?:\n|$)/.test(description)
      return { url: location.href, found, archived: false, description: found ? description : null }
    }
    const field = document.querySelector(site === 'habr' ? '.vacancy-description__text .style-ugc' :
      '[data-qa="vacancy-description"]')
    const archived = /(?:^|\n)Вакансия в архиве(?:\n|$)/i.test(document.body.innerText)
    return { url: location.href, archived, found: !!field, description: field?.innerText.trim() || null }
  }, platform)
  const opened = vacancy(result.url, platform)
  if (opened.external_id !== target.external_id || (platform === 'trudvsem.ru' && opened.url !== target.url))
    throw Error('VACANCY_URL_MISMATCH')
  if (!result.archived && !result.found) throw Error('CHECK_VACANCY_PAGE')
  return { ...item, ...target, description: result.description, status: result.archived ? 'archived' : item.status }
}

// The caller verifies the account before and after reading, then submits the complete snapshot locally.
export async function readRecommendations(listTab, platform, expected, detailTab) {
  if (!Number.isSafeInteger(expected) || expected < 1 || listTab === detailTab) throw Error('CHECK_FEED')
  const unique = new Map(), visited = new Set()
  let seen = 0
  for (;;) {
    const page = await readPage(listTab, platform)
    seen += page.items.length
    if (seen > expected) throw Error('FEED_SIZE_CHANGED')
    for (const item of page.items) if (!unique.has(item.external_id)) unique.set(item.external_id, item)
    if (!page.next) break
    if (visited.has(page.next)) throw Error('REPEATED_PAGE')
    visited.add(page.next)
    await listTab.goto(page.next)
  }
  if (seen !== expected) throw Error('INCOMPLETE_FEED')
  const items = []
  for (const row of unique.values()) items.push(detailTab ? await readDetail(detailTab, platform, row) : row)
  return { seen, items }
}
