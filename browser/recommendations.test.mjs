import test from 'node:test'
import assert from 'node:assert/strict'
import { readRecommendations, readDetail } from './recommendations.mjs'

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
