// Озвучує фрази з voice-cases.mjs українською (Gemini TTS) → audio/<id>.wav, 16 кГц моно, як записує застосунок.
// node tts.mjs <tts-model>
import { HERE, join, mkdirSync, existsSync, writeFileSync, sleep } from './lib.mjs'
import { CASES } from './voice-cases.mjs'

const models = process.argv.slice(2); let mi = 0
const dir = join(HERE, 'audio')
mkdirSync(dir, { recursive: true })
const VOICES = ['Puck', 'Kore', 'Charon', 'Aoede']

function wav16k(pcm24) {
  const src = new Int16Array(pcm24.buffer, pcm24.byteOffset, pcm24.byteLength / 2)
  const n = Math.floor(src.length * 2 / 3)
  const out = Buffer.alloc(44 + n * 2)
  for (let i = 0; i < n; i++) {
    const x = i * 1.5, a = Math.floor(x), f = x - a
    out.writeInt16LE(Math.round(src[a] * (1 - f) + (src[a + 1] ?? src[a]) * f), 44 + i * 2)
  }
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(n * 2, 40)
  return out
}

for (const [i, c] of CASES.entries()) {
  const file = join(dir, `${c.id}.wav`)
  if (existsSync(file)) continue
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${models[mi]}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: c.say }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[i % VOICES.length] } } } },
      }),
    })
    const body = await res.json()
    const data = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data
    if (data) { writeFileSync(file, wav16k(Buffer.from(data, 'base64'))); console.log('ok', c.id); break }
    console.log('retry', c.id, res.status, JSON.stringify(body).slice(0, 200))
    if (res.status === 429 && mi < models.length - 1) { mi++; console.log("switch to", models[mi]); continue }
    await sleep(5000)
  }
}
