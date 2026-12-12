// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: green; icon-glyph: fire;

// Віджет трекера калорій для Scriptable (iPhone).
// Перший запуск — прямо в Scriptable: спитає пароль від трекера й запам'ятає вхід на цьому iPhone.
// Розміри: маленький, середній, великий і віджети заблокованого екрана (коло, прямокутник, рядок).

const APP = 'https://calories-tracker-inky.vercel.app'
const KEY = 'calories_tracker_token'
const CACHE = 'calories_widget.json'
const REFRESH_MINUTES = 15

const COLOR = {
  top: '#14211c',
  bottom: '#0c1210',
  text: '#ffffff',
  muted: '#8c9b94',
  accent: '#22c55e',
  over: '#ef4444',
  protein: '#3b82f6',
  fat: '#eab308',
  carbs: '#ef4444',
}
const MACROS = [
  { key: 'protein', short: 'Б', label: 'Білки', color: COLOR.protein },
  { key: 'fat', short: 'Ж', label: 'Жири', color: COLOR.fat },
  { key: 'carbs', short: 'В', label: 'Вуглеводи', color: COLOR.carbs },
]

// ─── Дані ────────────────────────────────────────────────────────────────────

function today() {
  const d = new Date()
  const two = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

function cachePath() {
  const fm = FileManager.local()
  return { fm, path: fm.joinPath(fm.documentsDirectory(), CACHE) }
}

async function load(token) {
  const request = new Request(`${APP}/api/day?date=${today()}&summary=1`)
  request.headers = { Cookie: `ct_auth=${token}` }
  request.timeoutInterval = 20
  const data = await request.loadJSON()
  const status = request.response.statusCode
  if (status === 401) throw new Error('auth')
  if (status !== 200 || !data.goals) throw new Error(`HTTP ${status}`)
  return data
}

/** Свіжі дані, а без зв'язку — останні збережені за сьогодні. */
async function current() {
  if (!Keychain.contains(KEY)) return { error: 'Відкрийте скрипт у Scriptable і введіть пароль' }
  const { fm, path } = cachePath()
  try {
    const data = await load(Keychain.get(KEY))
    fm.writeString(path, JSON.stringify({ data, at: Date.now() }))
    return { data, at: Date.now(), offline: false }
  } catch (err) {
    if (err.message === 'auth') return { error: 'Пароль змінився — увійдіть знову в Scriptable' }
    if (fm.fileExists(path)) {
      const saved = JSON.parse(fm.readString(path))
      if (saved.data.date === today()) return { data: saved.data, at: saved.at, offline: true }
    }
    return { error: "Немає зв'язку з трекером" }
  }
}

// ─── Вхід ────────────────────────────────────────────────────────────────────

/** SHA-256 у hex: сервер чекає в cookie хеш пароля, а вбудованого хешування в Scriptable немає. */
function sha256(text) {
  const bytes = Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0))
  const length = bytes.length * 8
  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(length / 2 ** (i * 8)) & 0xff)

  const primes = []
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
  const fraction = (x) => Math.floor((x - Math.floor(x)) * 2 ** 32) | 0
  const H = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)))
  const K = primes.map((p) => fraction(Math.cbrt(p)))
  const rot = (x, n) => (x >>> n) | (x << (32 - n))

  for (let start = 0; start < bytes.length; start += 64) {
    const w = []
    for (let i = 0; i < 64; i++) {
      if (i < 16) {
        const j = start + i * 4
        w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]
      } else {
        const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)
        const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
      }
    }
    let [a, b, c, d, e, f, g, h] = H
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((v, i) => (H[i] = (H[i] + v) | 0))
  }
  return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('')
}

