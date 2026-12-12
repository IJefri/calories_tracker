import { LoaderCircle, Mic, Square } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { type FoodItem, type MealType } from '@shared/model.js'
import { api, type VoiceItem } from '@/data/api'
import { filterFoods } from '@/data/search'
import { useDataStore } from '@/data/store'
import { haptic } from '@/lib/haptics'
import { labelError } from '@/lib/labelPhoto'
import { MAX_SECONDS, startRecording, toWavBase64, type Recording } from '@/lib/voice'
import { ReviewList } from './ReviewList'
import { PREPARATION, findProducts, gap, hasAll, stem, toOption, words, type Option, type Row } from './review'

type State =
  | { s: 'idle'; error?: string }
  | { s: 'recording' }
  | { s: 'busy' }
  | { s: 'review'; heard: string; rows: Row[] }


/** Готові страви й перероблене: беремо, лише якщо саме це й назвали. */
const OTHER_FOOD = ['з', 'із', 'зі', 'боул', 'салат', 'копчен', 'сушен', 'чіпс', 'шоколадн']

/** Інша страва з тим самим словом у назві (боул, котлета «з …», копчене тощо). */
function isOtherFood(name: string[], query: string[]): boolean {
  // короткі слова («з») порівнюємо цілком, довші — як частину слова (сирокопчене, копчене)
  const has = (list: string[], m: string) => list.some((w) => (m.length > 3 ? w.includes(m) : w === m))
  return OTHER_FOOD.some((m) => has(name, m) && !has(query, m))
}

/**
 * Чим більше, тим ближча назва до сказаного: той самий вид продукту — вище, а марка (слово з великої
 * літери) важить утричі більше за смак, щоб замість неї не підставився чужий товар.
 */
function closeness(f: FoodItem, item: VoiceItem): number {
  const name = words(f.name)
  const query = words(item.query).filter((w) => w.length > 1 && !PREPARATION.test(w))
  const capital = item.name.split(/\s+/).slice(1).filter((w) => /^[«"]?\p{Lu}/u.test(w))
  const brands = new Set(words(capital.join(' ')))
  let got = 0
  let total = 0
  for (const w of query) {
    const weight = brands.has(w) ? 3 : 1
    total += weight
    if (name.some((n) => n.startsWith(stem(w)))) got += weight
  }
  const main = query[0]
  const sameKind = main !== undefined && name.slice(0, 3).some((n) => n.startsWith(stem(main))) && !isOtherFood(name, query)
  return (total ? got / total : 0) + (sameKind ? 1 : 0)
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
  if (isOtherFood(name, query)) return false
  const close = (a: number, b: number, min: number) => Math.abs(a - b) <= Math.max(b * 0.35, min)
  const p = f.per100
  const q = item.per100
  return (
    close(p.kcal, q.kcal, 20) && close(p.protein, q.protein, 4) && close(p.fat, q.fat, 4) && close(p.carbs, q.carbs, 5)
  )
}

/**
 * Варіанти для продукту: спершу мої страви. Далі, якщо названо марку, — лише саме цей товар із каталогів;
 * якщо ні — схожий товар із Сільпо чи Novus. Коли такого немає — типові значення від Gemini з тією назвою,
 * яку сказали: чужий товар наперед не ставимо, він лишається серед інших варіантів.
 */
async function toRow(item: VoiceItem, key: number, signal: AbortSignal): Promise<Row> {
  const mine = filterFoods(useDataStore.getState().foods, item.query).slice(0, 3)
  const found = await findProducts(item.query, signal)
  const fresh = found.filter((f) => !mine.some((m) => m.id === f.id))
  // найсхожіший — першим; за рівності лишається порядок пошуку (Сільпо перед Novus)
  const fits = item.branded
    ? []
    : fresh.filter((f) => fitsGeneric(f, item)).sort((a, b) => gap(a, item) - gap(b, item)).slice(0, 3)
  const ranked = fresh.filter((f) => !fits.includes(f)).sort((a, b) => closeness(b, item) - closeness(a, item))
  const named = item.branded ? ranked.filter((f) => hasAll(f, item.query)).slice(0, 3) : []
  const first = (item.branded ? named : fits).map(toOption)
  const others = ranked.filter((f) => !named.includes(f)).slice(0, 6).map(toOption)
  const estimate: Option = { source: 'орієнтовно', name: item.name, per100: item.per100 }
  return {
    key,
    item,
    grams: String(item.grams),
    options: [
      ...mine.map(toOption),
      ...first,
      estimate,
      ...others,
    ],
    selected: 0,
    on: true,
  }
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
  return (
    <ReviewList
      rows={rows}
      onRows={(next) => setState({ s: 'review', heard, rows: next })}
      meal={meal}
      onDone={onDone}
      onAgain={() => setState({ s: 'idle' })}
      againLabel="Ще раз"
      {...(heard ? { note: `Почув: «${heard}»` } : {})}
      amountText={(row) => (row.item.amountSaid ? `Сказано: ${row.item.amount}` : 'Вагу не названо — перевірте')}
    />
  )
}
