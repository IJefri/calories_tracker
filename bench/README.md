# AI model benchmark (voice dictation, photo)

Uses the app's own prompts and schemas from `api/ai.js`. Needs `GEMINI_API_KEY` and `GROQ_API_KEY` in the environment or in `bench/.env`.

```
node bench/tts.mjs <gemini-tts-model>        # audio/<case>.wav from voice-cases.mjs
node bench/voice.mjs candidates-voice.json 2 # results/voice.json
node bench/photo.mjs candidates-photo.json 2 # results/photo.json (cases in photo-cases.mjs)
node bench/report.mjs voice prices.json --fails
```
