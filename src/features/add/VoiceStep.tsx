import { LoaderCircle, Mic, Square } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { dryFromCooked, garnishState, isDryGarnish } from '@shared/cooked.js'
import { nutritionGap, rank, similarNutrition, words } from '@shared/match.js'
import { type FoodItem, type MealType } from '@shared/model.js'
import { api, type VoiceItem } from '@/data/api'
import { filterFoods } from '@/data/search'
import { useDataStore } from '@/data/store'
import { haptic } from '@/lib/haptics'
import { labelError } from '@/lib/labelPhoto'
import { MAX_SECONDS, startRecording, toWavBase64, type Recording } from '@/lib/voice'
import { ReviewList } from './ReviewList'
import { coefDate, findSavedCoef } from './cooked'
import { dishSource, findProducts, toOption, type Option, type Row } from './review'

type State =
  | { s: 'idle'; error?: string }
  | { s: 'recording' }
  | { s: 'busy' }
  | { s: 'review'; heard: string; rows: Row[] }


/**
 * Варіанти для продукту: спершу мої страви. Далі першими — лише саме те, що назвали (shared/match.js).
 * Без марки («гречка», «банан») ще й калорії та БЖВ мають бути близькі до типових (для вареної гречки
 * суха крупа дала б утричі більше), а довідник простих продуктів — попереду магазинних. Коли такого
 * немає — типові значення від Gemini з тією назвою, яку сказали; схожі лишаються нижче.
 * Страву закладу (чи марку, якої немає в каталогах) шукає ШІ в інтернеті — вона тоді перша.
 */
async function toRow(item: VoiceItem, key: number, signal: AbortSignal): Promise<Row> {
  const mine = filterFoods(useDataStore.getState().foods, item.query).slice(0, 3)
  const found = await findProducts(item.query, signal)
  const ranked = rank(
    found.filter((f) => !mine.some((m) => m.id === f.id)),
    item.query,
  )
  const good = ranked.filter((r) => r.exact && (item.branded || similarNutrition(r.item.per100, item.per100)))
  if (!item.branded) {
    good.sort(
      (a, b) =>
        Number(b.item.source === 'basic') - Number(a.item.source === 'basic') ||
        nutritionGap(a.item.per100, item.per100) - nutritionGap(b.item.per100, item.per100),
    )
  }
  // у закладі магазинний товар із тією ж назвою — не те, що з'їли
  const first: FoodItem[] = item.place ? [] : good.slice(0, 3).map((r) => r.item)
  const lookup = !mine.length && (item.place || (item.branded && !first.length)) ? await findDish(item, signal) : null
  const dish = typeof lookup === 'object' ? lookup : null
  // шукали й не знайшли — кажемо це, а не мовчки лишаємо оцінку
  const missed = typeof lookup === 'string' ? ` · ${lookup}` : ''
  // для закладу з магазинних лишаємо тільки те, де є його назва
  const place = words(item.place)
  const others = ranked
    .filter((r) => place.every((w) => words(`${r.item.name} ${r.item.brand ?? ''}`).includes(w)))
    .map((r) => r.item)
    .filter((f) => !first.includes(f))
    // українські магазини — попереду закордонних позицій Open Food Facts
    .sort((a, b) => Number(a.source === 'off') - Number(b.source === 'off'))
  const estimate: Option = { source: `оцінка ШІ з голосу, без джерела${missed}`, name: item.name, per100: item.per100 }
  const row: Row = {
    key,
    item,
    // вагу не назвали — беремо порцію закладу
    grams: String((!item.amountSaid && dish?.portion) || item.grams),
    options: [...mine.map(toOption), ...(dish ? [dish.option] : []), ...first.map(toOption), estimate, ...others.slice(0, 8).map(toOption)],
    selected: 0,
    on: true,
  }
  return item.place ? row : withCoef(row, [...mine.map(toOption), ...ranked.map((r) => toOption(r.item))])
}

const fmt = (n: number) => String(n).replace('.', ',')

/**
 * Крупа з моїм коефіцієнтом. «Гречка суха 150 г» — пишемо 150 г сухої як є.
 * «Гречка варена 300 г» — ділимо на останній коефіцієнт і пишемо суху масу того сухого продукту,
 * з яким цей коефіцієнт задали. Коефіцієнта ще немає — лишаємо як було (варена, з калоріями готової).
 */
function withCoef(row: Row, found: Option[]): Row {
  const { item } = row
  const state = garnishState(item.name, item.per100.kcal)
  if (!state) return row
  const saved = findSavedCoef(item.name)
  // сухий продукт: той, з яким задали коефіцієнт, а як його не запам'ятали — сухий з того, що знайшли
  const dryOption: Option | undefined = saved?.per100
    ? {
        source: `Мій коефіцієнт${coefDate(saved) ? ` від ${coefDate(saved)}` : ''}`,
        name: saved.name,
        per100: saved.per100,
        ...(saved.foodId ? { foodId: saved.foodId } : {}),
        shopUrl: saved.shopUrl,
        link: saved.shopUrl,
      }
    : found.find((o) => isDryGarnish(o.name, o.per100.kcal) && (!saved || o.name.toLowerCase() === saved.name.toLowerCase())) ??
      found.find((o) => isDryGarnish(o.name, o.per100.kcal))
  const pickDry = (grams: number, note: string): Row => {
    if (!dryOption) return { ...row, note: 'сухого продукту не знайшов — перевірте' }
    const rest = row.options.filter((o) => !(o.name === dryOption.name && o.foodId === dryOption.foodId))
    return { ...row, grams: String(grams), options: [dryOption, ...rest], selected: 0, note }
  }
  if (state === 'dry') {
    // сказали суху масу — нічого не ділимо, лише ставимо сухий продукт першим
    const selected = row.options[row.selected]
    if (selected && isDryGarnish(selected.name, selected.per100.kcal) && !saved?.per100) return { ...row, note: 'суха маса' }
    return pickDry(item.grams, 'суха маса')
  }
  if (!saved) return { ...row, note: 'коефіцієнта ще немає — записую як варену' }
  if (!item.amountSaid) return row
  const dry = dryFromCooked(item.grams, saved.coef)
  const date = coefDate(saved)
  return pickDry(dry, `варена ${item.grams} г ÷ ${fmt(saved.coef)}${date ? ` (коеф від ${date})` : ''} = ${dry} г сухої`)
}
/** Варіант з інтернету, а коли його немає — чому (рядком). */
async function findDish({ name, place }: VoiceItem, signal: AbortSignal): Promise<{ option: Option; portion: number | null } | string> {
  const query = place && !name.toLowerCase().includes(place.toLowerCase()) ? `${place} ${name}` : name
  const dish = await api.findDish(query, signal).catch(() => null)
  if (!dish) return 'пошук в інтернеті не відповів'
  if (!dish.item) return 'в інтернеті не знайдено'
  const link = (dish.via !== 'memory' && dish.sourceUrl) || undefined
  return { option: { ...toOption(dish.item), source: dishSource(dish), link }, portion: dish.item.servingGrams }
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
      amountText={(row) =>
        (row.item.amountSaid ? `Сказано: ${row.item.amount}` : 'Вагу не названо — перевірте') + (row.note ? ` · ${row.note}` : '')
      }
    />
  )
}
