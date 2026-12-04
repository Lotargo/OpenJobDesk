export function sample(page: number) {
  const cards = [1, 2, 3].map((n) => {
    const id = String(page * 100 + n)
    return `<article><h2><a href="https://hh.ru/vacancy/${id}">Вымышленная вакансия ${id}</a></h2>
      <p>Пример работы с PostgreSQL, объявление ${id}</p></article>`
  })
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Тестовая выдача</title>
    <h1>Демо. Страница ${page}</h1><p>Аккаунт demo1 · Резюме cv1</p>
    ${cards.join('')}${page === 1 ? '<a href="/sample/2">Далее</a>' : '<p>Конец списка</p>'}</html>`
}
