import { Images, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { LIMITS, type FoodItem, type MealType } from '@shared/model.js'
import { api, type ShotItem } from '@/data/api'
import { filterFoods } from '@/data/search'
import { useDataStore } from '@/data/store'
import { compressPhoto, labelError } from '@/lib/labelPhoto'
import { ReviewList } from './ReviewList'
import { gap, stem, toOption, words, type Option, type Row } from './review'

/** Скільки зображень беремо за раз (довгий кошик — кілька скріншотів). */
const MAX_SHOTS = 4

/** Вибір із галереї: без capture iPhone пропонує «Медіатеку», а не лише камеру. */
export function GalleryPicker({
  onFiles,
  className,
  children,
}: {
  onFiles: (files: File[]) => void
  className: string
  children: ReactNode
}) {
  return (
    <label className={`cursor-pointer ${className}`}>
      {children}
      <input
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []).slice(0, MAX_SHOTS)
          e.target.value = '' // те саме зображення ще раз — теж спрацює
          if (files.length) onFiles(files)
        }}
      />
    </label>
  )
}

const percent = (s: string) => /(\d+(?:[.,]\d+)?)\s*%/.exec(s)?.[1]?.replace(',', '.')

/** Корінь для порівняння назв: коротший, ніж для пошуку, щоб «ванільний» збігся з «ванілі». */
const root = (w: string) => (w.length > 5 ? w.slice(0, 5) : stem(w))

/** Частка слів із назви на зображенні, які є в назві товару (0…1); інша жирність — штраф. */
function likeness(f: FoodItem, name: string): number {
  const want = [...new Set(words(name).filter((w) => w.length > 2).map(root))]
  if (!want.length) return 0
  const have = words(f.name)
  const share = want.filter((s) => have.some((w) => w.startsWith(s))).length / want.length
  const a = percent(name)
  const b = percent(f.name)
  return a && b && a !== b ? share - 0.3 : share
}

/**
 * Варіанти для товару із зображення. Якщо на ньому є харчова цінність — вона перша. Інакше той самий
 * товар із моїх страв чи каталогу (за назвою), а коли такого немає — типові значення від Gemini.
 */
async function toRow(item: ShotItem, key: number, signal: AbortSignal): Promise<Row> {
  const mine = filterFoods(useDataStore.getState().foods, item.query).slice(0, 3)
  const found =
    item.query.length >= LIMITS.searchQuery.min
      ? await api
          .search(item.query, signal)
          .then((r) => r.results)
          .catch(() => [])
      : []
  const fresh = found.filter((f) => !mine.some((m) => m.id === f.id))
  const same = (list: FoodItem[]) =>
    list
      .map((f) => ({ f, score: likeness(f, item.name) }))
      .filter((x) => x.score >= 0.6)
      .sort((a, b) => b.score - a.score || gap(a.f, item) - gap(b.f, item))
      .map((x) => x.f)
  const sameMine = same(mine)
  const sameShop = same(fresh).slice(0, 3)
  const matched = [...sameMine, ...sameShop]
  const rest = [...mine, ...fresh].filter((f) => !matched.includes(f)).slice(0, 4)
  const screen: Option = {
    source: 'зі скріншота',
    name: item.name,
    per100: item.per100,
    shopUrl: matched.find((f) => f.shopUrl)?.shopUrl,
  }
  const estimate: Option = { source: 'орієнтовно', name: item.name, per100: item.per100 }
  return {
    key,
    item,
    grams: String(item.grams),
    options: item.fromScreen
      ? [screen, ...[...matched, ...rest].map(toOption)]
      : [...matched.map(toOption), estimate, ...rest.map(toOption)],
    selected: 0,
    on: true,
  }
}

type State = { s: 'busy' } | { s: 'error'; error: string } | { s: 'review'; rows: Row[] }

/** «З галереї»: скріншот кошика чи товару → Gemini → список, з якого вибираєш, що додати. */
export function ShotStep({ files, meal, onDone }: { files: File[]; meal: MealType; onDone: () => void }) {
  // «Інші фото» — новий зчитувач (key): свій запит, без скидання стану в ефекті
  const [picked, setPicked] = useState({ files, n: 0 })
  return (
    <ShotReader
      key={picked.n}
      files={picked.files}
      meal={meal}
      onDone={onDone}
      onAgain={(next) => setPicked((p) => ({ files: next, n: p.n + 1 }))}
    />
  )
}

function ShotReader({
  files,
  meal,
  onDone,
  onAgain,
}: {
  files: File[]
  meal: MealType
  onDone: () => void
  onAgain: (files: File[]) => void
}) {
  const [state, setState] = useState<State>({ s: 'busy' })

  useEffect(() => {
    const ctrl = new AbortController()
    const read = async () => {
      const images = await Promise.all(files.map((f) => compressPhoto(f)))
      const { shot } = await api.readShot(
        images.map((i) => i.data),
        ctrl.signal,
      )
      return Promise.all(shot.items.map((item, i) => toRow(item, i, ctrl.signal)))
    }
    read()
      .then((rows) => {
        if (ctrl.signal.aborted) return
        setState(rows.length ? { s: 'review', rows } : { s: 'error', error: 'Не бачу продуктів на зображенні — вибери інше.' })
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) setState({ s: 'error', error: labelError(err) })
      })
    return () => ctrl.abort()
  }, [files])

  const again = (
    <GalleryPicker
      onFiles={onAgain}
      className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-elevated px-4 text-sm font-bold"
    >
      <Images className="size-5" /> Інші зображення
    </GalleryPicker>
  )

  if (state.s === 'review') {
    return <Review rows={state.rows} onRows={(rows) => setState({ s: 'review', rows })} meal={meal} onDone={onDone} onAgain={onAgain} />
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex gap-2">
        {files.map((file, i) => (
          <Thumb key={i} file={file} />
        ))}
      </div>
      {state.s === 'error' ? (
        <>
          <p className="rounded-2xl bg-warning/10 px-3 py-2 text-sm text-warning">{state.error}</p>
          {again}
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted">
          <LoaderCircle className="size-5 animate-spin" /> Gemini читає зображення… Займає до пів хвилини.
        </p>
      )}
    </div>
  )
}

/** Список плюс прихований вибір інших зображень за кнопкою «Інші». */
function Review({
  rows,
  onRows,
  meal,
  onDone,
  onAgain,
}: {
  rows: Row[]
  onRows: (rows: Row[]) => void
  meal: MealType
  onDone: () => void
  onAgain: (files: File[]) => void
}) {
  const [input, setInput] = useState<HTMLInputElement | null>(null)
  return (
    <>
      <ReviewList
        rows={rows}
        onRows={onRows}
        meal={meal}
        onDone={onDone}
        onAgain={() => input?.click()}
        againLabel="Інші"
        note={`Знайшов продуктів: ${rows.length}. Перевірте грами — скільки з’їли.`}
        amountText={(row) => (row.item.amountSaid && row.item.amount ? row.item.amount : 'Вагу не видно — перевірте')}
        selectable
      />
      <input
        ref={setInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const next = Array.from(e.target.files ?? []).slice(0, MAX_SHOTS)
          e.target.value = ''
          if (next.length) onAgain(next)
        }}
      />
    </>
  )
}

function Thumb({ file }: { file: File }) {
  // адреса фото живе рівно стільки, скільки сама картинка
  const show = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return
      const url = URL.createObjectURL(file)
      img.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file],
  )
  return <img ref={show} alt="Вибране зображення" className="h-48 min-w-0 flex-1 rounded-2xl bg-black object-contain" />
}