async function login(message = 'Пароль від трекера. Вхід запам’ятається лише на цьому iPhone.') {
  const alert = new Alert()
  alert.title = 'Калорії'
  alert.message = message
  alert.addSecureTextField('Пароль')
  alert.addAction('Увійти')
  alert.addCancelAction('Скасувати')
  if ((await alert.presentAlert()) === -1) return false
  const token = sha256(`ct-auth:${alert.textFieldValue(0)}`)
  try {
    await load(token)
  } catch (err) {
    return login(err.message === 'auth' ? 'Неправильний пароль, спробуйте ще раз.' : `Не вдалося зв’язатися з трекером (${err.message}).`)
  }
  Keychain.set(KEY, token)
  return true
}

// ─── Малювання ───────────────────────────────────────────────────────────────

const round = (n) => Math.round(n)
const clock = (at) => new Date(at).toTimeString().slice(0, 5)

/** Залишок або перебір калорій. */
function left(data) {
  const diff = round(data.goals.kcal - data.eaten.kcal)
  return diff >= 0
    ? { value: diff, title: 'Залишилось', color: COLOR.text, bar: COLOR.accent }
    : { value: -diff, title: 'Перебір', color: COLOR.over, bar: COLOR.over }
}

function text(parent, value, size, { color = COLOR.text, weight = 'regular', lines = 1 } = {}) {
  const t = parent.addText(String(value))
  t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semi' ? Font.semiboldSystemFont(size) : Font.systemFont(size)
  t.textColor = new Color(color)
  t.lineLimit = lines
  t.minimumScaleFactor = 0.6
  return t
}

function bar(fraction, color, width, height) {
  const ctx = new DrawContext()
  ctx.size = new Size(width, height)
  ctx.opaque = false
  ctx.respectScreenScale = true
  const fill = (w, c) => {
    const path = new Path()
    path.addRoundedRect(new Rect(0, 0, w, height), height / 2, height / 2)
    ctx.addPath(path)
    ctx.setFillColor(c)
    ctx.fillPath()
  }
  fill(width, new Color('#ffffff', 0.14))
  if (fraction > 0) fill(Math.max(height, width * Math.min(fraction, 1)), new Color(color))
  return ctx.getImage()
}

function addBar(parent, fraction, color, width, height = 6) {
  const image = parent.addImage(bar(fraction, color, width, height))
  image.imageSize = new Size(width, height)
}

function header(parent, data) {
  const row = parent.addStack()
  row.centerAlignContent()
  text(row, left(data).title, 12, { color: COLOR.muted, weight: 'semi' })
  row.addSpacer()
  if (data.streak) text(row, `🔥 ${data.streak}`, 12, { weight: 'semi' })
}

function calories(parent, data, width, size = 34) {
  const rest = left(data)
  header(parent, data)
  text(parent, rest.value, size, { color: rest.color, weight: 'bold' })
  text(parent, `ккал · з’їдено ${round(data.eaten.kcal)} з ${data.goals.kcal}`, 11, { color: COLOR.muted })
  parent.addSpacer(6)
  addBar(parent, data.eaten.kcal / data.goals.kcal, rest.bar, width, 7)
}

function macroRows(parent, data, width) {
  for (const macro of MACROS) {
    const eaten = round(data.eaten[macro.key])
    const goal = round(data.goals[macro.key])
    const row = parent.addStack()
    text(row, macro.label, 11, { color: macro.color, weight: 'semi' })
    row.addSpacer()
    text(row, `${eaten} / ${goal} г`, 11)
    parent.addSpacer(3)
    addBar(parent, goal ? eaten / goal : 0, macro.color, width, 5)
    parent.addSpacer(6)
  }
}

function listRow(parent, name, value) {
  const row = parent.addStack()
  text(row, name, 12)
  row.addSpacer()
  text(row, round(value), 12, { weight: 'semi' })
  parent.addSpacer(2)
}

function footer(parent, state) {
  text(parent, `${state.offline ? 'без зв’язку · ' : ''}оновлено ${clock(state.at)}`, 9, { color: COLOR.muted })
}

