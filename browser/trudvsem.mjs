// Only visible professional sections of the owner's saved CV. Do not include personal or contact cards.
export async function readTrudvsemResume(tab, siteId) {
  const data = await tab.playwright.evaluate(() => {
    const wanted = ['Желаемая работа', 'Опыт работы', 'Навыки и достижения', 'Достижения',
      'Образование', 'Знание иностранных языков', 'Дополнительная информация к анкете']
    const sections = [...document.querySelectorAll('.card h2')]
      .filter(h => wanted.includes(h.innerText.trim()))
      .map(h => h.parentElement.innerText.trim().replace(/\n\s*\n/g, '\n'))
    return { current: location.href, name: document.querySelector('h1')?.innerText.trim(), sections }
  })
  const u = new URL(data.current)
  if (u.origin !== 'https://trudvsem.ru' || u.pathname !== '/auth/candidate/cvs/view' ||
      !siteId || u.searchParams.get('id') !== siteId) throw Error('WRONG_RESUME')
  if (!data.name || !data.sections.some(s => s.startsWith('Желаемая работа\n') && s.includes(data.name)))
    throw Error('CHECK_RESUME_PAGE')
  return { name: data.name, text: data.sections.join('\n\n') }
}

// Public search is a separate diagnostic. Never silently substitute it for the personal feed.
export async function readTrudvsemCards(tab, source = 'recommendations') {
  const state = await tab.playwright.evaluate(() => {
    const blocked = document.body.innerText.includes('нет резюме, доступных для подбора вакансий')
    const cards = [...document.querySelectorAll('.search-results-simple-card')].map(c => {
      const fields = [...c.querySelectorAll('.content_clip,.search-results-simple-card__salary')]
        .map(el => el.innerText.replace(/^(Работодатель|Заработная плата):\s*/, '').trim())
      return { title: c.querySelector('strong')?.innerText.trim(),
        url: c.querySelector('a[href*="/vacancy/card/"]')?.href,
        employer: fields[0] || null, conditions: fields.slice(1).join(' · ') || null }
    })
    const more = [...document.querySelectorAll('button')].some(b =>
      b.innerText.trim() === 'Загрузить ещё' && b.getBoundingClientRect().width > 0)
    return { current: location.href, blocked, cards, more }
  })
  const u = new URL(state.current)
  const path = source === 'search' ? '/vacancy/search' : '/auth/candidate/recommended-vacancies'
  if (u.origin !== 'https://trudvsem.ru' || u.pathname !== path) throw Error('WRONG_FEED')
  if (state.blocked) throw Error('NO_ELIGIBLE_RESUME')
  if (!state.cards.length) throw Error('CHECK_EMPTY_OR_LOADING')
  if (state.more || state.cards.some(x => !x.title || !x.url)) throw Error('INCOMPLETE_FEED')
  const items = state.cards.map(card => {
    const url = new URL(card.url)
    const match = /^\/vacancy\/card\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+)\/?$/.exec(url.pathname)
    if (url.origin !== u.origin || url.username || url.password || !match) throw Error('VACANCY_URL_MISMATCH')
    return { ...card, url: url.origin + url.pathname, external_id: match[1] }
  })
  return { items, next: null, source }
}
