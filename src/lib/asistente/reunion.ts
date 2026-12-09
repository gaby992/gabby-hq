// 🎙️ Modo reunión: a long audio (a meeting) → a short summary, what Gabby
// promised to do (as a plan of "crear" lines she approves with the usual
// buttons) and what the other side owes. Nothing is created until she taps OK.

import { preguntarLlm } from './llm'
import type { AccionLlm } from './interprete'
import { cancunYmd } from './cancun'

export interface Reunion {
  con_quien: string | null
  empresa: string | null
  resumen: string
  mias: { titulo: string; fecha?: string; hora?: string; empresa?: string }[]
  de_otros: string[]
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

function system(today: string, empresas: string[]): string {
  const [y, m, d] = today.split('-').map(Number)
  const dia = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return (
    `Hoy es ${dia} ${today} (Cancún). Te paso la transcripción de una REUNIÓN de Gabby (a veces en inglés y español). ` +
    `Sus empresas: ${empresas.join(', ')}. ` +
    'Devuelve SOLO un JSON: {"con_quien": "nombre de la persona o empresa con la que se reunió, o null", ' +
    '"empresa": "cuál de SUS empresas es esta reunión, solo si es clara, o null", ' +
    '"resumen": "3 a 5 frases cortas en español: de qué se habló y qué se decidió", ' +
    '"mias": [{"titulo": "lo que GABBY dijo que iba a hacer, como tarea corta empezando con verbo", ("fecha": "YYYY-MM-DD" solo si se dijo un día), ("hora": "HH:MM" solo si se dijo una hora), ("empresa": "si es clara")}], ' +
    '"de_otros": ["lo que la OTRA persona quedó en hacer o mandar, corto"]}. ' +
    'Reglas: en "mias" van SOLO compromisos de Gabby ("yo te mando", "te preparo", "lo reviso", "te aviso"), no ideas sueltas ni lo que haría la otra persona. ' +
    'No inventes fechas ni horas: si no se dijeron, omítelas. "el viernes", "mañana", "la próxima semana" se convierten en fecha exacta a partir de hoy. ' +
    'Si no hubo compromisos, "mias": []. Títulos en el idioma de la reunión, sin el nombre de la empresa.'
  )
}

function extraer(text: string): unknown {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    return JSON.parse(text.slice(a, b + 1))
  } catch {
    return null
  }
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const HORA = /^\d{2}:\d{2}$/
const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim() : null)

export function validarReunion(raw: unknown): Reunion | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const resumen = str(o.resumen)
  if (!resumen) return null
  const mias = (Array.isArray(o.mias) ? o.mias : [])
    .map((m) => {
      const x = (m ?? {}) as Record<string, unknown>
      const titulo = str(x.titulo)
      if (!titulo) return null
      const fecha = str(x.fecha)
      const hora = str(x.hora)
      const empresa = str(x.empresa)
      return { titulo, ...(fecha && FECHA.test(fecha) ? { fecha } : {}), ...(fecha && hora && HORA.test(hora) ? { hora } : {}), ...(empresa ? { empresa } : {}) }
    })
    .filter((x): x is Reunion['mias'][number] => !!x)
    .slice(0, 20)
  const de_otros = (Array.isArray(o.de_otros) ? o.de_otros : []).map(str).filter((x): x is string => !!x).slice(0, 15)
  return { con_quien: str(o.con_quien), empresa: str(o.empresa), resumen, mias, de_otros }
}

export async function analizarReunion(transcripcion: string, empresas: string[], today: string = cancunYmd()): Promise<Reunion | null> {
  const r = await preguntarLlm(system(today, empresas), transcripcion.slice(0, 120_000), { maxTokens: 3000, timeoutMs: 90_000, json: true })
  return validarReunion(extraer(r.text))
}

/** Her promises as "crear" lines of a plan (the meeting's company when a line has none). */
export function accionesDeReunion(r: Reunion): AccionLlm[] {
  return r.mias.map((m) => ({
    tipo: 'crear' as const,
    titulo: m.titulo,
    ...(m.empresa ?? r.empresa ? { empresa: (m.empresa ?? r.empresa)! } : {}),
    ...(m.fecha ? { fecha: m.fecha } : {}),
    ...(m.hora ? { hora: m.hora } : {}),
  }))
}

export function textoReunion(r: Reunion): string {
  const partes = [`🎙️ Reunión${r.con_quien ? ` con ${r.con_quien}` : ''}`, '', `📝 ${r.resumen}`]
  if (r.de_otros.length > 0) partes.push('', '⏳ Lo que quedó de su lado:', ...r.de_otros.map((x) => `• ${x}`))
  return partes.join('\n')
}