/** Віджети заблокованого екрана: без фону й кольорів, iOS фарбує їх сам. */
function accessory(widget, family, data) {
  const rest = left(data)
  if (family === 'accessoryInline') {
    widget.addText(`${rest.title}: ${rest.value} ккал`)
    return
  }
  widget.addAccessoryWidgetBackground = true
  if (family === 'accessoryCircular') {
    const value = widget.addText(String(rest.value))
    value.font = Font.boldSystemFont(17)
    value.minimumScaleFactor = 0.5
    value.centerAlignText()
    const unit = widget.addText(rest.title === 'Перебір' ? 'перебір' : 'ккал')
    unit.font = Font.systemFont(9)
    unit.centerAlignText()
    return
  }
  const title = widget.addText(`${rest.title} ${rest.value} ккал`)
  title.font = Font.boldSystemFont(14)
  title.minimumScaleFactor = 0.7
  widget.addSpacer(2)
  addBar(widget, data.eaten.kcal / data.goals.kcal, '#ffffff', 140, 5)
  widget.addSpacer(2)
  const macros = widget.addText(MACROS.map((m) => `${m.short} ${round(data.eaten[m.key])}`).join(' · '))
  macros.font = Font.systemFont(12)
}

function build(state, family) {
  const widget = new ListWidget()
  widget.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000)
  const lock = family.startsWith('accessory')
  // натискання: відкрити трекер, а коли треба ввійти чи щось не так — запустити цей скрипт
  widget.url = state.error ? URLScheme.forRunningScript() : APP

  if (!lock) {
    const gradient = new LinearGradient()
    gradient.colors = [new Color(COLOR.top), new Color(COLOR.bottom)]
    gradient.locations = [0, 1]
    widget.backgroundGradient = gradient
    widget.setPadding(14, 14, 14, 14)
  }

  if (state.error) {
    text(widget, lock ? 'Калорії: відкрийте Scriptable' : state.error, lock ? 11 : 13, { lines: 4 })
    return widget
  }
  const data = state.data
  if (lock) {
    accessory(widget, family, data)
    return widget
  }

  if (family === 'small') {
    calories(widget, data, 127)
    widget.addSpacer(8)
    text(widget, MACROS.map((m) => `${m.short} ${round(data.eaten[m.key])}`).join(' · '), 12, { weight: 'semi' })
    widget.addSpacer()
    footer(widget, state)
    return widget
  }

  const top = widget.addStack()
  top.topAlignContent()
  const first = top.addStack()
  first.layoutVertically()
  first.size = new Size(135, 0)
  calories(first, data, 130)
  top.addSpacer(14)
  const second = top.addStack()
  second.layoutVertically()
  macroRows(second, data, 135)

  if (family !== 'medium') {
    widget.addSpacer(8)
    for (const meal of data.meals) listRow(widget, meal.label, meal.kcal)
    if (data.last.length) {
      widget.addSpacer(8)
      text(widget, 'Останнє', 11, { color: COLOR.muted, weight: 'semi' })
      widget.addSpacer(3)
      for (const entry of data.last) listRow(widget, entry.name, entry.kcal)
    }
  }
  widget.addSpacer()
  footer(widget, state)
  return widget
}

// ─── Запуск ──────────────────────────────────────────────────────────────────

if (config.runsInApp) {
  if (!Keychain.contains(KEY)) await login()
  const menu = new Alert()
  menu.title = 'Калорії'
  for (const name of ['Відкрити трекер', 'Середній віджет', 'Маленький віджет', 'Великий віджет', 'Увійти знову']) menu.addAction(name)
  menu.addCancelAction('Закрити')
  const choice = await menu.presentSheet()
  if (choice === 0) Safari.open(APP)
  else if (choice === 4) await login()
  else if (choice > 0) {
    const family = ['medium', 'small', 'large'][choice - 1]
    const widget = build(await current(), family)
    if (family === 'small') await widget.presentSmall()
    else if (family === 'large') await widget.presentLarge()
    else await widget.presentMedium()
  }
} else {
  Script.setWidget(build(await current(), config.widgetFamily ?? 'medium'))
}
Script.complete()
