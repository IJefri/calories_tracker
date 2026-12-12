import { LoaderCircle, Mic, RotateCcw, Square, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { LIMITS, type FoodItem, type FoodSource, type MealType, type Nutrients } from '@shared/model.js'
import { scale } from '@shared/nutrition.js'
import { Button } from '@/components/ui/Button'
import { SheetFooter } from '@/components/ui/Modal'
import { api, type VoiceItem } from '@/data/api'
import { filterFoods } from '@/data/search'
import { addEntries, useDataStore } from '@/data/store'
import { kcal, parseNum } from '@/lib/format'
import { haptic } from '@/lib/haptics'
import { labelError } from '@/lib/labelPhoto'
import { MAX_SECONDS, startRecording, toWavBase64, type Recording } from '@/lib/voice'
import { useUiStore } from '@/store/ui'

/** Звідки взяти калорії для почутого продукту. */
interface Option {
  source: string
  name: string
  per100: Nutrients
  foodId?: string
  shopUrl?: string | undefined
}

interface Row {
  key: number
  item: VoiceItem
  grams: string
  options: Option[]
  selected: number
}

type State =
  | { s: 'idle'; error?: string }
  | { s: 'recording' }
  | { s: 'busy' }
  | { s: 'review'; heard: string; rows: Row[] }

const SOURCE_LABELS: Record<FoodSource, string> = {
  own: 'Мої страви',
  silpo: 'Сільпо',
  novus: 'Novus',
  zakaz: 'Zakaz.ua',
  off: 'Open Food Facts',
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean)
const stem = (w: string) => (w.length > 4 ? w.slice(0, -2) : w.length === 4 ? w.slice(0, 3) : w)

/** Як приготовано — це враховують калорії, а в назві товару такого слова зазвичай немає. */
const PREPARATION = /^(?:сух|варен|свіж|сир)(?:а|ий|е|і)$/

/** Готові страви й перероблене: беремо, лише якщо саме це й назвали. */
const OTHER_FOOD = ['з', 'із', 'зі', 'боул', 'салат', 'копчен', 'сушен', 'чіпс', 'шоколадн']

/** Наскільки товар схожий на типові значення: 0 — ті самі калорії й БЖВ. */
function gap(f: FoodItem, item: VoiceItem): number {
  const rel = (a: number, b: number, min: number) => Math.abs(a - b) / Math.max(b, min)
  const p = f.per100
  const q = item.per100
  return rel(p.kcal, q.kcal, 50) + rel(p.protein, q.protein, 10) + rel(p.fat, q.fat, 10) + rel(p.carbs, q.carbs, 10)
}

/**
 * Товар із Сільпо чи Novus годиться для названого без марки («гречка», «банан»): усі слова запиту є
 * в назві, головне — на її початку, це не інша страва, а калорії й БЖВ близькі до типових. Останнє
 * важливо: для вареної гречки суха крупа з полиці дала б утричі більше калорій.
 */
function fitsGeneric(f: FoodItem, item: VoiceItem): boolean {
  if (f.source !== 'silpo' && f.source !== 'novus') return false
  const name = words(f.name)
  const query = words(item.query).filter((w) => !PREPARATION.test(w))
  const stems = query.map(stem)
  const main = stems[0]
  if (!main || !name.slice(0, 2).some((w) => w.startsWith(main))) return false
  if (!stems.every((s) => name.some((w) => w.startsWith(s)))) return false
  // короткі слова («з») порівнюємо цілком, довші — як частину слова (сирокопчене, копчене)
  const has = (list: string[], m: string) => list.some((w) => (m.length > 3 ? w.includes(m) : w === m))
  if (OTHER_FOOD.some((m) => has(name, m) && !has(query, m))) return false
  const close = (a: number, b: number, min: number) => Math.abs(a - b) <= Math.max(b * 0.35, min)
  const p = f.per100
  const q = item.per100
  return (
    close(p.kcal, q.kcal, 20) && close(p.protein, q.protein, 4) && close(p.fat, q.fat, 4) && close(p.carbs, q.carbs, 5)
  )
}
/**
 * Варіанти для продукту: спершу мої страви. Далі, якщо названо марку, — каталог; якщо ні — схожий товар
 * із Сільпо чи Novus, а коли такого немає — типові значення від Gemini.
 */
async function toRow(item: VoiceItem, key: number, signal: AbortSignal): Promise<Row> {
  const mine = filterFoods(useDataStore.getState().foods, item.query).slice(0, 3)
  const found =
    item.query.length >= LIMITS.searchQuery.min
      ? await api
          .search(item.query, signal)
          .then((r) => r.results)
          .catch(() => [])
      : []
  const fresh = found.filter((f) => !mine.some((m) => m.id === f.id))
  const toOption = (f: FoodItem): Option => ({
    source: SOURCE_LABELS[f.source],
    name: f.name,
    per100: f.per100,
    foodId: f.id,
    shopUrl: f.shopUrl,
  })
  // найсхожіший — першим; за рівності лишається порядок пошуку (Сільпо перед Novus)
  const fits = item.branded
    ? []
    : fresh.filter((f) => fitsGeneric(f, item)).sort((a, b) => gap(a, item) - gap(b, item)).slice(0, 3)
  const catalog = fresh.filter((f) => !fits.includes(f)).slice(0, 4).map(toOption)
  const estimate: Option = { source: 'орієнтовно', name: item.name, per100: item.per100 }
  return {
    key,
    item,
    grams: String(item.grams),
    options: [
      ...mine.map((f) => ({ source: SOURCE_LABELS.own, name: f.name, per100: f.per100, foodId: f.id, shopUrl: f.shopUrl })),
      ...(item.branded ? [...catalog, estimate] : [...fits.map(toOption), estimate, ...catalog]),
    ],
    selected: 0,
  }
}

const validGrams = (v: string) => {
  const g = parseNum(v)
  return g !== null && g >= LIMITS.grams.min && g <= LIMITS.grams.max ? g : null
}

function micError(err: unknown): string {
  if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
    return 'Немає доступу до мікрофона — дозволь його для цього сайту в налаштуваннях.'
  }
  if (err instanceof DOMException) return `Не вдалося записати голос (${err.name}).`
  return labelError(err)
}

