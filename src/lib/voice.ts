/**
 * Запис голосу для Gemini. Браузери пишуть у різних форматах (iPhone — mp4, Chrome — webm),
 * тож перед відправкою перекодовуємо в моно WAV 16 кГц: 30 с ≈ 1 МБ, вкладається в ліміт Vercel.
 */
const RATE = 16_000
export const MAX_SECONDS = 30

export interface Recording {
  stop: () => Promise<Blob>
  cancel: () => void
}

/**
 * sound.ts ставить аудіосесію 'ambient' (звуки не перебивають музику), а в такому режимі iPhone
 * не дає мікрофон (InvalidStateError). На час запису перемикаємо; повертає функцію «як було».
 */
function allowMicrophone(): () => void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  if (!session) return () => {}
  const before = session.type
  session.type = 'play-and-record'
  return () => {
    session.type = before
  }
}

export async function startRecording(): Promise<Recording> {
  const restore = allowMicrophone()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((err: unknown) => {
    restore()
    throw err
  })
  const release = () => {
    stream.getTracks().forEach((t) => t.stop())
    restore()
  }
  let recorder: MediaRecorder
  const chunks: Blob[] = []
  try {
    recorder = new MediaRecorder(stream)
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    recorder.start()
  } catch (err) {
    release()
    throw err
  }
  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release()
          resolve(new Blob(chunks, { type: recorder.mimeType }))
        }
        recorder.stop()
      }),
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    },
  }
}

export async function toWavBase64(blob: Blob): Promise<string> {
  const ctx = new AudioContext()
  let audio: AudioBuffer
  try {
    audio = await ctx.decodeAudioData(await blob.arrayBuffer())
  } finally {
    void ctx.close()
  }
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(Math.min(audio.duration, MAX_SECONDS) * RATE)), RATE)
  const source = offline.createBufferSource()
  source.buffer = audio
  source.connect(offline.destination)
  source.start()
  const samples = (await offline.startRendering()).getChannelData(0)
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'))
    reader.readAsDataURL(encodeWav(samples))
  })
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

/** PCM 16 біт моно з заголовком WAV. */
function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // моно
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return new Blob([view.buffer], { type: 'audio/wav' })
}
