/**
 * Єдині правила «наскільки цей товар підходить під назване» — для пошуку (api/search.js),
 * голосу, скріншотів і фото упаковки.
 *
 * Головне:
 *  1. Саме той товар (усі названі слова, та сама жирність) завжди вище за схожий.
 *  2. Марка важить більше за інші слова, тож замість неї не підставиться чужа.
 *  3. Те, про що не питали (чіпси, котлета, торт, «зі смаком…»), опускається.
 *  4. Магазин вирішує лише за рівних: Сільпо й Novus — перші.
 */

/**
 * @typedef {{ kcal: number, protein: number, fat: number, carbs: number }} Per100
 * @typedef {{ name: string, brand?: string | null, per100?: Per100, source?: string }} Matchable
 * @typedef {{ score: number, coverage: number, exact: boolean, conflict: boolean, relevant: boolean }} Match
 */

/**
 * Марки, які кажуть українською, а в назвах товарів пишуть латиницею. Кирилицею в магазинах
 * «кока-кола» не знаходиться взагалі.
 * @type {[RegExp, string][]}
 */
const BRANDS = [
  [/с[іи]н{1,2}[аоі]б[оа]н(?:ом|ів|[ауи])?/g, 'cinnabon'],
  [/мак[\s-]*дональд[сз]?[ауі]?|макдак[ауи]?/g, "mcdonald's"],
  [/старбакс[ауі]?/g, 'starbucks'],
  [/(?<![\p{L}])кфс(?![\p{L}])/gu, 'kfc'],
  [/домінос[ауі]?/g, "domino's"],
  [/кока[\s-]*кол[аиуі]/g, 'coca cola'],
  [/фант[аиуі](?![\p{L}])/gu, 'fanta'],
  [/спрайт[ауі]?/g, 'sprite'],
  [/пепсі/g, 'pepsi'],
  [/швепс[ауі]?/g, 'schweppes'],
  [/снікерс[ауи]?/g, 'snickers'],
  [/твікс[ауи]?/g, 'twix'],
  [/баунті/g, 'bounty'],
  [/нутелл?[аиуі]/g, 'nutella'],
  [/мілк[аиуі](?![\p{L}])/gu, 'milka'],
  [/(?<![\p{L}])орео/gu, 'oreo'],
  [/кіндер[ауи]?/g, 'kinder'],
  [/рафаелло/g, 'raffaello'],
  [/ферреро/g, 'ferrero'],
  [/(?<![\p{L}])лейс[ауи]?(?![\p{L}])|(?<![\p{L}])lays(?![\p{L}])/gu, "lay's"],
  [/прінглс|принглс/g, 'pringles'],
  [/ред[\s-]*бул[лау]?/g, 'red bull'],
  [/кіт[\s-]*кат[ауи]?/g, 'kitkat'],
  [/нескафе/g, 'nescafe'],
  [/якобс[ауи]?/g, 'jacobs'],
  [/ліптон[ауи]?/g, 'lipton'],
  [/рошен[ауи]?/g, 'roshen'],
  [/(?<![\p{L}])цот{1,2}(?![\p{L}])|(?<![\p{L}])зот{1,2}(?![\p{L}])/gu, 'zott'],
]

