// Voice note → text, through OpenAI's transcription endpoint.
// 14 dic 2026: whisper-1 shuts down on 26 feb 2027; gpt-transcribe is its
// replacement (and 25% cheaper on files). If gpt-transcribe refuses the
// request, the same audio goes once to whisper-1 while that still exists.
// Plain fetch + FormData: no SDK, no new dependency.

import { avisarOpenAI, clasificarErrorOpenAI } from './openai-avisos'

const OPENAI_URL = 'https://api.openai.com/v1/audio/transcriptions'
const MODELO_VOZ = (process.env.TRANSCRIBE_MODEL ?? 'gpt-transcribe').trim()
const MODELO_VOZ_RESPALDO = 'whisper-1'

/** Telegram voice notes are .ogg/opus; whisper-1 accepts them as-is. */
export const MAX_AUDIO_SECONDS = 120

// Spanish with the odd English word: the prompt seeds the vocabulary so
// company names and marketing jargon come back spelled right.
const PROMPT =
  'Nota de voz en español, a veces con palabras en inglés. Empresas: IM, DATAVIA, PD, Personal, Chelsea. ' +
  'Términos: SEO, Google Ads, Shift, deck, follow up, urgente, importante, radar.'

export class WhisperError extends Error {}

export async function transcribirAudio(bytes: ArrayBuffer, filename: string): Promise<string> {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new WhisperError('OPENAI_API_KEY no está definida')

  const pedir = (modelo: string) => {
    const form = new FormData()
    form.append('file', new Blob([bytes]), filename)
    form.append('model', modelo)
    form.append('language', 'es')
    form.append('prompt', PROMPT)
    form.append('response_format', 'json')
    return fetch(OPENAI_URL, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form })
  }

  let modelo = MODELO_VOZ
  let res = await pedir(modelo)
  let json = await res.json().catch(() => null)
  // A key or credit problem would hit whisper-1 too; anything else gets one try there.
  if (!res.ok && modelo !== MODELO_VOZ_RESPALDO && res.status !== 401 && res.status !== 429) {
    console.warn(`[voz] ${modelo} HTTP ${res.status}: ${String(json?.error?.message ?? '').slice(0, 160)} → ${MODELO_VOZ_RESPALDO}`)
    modelo = MODELO_VOZ_RESPALDO
    res = await pedir(modelo)
    json = await res.json().catch(() => null)
  }
  if (!res.ok) {
    const err = clasificarErrorOpenAI(res.status, json)
    console.error(`[voz] transcripción error (${err.kind}): ${err.message}`)
    // Retired model, bad key, no credit: Gabby hears about it once a day.
    await avisarOpenAI(err, modelo)
    throw new WhisperError(err.message)
  }
  const text = String(json?.text ?? '').trim()
  console.log(`[voz] ${modelo} ok · ${filename} · ${bytes.byteLength} bytes · ${text.length} chars`)
  return text
}
