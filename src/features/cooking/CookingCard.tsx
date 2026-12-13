import { motion } from 'framer-motion'
import { ChevronRight, CookingPot } from 'lucide-react'
import { useUiStore } from '@/store/ui'
import { useCookingList } from '../add/cooked'

const fmt = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',')

/** Плашка «Мої варки» на головній: коефіцієнти круп і недозаповнені варки. Тап — шторка. */
export function CookingCard() {
  const list = useCookingList()
  const openModal = useUiStore((s) => s.openModal)
  const pending = list.filter((i) => i.batch && (!i.batch.dry || !i.batch.cooked))

  return (
    <motion.div data-main-card whileTap={{ scale: 0.985 }} className="card relative flex flex-col gap-3 rounded-3xl p-5">
      <button
        type="button"
        onClick={() => openModal({ type: 'cooking' })}
        aria-label={`Мої варки: коефіцієнти круп, ${list.length}. Відкрити й редагувати`}
        className="absolute inset-0 rounded-3xl"
      />
      <header className="pointer-events-none flex items-center gap-2">
        <CookingPot className="size-5 text-primary" strokeWidth={1.8} />
        <h2 className="flex-1 text-base font-bold">Мої варки</h2>
        {list.length > 0 && <span className="text-[11px] text-muted">{list.length}</span>}
        <ChevronRight className="size-4 text-muted" />
      </header>
      {pending.length > 0 && (
        <p className="pointer-events-none truncate text-sm text-warning">
          {pending.map((i) => i.name).join(', ')}: {pending[0]?.batch?.dry ? 'впиши вагу готової' : 'впиши суху масу'}
        </p>
      )}
      <p className="pointer-events-none truncate text-sm text-muted">
        {list.some((i) => i.coef)
          ? list
              .filter((i) => i.coef)
              .slice(0, 4)
              .map((i) => `${i.name} ${fmt(i.coef!.coef)}`)
              .join(' · ')
          : 'Коефіцієнт вареної крупи: скільки зварив сухої і скільки вийшло готової'}
      </p>
    </motion.div>
  )
}