/** @param {string} s */
const lower = (s) => s.toLowerCase().replace(/[’ʼ`´]/g, "'").replace(/ё/g, 'е').replace(/чипс/g, 'чіпс').replace(/(\d),(\d)/g, '$1.$2')

/** Слова латинських назв марок: товар без такого слова — точно не те, що назвали. */
const BRAND_NAMES = new Set(BRANDS.flatMap(([, to]) => to.replace(/'/g, '').split(' ')))

/**
 * Назви марок із запиту в обох написаннях («cinnabon» і «сінабон») — магазини називають по-різному.
 * @param {string} query
 * @returns {string[]}
 */
export function brandQueries(query) {
  const q = lower(query)
  return [...new Set(BRANDS.flatMap(([from, to]) => {
    const said = q.match(from)
    return said ? [to, ...said] : []
  }))]
}

/** Запит у тому написанні, в якому товари названі в магазинах. @param {string} query */
export function storeQuery(query) {
  let q = lower(query)
  for (const [from, to] of BRANDS) q = q.replace(from, to)
  return q.replace(/\s+/g, ' ').trim()
}

/** Слова назви чи запиту: марки зведені до одного написання, апострофи прибрані. @param {string} s */
export function words(s) {
  return storeQuery(s)
    .replace(/'/g, '')
    .split(/[^\p{L}\d.]+/u)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
}

const ENDING = /(?:ами|ями|ові|ого|ому|ими|іми|ій|ий|ої|ею|єю|ах|ях|ів|ей|ам|ям|ою|им|их|іх|і|и|а|я|у|ю|е|є|о|ь)$/

/** Слово без закінчення: «гречкою» → «гречк», «яйця» → «яйц»; коротке лишається. @param {string} w */
export function base(w) {
  const cut = w.replace(ENDING, '')
  return cut.length >= 3 ? cut : w
}

const CYRILLIC = /[а-яіїєґ]/
const LATIN = /\p{Script=Latin}/u

/** @type {Record<string, string>} */
const CYR_SOUND = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: '',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'sh', ь: '', ю: 'u', я: 'a', ы: 'i', э: 'e', ъ: '',
}

/**
 * Як слово звучить, латиницею й грубо: «мюллер», «Müller», «Mueller» → «muler»; «якобс», «Jacobs» → «akobs».
 * Потрібно для марок, які кажуть кирилицею, а в магазині пишуть латиницею (і навпаки) — без списку марок.
 * @param {string} w
 */
export function sound(w) {
  const s = CYRILLIC.test(w)
    ? [...w].map((ch) => CYR_SOUND[ch] ?? ch).join('')
    : w
        .normalize('NFD')
        .replace(/ue(?=[^aeiou])/g, 'u')
        .replace(/\p{M}/gu, '')
        .replace(/tsch/g, 'ch')
        .replace(/sch/g, 'sh')
        .replace(/ph/g, 'f')
        .replace(/th/g, 't')
        .replace(/ck/g, 'k')
        .replace(/qu/g, 'kv')
        .replace(/x/g, 'ks')
        .replace(/w/g, 'v')
        .replace(/c(?=[eiy])/g, 's')
        .replace(/c/g, 'k')
        .replace(/j/g, '')
        .replace(/y/g, 'i')
  return s.replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1')
}

/**
 * 2 — те саме слово (інше закінчення), 1 — споріднене («гречка» / «гречана», «банан» / «банановий»),
 * 0 — різні. Короткі слова («сир», «рис») мають збігтися повністю, щоб не чіпляти «сирок» і «рисовий».
 * Латиниця порівнюється ще й за звучанням: «мюллер» і «Müller» — це «Muller».
 * @param {string} asked @param {string} have
 */
export function wordMatch(asked, have) {
  if (asked === have) return 2
  if (LATIN.test(asked) || LATIN.test(have)) {
    const a = sound(base(asked))
    if (a.length >= 3 && a === sound(base(have))) return 2 // «müller» і «muller» теж
    if (CYRILLIC.test(asked) !== CYRILLIC.test(have)) return 0
  }
  const a = base(asked)
  const b = base(have)
  if (a === b) return 2
  if (a.length < 4) return 0
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return same >= Math.max(4, a.length - 1) ? 1 : 0
}

/** Як приготовано: калорії це враховують, а в назві товару такого слова зазвичай немає. */
export const PREPARATION = /^(?:сух|сир|свіж|варен|відварн|запечен|тушкован)(?:а|ий|е|і|у|ої|ого)$/

const STOP = new Set(['з', 'із', 'зі', 'та', 'і', 'й', 'в', 'у', 'на', 'від', 'для', 'до', 'по', 'без', 'г', 'гр', 'грам', 'мл', 'л', 'кг', 'шт'])

/** Інша страва чи перероблене: опускаємо, якщо саме цього не називали. */
const OTHER_FORM = [
  'чіпс', 'сушен', 'вялен', 'сублім', 'копчен', 'смажен', 'боул', 'салат', 'зраз', 'котлет', 'вареник', 'пельмен',
  'пюре', 'сік', 'нектар', 'морозив', 'торт', 'печив', 'круасан', 'паштет', 'сироп', 'цукерк', 'шоколад', 'йогурт',
  'соус', 'пиріг', 'піца', 'млинц', 'хлібц', 'борошн', 'соковмісн', 'згущен', 'пластівц', 'десерт', 'коктейл',
  'шейк', 'пудинг', 'крекер', 'паличк', 'фігурк', 'набір', 'корм',
]
const SPECIAL = ['protein', 'протеїн', 'безлактоз', 'дитяч', 'малюк', 'zero', 'light', 'лайт', 'органік', 'organic']

/** Прикметник («шоколадний», «шоколадна», «вершкове»): сам по собі продукту не називає. */
const DESCRIPTOR = /(?:ий|ній)$|(?:[бвгґджзклмнпрстфхцчшщь]н|ов|ев|єв|ськ|цьк|яч)(?:а|е|і|у|ої|ого)$/

/**
 * Окремі слова запиту, які варто шукати поодинці: пошук магазину на «мюллер шоколадний» тоне в
 * шоколаді, а на «мюллер» знаходить саме марку. Без прикметників, службових слів і чисел; до двох.
 * @param {string} query
 * @returns {string[]}
 */
export function soloQueries(query) {
  const terms = words(query).filter(
    (w) => w.length >= 3 && !STOP.has(w) && !PREPARATION.test(w) && !/^\d/.test(w) && !DESCRIPTOR.test(w),
  )
  const unique = [...new Set(terms)]
  return unique.length > 1 || (unique.length === 1 && unique[0] !== words(query).join(' ')) ? unique.slice(0, 2) : []
}

/** Калорії не сходяться з БЖВ — у картці товару помилка. @param {Per100} p */
export function suspicious(p) {
  const fromMacros = p.protein * 4 + p.fat * 9 + p.carbs * 4
  return p.kcal > 20 && Math.abs(fromMacros - p.kcal) > Math.max(40, p.kcal * 0.35)
}

/** За рівної відповідності назві. @type {Record<string, number>} */
const SOURCE_BONUS = { own: 1, ai: 0.2, basic: 0.6, silpo: 0.3, novus: 0.25, varus: 0.15, zakaz: 0.1, off: -1 }

/** @param {string} s */
const percentOf = (s) => /(\d+(?:\.\d+)?)\s*%/.exec(lower(s))?.[1]

/**
 * Готує запит до порівняння. Марками вважаються слова, які є в полі brand хоч одного кандидата,
 * та латинські слова (у наших назвах латиницею пишуть майже лише марки).
 * @param {string} query @param {readonly Matchable[]} candidates
 */
export function prepare(query, candidates = []) {
  const all = words(query)
  const terms = all.filter((w) => !STOP.has(w) && !PREPARATION.test(w) && !/^\d/.test(w))
  const known = [...new Set(candidates.flatMap((c) => (c.brand ? words(c.brand) : [])))]
  const brands = new Set(terms.filter((w) => /^[a-z]/.test(w) || known.some((k) => wordMatch(w, k) === 2)))
  return { all, terms: [...new Set(terms)], brands, numbers: all.filter((w) => /^\d+(?:\.\d+)?$/.test(w)) }
}

/**
 * @param {Matchable} item
 * @param {ReturnType<typeof prepare>} query
 * @returns {Match}
 */
export function match(item, query) {
  const { all, terms, brands, numbers } = query
  if (!terms.length) return { score: 0, coverage: 0, exact: false, conflict: false, relevant: false }
  const title = words(item.name)
  const brand = item.brand ? words(item.brand) : []
  /** @param {string} term @param {string[]} list */
  const best = (term, list) => list.reduce((m, w) => Math.max(m, wordMatch(term, w)), 0)

  let got = 0
  let total = 0
  let exact = true
  let conflict = false
  for (const term of terms) {
    const isBrand = brands.has(term)
    const weight = isBrand ? 3 : 2
    const m = Math.max(best(term, title), best(term, brand))
    total += weight
    got += m === 2 ? weight : m === 1 ? weight * 0.6 : 0
    if (m === 0 || (isBrand && m < 2)) exact = false
  }
  const coverage = got / total
  // «сінабон шоколадний»: без «cinnabon» у назві це не те, а лише «шоколадний» — тим паче
  /** @param {string} term */
  const found = (term) => Math.max(best(term, title), best(term, brand))
  const named = terms.filter((t) => BRAND_NAMES.has(t))
  const things = terms.filter((t) => brands.has(t) || !DESCRIPTOR.test(t))
  const relevant =
    got > 0 && (!named.length || named.some((t) => found(t) === 2)) && (!things.length || things.some((t) => found(t) > 0))
  let score = coverage * 10

  // названий продукт має стояти на початку назви («Крупа гречана», а не «Котлета … з гречкою»)
  const kinds = terms.filter((t) => !brands.has(t))
  if (kinds.length) {
    const head = title.slice(0, 3)
    const hits = kinds.filter((t) => best(t, head) > 0).length
    score += hits ? (2 * hits) / kinds.length : -1.5
    const first = title[0]
    if (first && kinds.some((t) => wordMatch(t, first) === 2)) score += 0.5
  }

  /** @param {string} stemmed */
  const asked = (stemmed) => all.some((w) => w.startsWith(stemmed))
  let other = 0
  for (const form of OTHER_FORM) if (!asked(form) && title.some((w) => w.startsWith(form))) other++
  score -= Math.min(other, 2) * 1.5
  if (!all.some((w) => ['з', 'із', 'зі'].includes(w) || w.startsWith('смак')) && title.some((w) => w === 'смаком')) score -= 1
  for (const mark of SPECIAL) if (!asked(mark) && title.some((w) => w.startsWith(mark))) score -= 0.4

  const percent = percentOf(item.name)
  if (numbers.length && percent !== undefined) {
    if (numbers.some((n) => Number(n) === Number(percent))) score += 1
    else {
      score -= 2
      exact = false
      conflict = true
    }
  }

  score -= 0.05 * Math.max(0, title.length - terms.length - 2)
  if (item.per100 && suspicious(item.per100)) score -= 1.5
  score += SOURCE_BONUS[item.source ?? ''] ?? 0
  return { score, coverage, exact, conflict, relevant }
}

/**
 * Найкращі першими: саме той товар вище за будь-який схожий; без жодного названого слова — відкидаються.
 * За рівних лишається порядок кандидатів.
 * @template {Matchable} T
 * @param {readonly T[]} items
 * @param {string} query
 * @returns {({ item: T } & Match)[]}
 */
export function rank(items, query) {
  const prepared = prepare(query, items)
  return items
    .map((item, index) => ({ item, index, ...match(item, prepared) }))
    .filter((r) => r.relevant)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || a.index - b.index)
}

/** Калорії й БЖВ близькі (до третини, з невеликим допуском для малих чисел). @param {Per100} a @param {Per100} b */
export function similarNutrition(a, b) {
  /** @param {number} x @param {number} y @param {number} min */
  const close = (x, y, min) => Math.abs(x - y) <= Math.max(y * 0.35, min)
  return close(a.kcal, b.kcal, 20) && close(a.protein, b.protein, 4) && close(a.fat, b.fat, 4) && close(a.carbs, b.carbs, 5)
}

/** Наскільки відрізняються калорії й БЖВ: 0 — однакові. @param {Per100} a @param {Per100} b */
export function nutritionGap(a, b) {
  /** @param {number} x @param {number} y @param {number} min */
  const rel = (x, y, min) => Math.abs(x - y) / Math.max(y, min)
  return rel(a.kcal, b.kcal, 50) + rel(a.protein, b.protein, 10) + rel(a.fat, b.fat, 10) + rel(a.carbs, b.carbs, 10)
}
