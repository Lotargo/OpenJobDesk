import test from 'node:test'
import { readTrudvsemResume, readTrudvsemCards } from './trudvsem.mjs'
import assert from 'node:assert/strict'
import { readRecommendations, readDetail, readPage } from './recommendations.mjs'

// Inject only the browser's read-only DOM results. These tests do not connect to a site.
for (const [platform, origin, path, start, second] of [
  ['hh', 'https://region.hh.ru', '/vacancy/', '/search/vacancy', '?page=1'],
  ['habr', 'https://career.habr.com', '/vacancies/', '/vacancies?type=suitable', '&page=2'],
]) {
  test(platform + ' keeps separate IDs, strips tracking and detects incomplete results', async () => {
    const first = origin + start, next = first + second
    const item = id => ({ url: origin + path + id + '?from=feed#card', title: 'AI' })
    let current = first
    const list = {
      playwright: { evaluate: async () => current === first
        ? { current, items: [item(1)], links: [next] }
        : { current, items: [item(1), item(2)], links: [] } },
      goto: async url => { assert.equal(url, next); current = url },
    }
    let url = 'about:blank'
    const detail = {
      url: async () => url,
      goto: async value => { url = value },
      playwright: { evaluate: async () => ({ url, found: true, description: 'SQL', archived: false }) },
    }
    const result = await readRecommendations(list, platform, 3, detail)
    assert.equal(result.seen, 3)
    assert.deepEqual(result.items.map(row => [row.external_id, row.url, row.description]),
      ['1', '2'].map(id => [id, origin + path + id, 'SQL']))
    await assert.rejects(readRecommendations(list, platform, 3), /INCOMPLETE_FEED/)
    await assert.rejects(readDetail(detail, platform, { ...item(1), external_id: '2' }), /VACANCY_URL_MISMATCH/)
    await assert.rejects(readDetail(detail, platform, { ...item(1), url: 'https://other.example/vacancy/1' }),
      /VACANCY_URL_MISMATCH/)
  })
}

test('Работа России: verify the CV, distinguish search from unavailable recommendations', async () => {
  const origin = 'https://trudvsem.ru'
  const tab = state => ({ playwright: { evaluate: async () => state } })
  const cv = tab({ current: origin + '/auth/candidate/cvs/view?id=cv1', name: 'Инженер',
    sections: ['Желаемая работа\nИнженер', 'Опыт работы\nРазработка'] })
  assert.match((await readTrudvsemResume(cv, 'cv1')).text, /Разработка/)
  await assert.rejects(readTrudvsemResume(cv, 'cv2'), /WRONG_RESUME/)
  const feed = origin + '/auth/candidate/recommended-vacancies?cvId=cv1'
  await assert.rejects(readPage(tab({ current: feed, cards: [], blocked: true }), 'trudvsem.ru'), /NO_ELIGIBLE_RESUME/)
  const url = origin + '/vacancy/card/1234/demo-1'
  const cards = [{ title: 'Инженер', url: url + '?from=list' }]
  const search = tab({ current: origin + '/vacancy/search', cards })
  await assert.rejects(readPage(search, 'trudvsem.ru'), /WRONG_FEED/)
  const [item] = (await readTrudvsemCards(search, 'search')).items
  assert.deepEqual(item, { title: 'Инженер', url, external_id: 'demo-1' })
  await assert.rejects(readPage(tab({ current: feed, cards, more: true }), 'trudvsem.ru'), /INCOMPLETE_FEED/)
  const detail = { ...tab({ url: origin + '/vacancy/card/9999/demo-1', found: true }), url: async () => url }
  await assert.rejects(readDetail(detail, 'trudvsem.ru', item), /VACANCY_URL_MISMATCH/)
})
