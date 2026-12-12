import { AnimatePresence, motion } from 'framer-motion'
import { ChevronLeft } from 'lucide-react'
import { useState } from 'react'
import { MEAL_LABELS, MEAL_TYPES, type FoodItem, type MealType } from '@shared/model.js'
import type { LabelReading } from '@/data/api'
import { Segmented } from '@/components/ui/Segmented'
import { haptic } from '@/lib/haptics'
import { FoodEditor } from '../foods/FoodEditor'
import { ManualStep } from './ManualStep'
import { LabelStep } from './LabelPhoto'
import { MatchStep } from './MatchStep'
import { PortionStep } from './PortionStep'
import { ScanStep } from './ScanStep'
import { ShotStep } from './ShotStep'
import { SearchStep } from './SearchStep'
import { VoiceStep } from './VoiceStep'
import { YesterdayStep } from './YesterdayStep'

type Step =
  | { type: 'search' }
  | { type: 'portion'; item: FoodItem }
  | { type: 'editFood'; item: FoodItem }
  | { type: 'manual'; barcode?: string; prefill?: LabelReading }
  | { type: 'scan' }
  | { type: 'label'; file: File }
  | { type: 'match'; label: LabelReading }
  | { type: 'yesterday' }
  | { type: 'voice' }
  | { type: 'shot'; files: File[] }

const MEAL_OPTIONS = MEAL_TYPES.map((m) => ({ value: m, label: MEAL_LABELS[m] }))

/** Крок виїжджає справа, коли йдемо вперед, і зліва — коли повертаємось до пошуку. */
const slide = {
  enter: (dir: number) => ({ x: dir * 28, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir * -28, opacity: 0 }),
}

/**
 * Додавання їжі: спершу пошук (мої страви + публічний: Сільпо, Zakaz.ua, Open Food Facts),
 * далі порція. Якщо нічого не знайшли — вручну або швидкий запис.
 * «З учора» — швидко скопіювати страви з учорашнього раціону.
 */
export function AddFoodSheet({ initialMeal, onDone }: { initialMeal: MealType; onDone: () => void }) {
  const [meal, setMeal] = useState<MealType>(initialMeal)
  const [step, setStepState] = useState<Step>({ type: 'search' })
  const [dir, setDir] = useState(1)
  const [query, setQuery] = useState('') // лишається при поверненні «Назад»

  const go = (next: Step) => {
    setDir(next.type === 'search' ? -1 : 1)
    setStepState(next)
  }
  /** Товар упізнано з фото упаковки — показуємо найсхожіший; той самий запит лишаємо для пошуку. */
  const showMatch = (label: LabelReading) => {
    setQuery(label.query)
    go({ type: 'match', label })
  }
  const pickMeal = (m: MealType) => {
    haptic()
    setMeal(m)
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      <Segmented label="Прийом їжі" value={meal} options={MEAL_OPTIONS} onChange={pickMeal} />

      <AnimatePresence initial={false}>
        {step.type !== 'search' && (
          <motion.button
            type="button"
            onClick={() => go({ type: 'search' })}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 40 }}
            exit={{ opacity: 0, height: 0 }}
            className="-my-1 flex items-center gap-1 self-start overflow-hidden pr-3 text-sm font-medium text-primary"
          >
            <ChevronLeft className="size-4" /> До пошуку
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div
          key={step.type}
          custom={dir}
          variants={slide}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="flex flex-1 flex-col"
        >
          {step.type === 'search' && (
            <SearchStep
              query={query}
              onQuery={setQuery}
              onPick={(item) => go({ type: 'portion', item })}
              onManual={() => go({ type: 'manual' })}
              onScan={() => go({ type: 'scan' })}
              onPhoto={(file) => go({ type: 'label', file })}
              onYesterday={() => go({ type: 'yesterday' })}
              onVoice={() => go({ type: 'voice' })}
              onShots={(files) => go({ type: 'shot', files })}
            />
          )}
          {step.type === 'portion' && (
            <PortionStep
              item={step.item}
              meal={meal}
              onDone={onDone}
              onEditFood={(item) => go({ type: 'editFood', item })}
            />
          )}
          {step.type === 'editFood' && (
            <FoodEditor
              food={step.item}
              onSaved={(item) => go({ type: 'portion', item })}
              onDeleted={() => go({ type: 'search' })}
            />
          )}
          {step.type === 'manual' && (
            <ManualStep
              meal={meal}
              initialName={step.barcode || step.prefill ? '' : query.trim()}
              barcode={step.barcode}
              prefill={step.prefill}
              onProduct={showMatch}
              onDone={onDone}
            />
          )}
          {step.type === 'label' && (
            <LabelStep
              file={step.file}
              onRead={(prefill) => go({ type: 'manual', prefill })}
              onProduct={showMatch}
              onManual={() => go({ type: 'manual' })}
            />
          )}
          {step.type === 'match' && (
            <MatchStep label={step.label} meal={meal} onDone={onDone} onSearch={() => go({ type: 'search' })} />
          )}
          {step.type === 'scan' && (
            <ScanStep
              onFound={(item) => go({ type: 'portion', item })}
              onNotFound={(barcode) => go({ type: 'manual', barcode })}
            />
          )}
          {step.type === 'yesterday' && <YesterdayStep meal={meal} onDone={onDone} />}
          {step.type === 'voice' && <VoiceStep meal={meal} onDone={onDone} />}
          {step.type === 'shot' && <ShotStep files={step.files} meal={meal} onDone={onDone} />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
