import { Camera, ChevronRight, Globe, History, Images, LoaderCircle,Mic, PencilLine, RotateCcw, ScanBarcode, Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LIMITS, type FoodItem } from '@shared/model.js'
import { api, type Dish } from '@/data/api'
import { Button } from '@/components/ui/Button'
import { SheetFooter } from '@/components/ui/Modal'
import { filterFoods, usePublicSearch } from '@/data/search'
import { loadDay, useDataStore, useDay, useFoods } from '@/data/store'
import { addDays } from '@/lib/date'
import { cn } from '@/lib/cn'
import { labelError } from '@/lib/labelPhoto'
import { useUiStore } from '@/store/ui'
import { FatSecretCredit } from './FatSecretCredit'
import { FoodRow } from './FoodRow'
import { LabelPhotoButton } from './LabelPhoto'
import { dishSource } from './review'
import { GalleryPicker } from './ShotStep'

interface SearchStepProps {
  query: string
  onQuery: (q: string) => void
  onPick: (item: FoodItem) => void
  onManual: () => void
  onScan: () => void
  /** Фото етикетки → Gemini заповнить калорії й БЖВ (без ключа на сервері кнопка підкаже, як увімкнути) */
  onPhoto: (file: File) => void
  onYesterday: () => void
  /** Продиктувати кілька продуктів голосом */
  onVoice: () => void
  /** Скріншоти кошика чи товару, фото з галереї */
  onShots: (files: File[]) => void
}

type Sort = 'recent' | 'frequent' | 'all'
const SORTS: { value: Sort; label: string }[] = [
  { value: 'recent', label: 'Нещодавні' },
  { value: 'frequent', label: 'Часті' },
  { value: 'all', label: 'Усі' },
]
/** Скільки страв показувати в «Нещодавні» / «Часті». */
const TOP = 15