/** «Продиктувати»: запис → Gemini → список, який можна поправити → «Додати все». */
export function VoiceStep({ meal, onDone }: { meal: MealType; onDone: () => void }) {
  const date = useUiStore((s) => s.selectedDate)
  const [state, setState] = useState<State>({ s: 'idle' })
  const [seconds, setSeconds] = useState(0)
  const recording = useRef<Recording | null>(null)
  const request = useRef<AbortController | null>(null)
  const alive = useRef(true)

  // пішли з екрана — вимикаємо мікрофон і скасовуємо запит
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      recording.current?.cancel()
      request.current?.abort()
    }
  }, [])

  const start = async () => {
    haptic()
    try {
      const rec = await startRecording()
      if (!alive.current || recording.current) return rec.cancel()
      recording.current = rec
      setSeconds(0)
      setState({ s: 'recording' })
    } catch (err) {
      if (alive.current) setState({ s: 'idle', error: micError(err) })
    }
  }

  const finish = async () => {
    const rec = recording.current
    if (!rec) return
    recording.current = null
    haptic()
    setState({ s: 'busy' })
    const ctrl = new AbortController()
    request.current = ctrl
    try {
      const audio = await toWavBase64(await rec.stop())
      const { voice } = await api.readVoice(audio, ctrl.signal)
      const rows = await Promise.all(voice.items.map((item, i) => toRow(item, i, ctrl.signal)))
      if (ctrl.signal.aborted) return
      setState(
        rows.length
          ? { s: 'review', heard: voice.heard, rows }
          : { s: 'idle', error: 'Не почув продуктів — спробуй ще раз, ближче до мікрофона.' },
      )
    } catch (err) {
      if (!ctrl.signal.aborted) setState({ s: 'idle', error: micError(err) })
    }
  }

  const tick = useEffectEvent(() => {
    setSeconds((n) => n + 1)
    if (seconds + 1 >= MAX_SECONDS) void finish()
  })
  useEffect(() => {
    if (state.s !== 'recording') return
    const timer = setInterval(() => tick(), 1000)
    return () => clearInterval(timer)
  }, [state.s])

  if (state.s !== 'review') {
    const busy = state.s === 'busy'
    const active = state.s === 'recording'
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center">
        <button
          type="button"
          disabled={busy}
          aria-label={active ? 'Зупинити запис' : 'Почати запис'}
          onClick={() => void (active ? finish() : start())}
          className={`flex size-28 items-center justify-center rounded-full text-white transition active:scale-95 ${active ? 'animate-pulse bg-warning' : 'bg-primary'}`}
        >
          {busy ? <LoaderCircle className="size-12 animate-spin" /> : active ? <Square className="size-10" /> : <Mic className="size-12" />}
        </button>
        <p className="font-bold">
          {busy ? 'Gemini слухає…' : active ? `Говоріть · 0:${String(seconds).padStart(2, '0')}` : 'Натисніть і говоріть'}
        </p>
        <p className="max-w-72 text-sm text-muted">
          {busy
            ? 'Займає до пів хвилини.'
            : active
              ? 'Натисніть ще раз, коли закінчите.'
              : 'Наприклад: «гречка 150 грам, два яйця, йогурт Галичина персик».'}
        </p>
        {state.s === 'idle' && state.error && (
          <p className="rounded-2xl bg-warning/10 px-3 py-2 text-sm text-warning">{state.error}</p>
        )}
      </div>
    )
  }

  const { rows, heard } = state
  const update = (key: number, patch: Partial<Row>) =>
    setState({ s: 'review', heard, rows: rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) })
  const remove = (key: number) => {
    const rest = rows.filter((r) => r.key !== key)
    setState(rest.length ? { s: 'review', heard, rows: rest } : { s: 'idle' })
  }

  const chosen = rows.map((r) => ({ option: r.options[r.selected]!, grams: validGrams(r.grams) }))
  const valid = chosen.every((c) => c.grams !== null)
  const total = chosen.reduce((sum, c) => sum + (c.grams === null ? 0 : scale(c.option.per100, c.grams).kcal), 0)

  const save = () => {
    const items = chosen.flatMap(({ option, grams }) =>
      grams === null
        ? []
        : [
            {
              draft: { mode: 'weight' as const, date, meal, name: option.name, grams, per100: option.per100, shopUrl: option.shopUrl },
              foodId: option.foodId,
            },
          ],
    )
    haptic()
    void addEntries(items).catch(() => {})
    onDone()
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      {heard && <p className="px-1 text-sm text-muted">Почув: «{heard}»</p>}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const option = row.options[row.selected]!
          const g = validGrams(row.grams)
          return (
            <li key={row.key} className="card flex flex-col gap-2 rounded-2xl p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">{option.name}</p>
                  <p className="text-xs text-muted">
                    {row.item.amountSaid ? `Сказано: ${row.item.amount}` : 'Вагу не названо — перевірте'} · {option.source}
                  </p>
                </div>
                <button type="button" aria-label={`Прибрати «${option.name}»`} onClick={() => remove(row.key)} className="p-1 text-muted">
                  <X className="size-5" />
                </button>
              </div>
              {row.options.length > 1 && (
                <select
                  aria-label="Варіант продукту"
                  value={row.selected}
                  onChange={(e) => update(row.key, { selected: Number(e.target.value) })}
                  className="h-11 w-full rounded-xl border border-line bg-elevated px-2 text-base"
                >
                  {row.options.map((o, i) => (
                    <option key={i} value={i}>
                      {o.source}: {o.name} ({kcal(o.per100.kcal)} ккал)
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Грами"
                  value={row.grams}
                  onChange={(e) => update(row.key, { grams: e.target.value })}
                  className="h-11 w-24 rounded-xl border border-line bg-elevated px-3 text-base outline-none focus:border-primary"
                />
                <span className="text-sm text-muted">г</span>
                <span className="ml-auto text-sm font-bold">{g === null ? '—' : `${kcal(scale(option.per100, g).kcal)} ккал`}</span>
              </div>
            </li>
          )
        })}
      </ul>
      <SheetFooter>
        <Button variant="ghost" onClick={() => setState({ s: 'idle' })} className="px-3 text-sm whitespace-nowrap">
          <RotateCcw className="size-4" /> Ще раз
        </Button>
        <Button onClick={save} disabled={!valid} className="flex-1">
          Додати все · {kcal(total)} ккал
        </Button>
      </SheetFooter>
    </div>
  )
}
