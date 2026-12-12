import { useEffect, useState } from 'react'
import { ApiError, NetworkError, api, type LabelReading } from '@/data/api'

/**
 * Фото етикетки для Gemini: стискаємо на телефоні до ~1600 px JPEG — дрібний шрифт таблиці
 * ще читається, а запит важить кілька сотень КБ замість кількох МБ (і вкладається в ліміт Vercel).
 * Орієнтацію беремо з EXIF (фото з камери iPhone часто «лежить на боці» без цього).
 */
const MAX_SIDE = 1600
const QUALITY = 0.85

/** Скільки зображень беремо з галереї за раз (довгий кошик — кілька скріншотів). */
export const MAX_SHOTS = 4

/** Скріншот чи знімок: скріншоти iPhone — PNG і витягнуті (понад 2:1), фото з камери — 4:3 чи 16:9. */
export async function isScreenshot(file: Blob): Promise<boolean> {
  if (file.type === 'image/png') return true
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) return false
  const ratio = bitmap.height / bitmap.width
  bitmap.close()
  return ratio > 1.9
}

/** Фото не вдалося обробити на телефоні (ще до запиту на сервер). */
export class PhotoError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'PhotoError'
  }
}

export async function compressPhoto(file: Blob): Promise<{ data: string; mimeType: 'image/jpeg' }> {
  try {
    return await compress(file)
  } catch (err) {
    throw new PhotoError(err instanceof Error ? err.message || err.name : 'unknown')
  }
}

async function compress(file: Blob): Promise<{ data: string; mimeType: 'image/jpeg' }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file))
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode_failed'))), 'image/jpeg', QUALITY),
  )
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'))
    reader.readAsDataURL(blob)
  })
  return { data: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType: 'image/jpeg' }
}

/** Фото → що прочитав Gemini. Помилки — зрозумілим текстом (labelError). */
export async function readLabelPhoto(file: Blob, signal?: AbortSignal): Promise<LabelReading> {
  const { data, mimeType } = await compressPhoto(file)
  return (await api.readLabel(data, mimeType, signal)).label
}

/** Зрозумілий текст помилки + технічний код у дужках (щоб було видно причину, а не лише «не вдалося»). */
export function labelError(err: unknown): string {
  if (err instanceof PhotoError) return `Не вдалося обробити фото на телефоні — спробуй ще раз (${err.message}).`
  if (err instanceof NetworkError) return 'Немає зв’язку з сервером або він довго не відповідав — спробуй ще раз.'
  if (err instanceof ApiError) {
    if (err.message === 'ai_daily_limit') return 'Ліміт запитів до AI на сьогодні вичерпано — введи вручну.'
    if (err.message === 'ai_rate_limited') return 'Безкоштовний ліміт Google вичерпано — спробуй за хвилину, а якщо не вийде, після 10:00.'
    if (err.message === 'ai_not_configured') return 'AI не налаштовано на сервері: немає GEMINI_API_KEY (додай у Vercel і передеплой).'
    if (err.message === 'image_too_large') return 'Фото завелике — спробуй ще раз.'
    if (err.message === 'ai_unavailable') return `Google не відповів на запит (ai_unavailable, ${err.status}) — подробиці в логах Vercel.`
    if (err.message === 'ai_bad_response') return 'Gemini відповів не так, як очікувалось (ai_bad_response) — спробуй ще раз.'
    return `Не вдалося прочитати фото (${err.message}, ${err.status}).`
  }
  return `Не вдалося прочитати фото (${err instanceof Error ? err.message : 'unknown'}).`
}

let configured: Promise<boolean> | null = null

/**
 * Чи є на сервері ключ Gemini: true / false, null — ще не знаємо. Питаємо раз за сесію.
 * Кнопку фото показуємо завжди: без ключа вона підказує, як увімкнути.
 */
export function useAiConfigured(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    configured ??= api
      .aiStatus()
      .then((r) => r.configured)
      .catch(() => {
        configured = null // без мережі — спитаємо наступного разу
        return false
      })
    void configured.then((v) => alive && setOk(v))
    return () => {
      alive = false
    }
  }, [])
  return ok
}
