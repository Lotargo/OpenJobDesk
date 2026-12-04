import { Problem } from './db.ts'

// SQL stores a platform key, never a hostname allow-list or a vacancy path.
const adapters = [
  { platform: 'hh', name: 'hh.ru', host: 'hh.ru', subdomains: true,
    path: /^\/vacancy\/([a-zA-Z0-9_-]+)\/?$/, promotion: true },
  { platform: 'habr', name: 'Хабр Карьера', host: 'career.habr.com', subdomains: false,
    path: /^\/vacancies\/([0-9]+)\/?$/, promotion: false },
  { platform: 'trudvsem.ru', name: 'Работа России', host: 'trudvsem.ru', subdomains: false,
    path: /^\/vacancy\/card\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+)\/?$/, promotion: false },
]
const forHost = (host: string) => adapters.find((a) =>
  host === a.host || (a.subdomains && host.endsWith('.' + a.host)))
const byKey = (key: string) => adapters.find((a) => a.platform === key)

// For a site without an adapter, use its exact DNS name as the manual import key.
export function platformKey(key: string) {
  return !!byKey(key) || (!forHost(key) && key.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(key))
}
export function site(key: string) {
  const adapter = byKey(key)
  if (!adapter && !platformKey(key)) throw new Problem('INVALID_PLATFORM')
  return {
    platform: key, name: adapter?.name ?? key, url: 'https://' + (adapter?.host ?? key),
    browser_import: !!adapter, promotion: adapter?.promotion ?? false,
  }
}
export function catalog(active?: string) {
  const entries = adapters.map((a) => site(a.platform))
  if (active && !byKey(active)) entries.push(site(active))
  return entries
}
export function checkLinks(item: { url: string; external_id: string }, key: string) {
  const url = new URL(item.url)
  const adapter = byKey(key)
  const valid = adapter
    ? forHost(url.hostname) === adapter && adapter.path.exec(url.pathname)?.[1] === item.external_id
    : platformKey(key) && url.hostname === key && url.pathname !== '/'
  if (!valid) throw new Problem('VACANCY_URL_MISMATCH')
}
