// Browser-use helper. Pass a documented browser tab and a fresh promotion start result.
// No access to cookies, browser files, or site APIs.
export async function promoteCard(tab, approval) {
  if (approval?.allowed !== true || !approval.attempt || !approval.target?.site_id) {
    return { clicked: false, outcome: 'unavailable' }
  }
  const button = tab.playwright.getByRole('button', { name: 'Поднять в поиске', exact: true })
  if ((await button.count()) !== 1 || !(await button.isVisible()) || !(await button.isEnabled())) {
    return { clicked: false, outcome: 'unavailable' }
  }
  const matches = await button.evaluate((el, target) => {
    if (document.location.protocol !== 'https:' || !/(^|\.)hh\.ru$/.test(document.location.hostname) ||
      document.location.pathname !== '/applicant/profile/me' ||
      document.querySelector('h1')?.innerText.trim() !== target.owner) return false
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const links = [...node.querySelectorAll('a[href*="/resume/"]')]
      if (!links.length) continue
      const url = new URL(links[0].href)
      return links.length === 1 && url.origin === document.location.origin &&
        url.pathname === '/resume/' + target.site_id &&
        links[0].querySelector('h3')?.innerText.trim() === target.title &&
        el.innerText.trim() === 'Поднять в поиске'
    }
    return false
  }, approval.target)
  if (!matches) return { clicked: false, outcome: 'wrong_account' }

  // A timeout may mean the site received the click. Never retry it here.
  try {
    await button.click({ timeoutMs: 3000 })
    await tab.playwright.getByText(/Вы\s+подняли\s+резюме/).first().waitFor({ state: 'visible', timeoutMs: 8000 })
    const confirmed = await tab.playwright.evaluate((target) => {
      if (document.querySelector('h1')?.innerText.trim() !== target.owner) return false
      const links = [...document.querySelectorAll('a[href*="/resume/"]')]
      const card = links.find((a) => new URL(a.href).pathname === '/resume/' + target.site_id)
      if (!card || !card.innerText.replace(/\s+/g, ' ').includes('Поднять вручную можно')) return false
      for (let node = card.parentElement; node && node !== document.body; node = node.parentElement) {
        if (node.querySelectorAll('a[href*="/resume/"]').length !== 1) return false
        if (node.innerText.replace(/\s+/g, ' ').includes('Вы подняли резюме')) return true
      }
      return false
    }, approval.target)
    return { clicked: true, outcome: confirmed ? 'lifted' : 'unconfirmed' }
  } catch {
    return { clicked: null, outcome: 'unconfirmed' }
  }
}