export function SearchStep({ query, onQuery, onPick, onManual, onScan, onPhoto, onYesterday, onVoice, onShots }: SearchStepProps) {
  const foods = useFoods()
  const foodsLoaded = useDataStore((s) => s.foodsLoaded)
  const usage = useDataStore((s) => s.foodUsage)
  const [sort, setSort] = useState<Sort>('recent')
  const savedIds = new Set(foods.map((f) => f.id))
  const used = foods.filter((f) => usage[f.id])
  // з пошуковим запитом — шукаємо серед усіх; без запиту — нещодавні / часті / усі
  const mine = query.trim()
    ? filterFoods(foods, query).slice(0, 30)
    : sort === 'recent'
      ? [...used].sort((a, b) => (usage[b.id]?.last ?? 0) - (usage[a.id]?.last ?? 0)).slice(0, TOP)
      : sort === 'frequent'
        ? [...used].sort((a, b) => (usage[b.id]?.n ?? 0) - (usage[a.id]?.n ?? 0)).slice(0, TOP)
        : foods
  const pub = usePublicSearch(query)
  const searching = query.trim().length >= LIMITS.searchQuery.min
  const openModal = useUiStore((s) => s.openModal)
  const yesterday = addDays(useUiStore((s) => s.selectedDate), -1)
  const yesterdayDay = useDay(yesterday)
  const yesterdayCount = yesterdayDay.entries.length
  // підтягуємо вчорашній день заздалегідь — щоб показати, скільки там страв
  useEffect(() => {
    if (!yesterdayDay.loaded) void loadDay(yesterday)
  }, [yesterdayDay.loaded, yesterday])

  return (
    <div className="flex flex-1 flex-col">
      <div className="sticky top-0 z-10 -mx-5 bg-card px-5 pb-3">
        <label className="flex h-[58px] items-center gap-2.5 rounded-[14px] border border-line bg-elevated px-3.5 focus-within:border-primary">
          <Search className="size-6 shrink-0 text-muted" />
          <input
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            aria-label="Пошук страви або продукту"
            placeholder="Страва чи продукт…"
            className="w-full min-w-0 bg-transparent text-[19px] outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" aria-label="Очистити" onClick={() => onQuery('')} className="p-1 text-muted">
              <X className="size-6" />
            </button>
          )}
          <LabelPhotoButton
            onFile={onPhoto}
            onShots={onShots}
            label="Сфотографувати або вибрати з галереї"
            className="flex size-[43px] shrink-0 items-center justify-center rounded-[10px] bg-primary/15 text-primary active:bg-primary/25"
          >
            <Camera className="size-6" />
          </LabelPhotoButton>
          <button
            type="button"
            aria-label="Сканувати штрихкод"
            onClick={onScan}
            className="-mr-2 flex size-[43px] shrink-0 items-center justify-center rounded-[10px] bg-primary/15 text-primary active:bg-primary/25"
          >
            <ScanBarcode className="size-6" />
          </button>
        </label>
      </div>

      {!query && (
        <button
          type="button"
          onClick={onVoice}
          className="mb-2 flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/10 px-3 py-2.5 text-left transition-colors active:bg-primary/20"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
            <Mic className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">Продиктувати</span>
            <span className="block text-xs text-muted">«Гречка 150 грам, два яйця» — одним махом</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-primary" />
        </button>
      )}

      {!query && (
        <GalleryPicker
          onFiles={onShots}
          className="mb-2 flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/10 px-3 py-2.5 text-left transition-colors active:bg-primary/20"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
            <Images className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">З галереї</span>
            <span className="block text-xs text-muted">Скріншот кошика чи товару із Сільпо, фото · до 4</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-primary" />
        </GalleryPicker>
      )}

      {/* Швидкий шлях: повторити вчорашнє (ховаємо, коли щось шукають) */}
      {!query && (
        <button
          type="button"
          onClick={onYesterday}
          className="mb-3 flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/10 px-3 py-2.5 text-left transition-colors active:bg-primary/20"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
            <History className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">Скопіювати з учора</span>
            <span className="block text-xs text-muted">
              {yesterdayCount > 0 ? `Учора записано страв: ${yesterdayCount}` : 'Швидко повторити вчорашній раціон'}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-primary" />
        </button>
      )}

      <Section
        title="Мої страви"
        count={foodsLoaded && query.trim() ? mine.length : undefined}
        action={
          foods.length > 0 ? (
            <button type="button" onClick={() => openModal({ type: 'foods' })} className="flex items-center gap-0.5 normal-case tracking-normal text-primary">
              Керувати <ChevronRight className="size-3.5" />
            </button>
          ) : undefined
        }
      >
        {!query.trim() && (
          <div role="radiogroup" aria-label="Порядок моїх страв" className="flex gap-1.5 px-1 pb-2">
            {SORTS.map((s) => (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={sort === s.value}
                onClick={() => setSort(s.value)}
                className={cn(
                  'h-8 rounded-full px-3 text-xs font-bold ring-1 ring-inset transition-colors',
                  sort === s.value ? 'bg-primary/15 text-primary ring-primary/40' : 'bg-white/[0.04] text-muted ring-white/[0.06]',
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
        {mine.length > 0 ? (
          <ul>
            {mine.map((f) => (
              <FoodRow key={f.id} item={f} onPick={onPick} />
            ))}
          </ul>
        ) : (
          <Hint>
            {!foodsLoaded
              ? 'Завантаження…'
              : query.trim()
                ? 'Нічого не знайдено'
                : 'Тут з’являться страви, які ви додаєте найчастіше'}
          </Hint>
        )}
      </Section>

      {searching && (
        <Section title="Публічний пошук" count={pub.status === 'done' ? pub.results.length : undefined}>
          <AiLookup key={query.trim().toLowerCase()} query={query.trim()} onPick={onPick} />
          {pub.status === 'loading' && (
            <Hint>
              <LoaderCircle className="size-4 animate-spin" /> Шукаємо…
            </Hint>
          )}
          {pub.status === 'error' && (
            <button type="button" onClick={pub.retry} className="flex items-center gap-2 px-2 py-3 text-sm text-warning">
              <RotateCcw className="size-4" /> Помилка пошуку · Повторити
            </button>
          )}
          {pub.status === 'done' &&
            (pub.results.length > 0 ? (
              <ul>
                {pub.results.map((item) => (
                  <FoodRow key={item.id} item={item} saved={savedIds.has(item.id)} onPick={onPick} />
                ))}
              </ul>
            ) : (
              <Hint>Нічого не знайдено</Hint>
            ))}
        </Section>
      )}

      <SheetFooter>
        <Button variant="ghost" onClick={onManual} className="flex-1 px-3 text-sm whitespace-nowrap">
          <PencilLine className="size-4" /> Ввести вручну
        </Button>
      </SheetFooter>
    </div>
  )
}

type Lookup = { s: 'idle' } | { s: 'busy' } | { s: 'done'; dish: Dish } | { s: 'error'; error: string }

/** Заклади (McDonald’s, Сінабон) у каталогах магазинів не живуть — кнопка просить ШІ знайти в інтернеті. */
function AiLookup({ query, onPick }: { query: string; onPick: (item: FoodItem) => void }) {
  const [state, setState] = useState<Lookup>({ s: 'idle' })
  const request = useRef<AbortController | null>(null)
  // новий запит — новий компонент (key), старий пошук скасовуємо
  useEffect(() => () => request.current?.abort(), [])

  const find = async () => {
    const ctrl = new AbortController()
    request.current = ctrl
    setState({ s: 'busy' })
    try {
      const dish = await api.findDish(query, ctrl.signal)
      if (!ctrl.signal.aborted) setState({ s: 'done', dish })
    } catch (err) {
      if (!ctrl.signal.aborted) setState({ s: 'error', error: labelError(err) })
    }
  }

  if (state.s === 'busy') {
    return (
      <Hint>
        <LoaderCircle className="size-4 animate-spin" /> ШІ шукає в інтернеті…
      </Hint>
    )
  }
  if (state.s === 'done' && state.dish.item) {
    return (
      <>
        <ul>
          <FoodRow item={state.dish.item} onPick={onPick} />
        </ul>
        <p className="px-2 pb-2 text-xs text-muted">
          Звідки: {dishSource(state.dish)}
          {state.dish.via !== 'memory' && state.dish.sourceUrl && (
            <>
              {' · '}
              <a href={state.dish.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline">
                перевірити
              </a>
            </>
          )}
        </p>
        {state.dish.via === 'fatsecret' && <FatSecretCredit />}
      </>
    )
  }
  return (
    <>
      {state.s === 'done' && <Hint>ШІ не знайшов такої страви</Hint>}
      {state.s === 'error' && <Hint>{state.error}</Hint>}
      <button type="button" onClick={() => void find()} className="mb-1 flex items-center gap-2 rounded-2xl px-2 py-2.5 text-left text-sm font-bold text-primary active:bg-elevated">
        <Globe className="size-5 shrink-0" /> Знайти в інтернеті (заклади, меню)
      </button>
    </>
  )
}

function Section({
  title,
  count,
  action,
  children,
}: {
  title: string
  count?: number | undefined
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col pb-2">
      <h3 className="flex items-baseline gap-2 px-2 pt-1 pb-1 text-xs font-bold tracking-wider text-muted uppercase">
        {title}
        {count !== undefined && <span className="font-normal">{count}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </h3>
      {children}
    </section>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted">{children}</p>
}
