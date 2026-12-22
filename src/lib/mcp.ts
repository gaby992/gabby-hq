// Fase 19: GabbyHQ como conector de Claude (MCP remoto).
//
// Gabby le habla a Claude en cualquier chat ("ponme en el HQ los statements
// de IM para mañana") y Claude lo crea aquí con estas herramientas: tareas,
// proyectos con sus pasos, la semana por bloques. Son las MISMAS funciones
// que usan Gabita y la web, así que los tres nunca discrepan.
//
// Sin sesión ni OAuth: la llave va en la URL (/api/mcp/<llave>) y sale de un
// secreto del servidor. Quien no tiene la URL completa no entra.

import { siguienteCap } from '@/lib/series'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { createServerClient } from '@/lib/supabase-server'
import { ejecutarAccion } from '@/lib/asistente/acciones'
import { bloquesDelDia, cargarPlantilla, diaDeLaSemana, elegirBloques, guardarCambioDia, hoyTeToca, lineaBloque, quitarCambioDia, semanaParaPrompt, textoHoyTeToca } from '@/lib/asistente/bloques'
import { addDays, cancunYmd, formatDiaLargoEs } from '@/lib/asistente/cancun'
import { cargarPanorama } from '@/lib/asistente/narracion'
import { cargarEmpresas, guardarTarea } from '@/lib/asistente/tareas'
import { elegirProyecto, guardarProyecto, listarProyectos, textoProyecto, type ProyectoEstado } from '@/lib/proyectos'
import { mensajeError } from '@/lib/errores'
import { cargarCuentas } from '@/lib/correo/cuentas'
import { decidirCorreo, remitenteCorto, resolverCorreos } from '@/lib/correo/decisiones'
import { correosPendientes, type CorreoLite } from '@/lib/correo/pendientes'
import { agregarACalendar, sincronizarTarea, type ResultadoSync } from '@/lib/google/sync'
import { borrarEvento, diaSemanaDe, guardarEventoRepetido, primeraFechaEn, proximoDiaHabil, type DiaSemana, type Repeticion } from '@/lib/google/calendar'
import type { Cambios } from '@/lib/parser'
import type { Priority } from '@/types'
import { sinHtml } from '@/lib/asistente/html'
import { ejecutarNota } from '@/lib/asistente/notas-bot'
import { avisarAsignacion, miembroDe, parsearAsignacion } from '@/lib/equipo'
import type { NotaEmpresa } from '@/types'

// ── La llave ─────────────────────────────────────────────────────────────

/** The key of the connector URL, or null when the server has no secret to derive it from. */
export function llaveMcp(): string | null {
  const secreto = process.env.MCP_SECRET || process.env.API_SECRET_SEED || process.env.CRON_SECRET
  if (!secreto) return null
  return createHmac('sha256', secreto).update('gabbyhq-mcp-v1').digest('hex').slice(0, 40)
}

export function llaveValida(dada: string | undefined | null): boolean {
  const buena = llaveMcp()
  if (!buena || !dada || dada.length !== buena.length) return false
  return timingSafeEqual(Buffer.from(dada), Buffer.from(buena))
}

// ── Las herramientas ─────────────────────────────────────────────────────

type Args = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const ymd = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : undefined)
const hhmm = (v: unknown): string | undefined => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()) ? v.trim() : undefined)
const minutos = (v: unknown): number | undefined => (typeof v === 'number' && v >= 5 && v <= 6000 ? Math.round(v) : undefined)
const prioridad = (v: unknown): Priority | undefined => (v === 'urgente' || v === 'normal' || v === 'cuando' ? v : undefined)

const plano = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Repeating Calendar alarms (monthly on a day, or weekly); one result line each. */
async function crearAlarmasRepetidas(lista: Args[]): Promise<string[]> {
  const lineas: string[] = []
  for (const x of lista) {
    const titulo = str(x.titulo)
    try {
      const e = await empresaDe(str(x.empresa))
      if (!titulo || !e) throw new Error('falta el título o la empresa')
      const desde = ymd(x.desde) ?? addDays(cancunYmd(), 1)
      const hora = hhmm(x.hora) ?? '09:00'
      const dias = Array.isArray(x.dias_semana) ? (x.dias_semana as DiaSemana[]).filter((d) => ['LU', 'MA', 'MI', 'JU', 'VI', 'SA', 'DO'].includes(d)) : []
      const dia = typeof x.dia_del_mes === 'number' ? Math.round(x.dia_del_mes) : null
      if ((dia === null) === (dias.length === 0)) throw new Error('dime dia_del_mes o dias_semana (uno de los dos)')
      if (dia !== null && (dia < 3 || dia > 28)) throw new Error('dia_del_mes va del 3 al 28')
      const repetir: Repeticion = dia !== null ? { cada: 'mes', dia_habil: dia } : { cada: 'semana', dias }
      const fecha = dia !== null ? proximoDiaHabil(dia, desde) : primeraFechaEn(desde, dias)
      const clave = [plano(e.name), plano(titulo), dia ?? dias.join('')].join('|')
      const id = `ghqr${createHash('sha256').update(clave).digest('hex').slice(0, 32)}`
      const r = await guardarEventoRepetido(id, { titulo: `⏰ ${e.name.trim()} · ${titulo.slice(0, 200)}`, fecha, hora, duracion_min: 15, nota: str(x.nota)?.slice(0, 1000) ?? null, repetir, aviso_min: 0 })
      lineas.push(`✅ [${id}] ${titulo} · ${dia !== null ? `cada mes, día ${dia}` : `cada semana, ${dias.join(' y ')}`} ${hora} · primera: ${diaSemanaDe(fecha)} ${fecha} · ${r}`)
    } catch (err) {
      lineas.push(`⚠️ ${titulo ?? '(sin título)'}: ${mensajeError(err)}`)
    }
  }
  return lineas
}

/**
 * "repetir: mes 13" / "repetir: semana LU,JU" on the first line of a task's
 * descripcion turns it into a repeating alarm (Claude chats keep the old tool
 * list for a while, so crear_tareas must be able to do it too).
 */
export function leerRepetir(descripcion: string | undefined): { dia_del_mes?: number; dias_semana?: string[]; nota: string } | null {
  const m = descripcion?.match(/^\s*repetir:\s*(?:mes\s+(\d{1,2})|semana\s+((?:LU|MA|MI|JU|VI|SA|DO)(?:\s*,\s*(?:LU|MA|MI|JU|VI|SA|DO))*))\s*(?:\n([\s\S]*))?$/i)
  if (!m) return null
  const nota = (m[3] ?? '').trim()
  return m[1] ? { dia_del_mes: Number(m[1]), nota } : { dias_semana: m[2].toUpperCase().split(/\s*,\s*/), nota }
}

async function empresaDe(nombre: string | undefined): Promise<{ id: string; name: string } | null> {
  if (!nombre) return null
  const empresas = await cargarEmpresas()
  const n = plano(nombre)
  const e = empresas.find((c) => plano(c.name) === n) ?? empresas.find((c) => plano(c.name).includes(n) || n.includes(plano(c.name)))
  if (!e) throw new Error(`no existe la empresa «${nombre}». Las que hay: ${empresas.map((c) => c.name.trim()).join(', ')}`)
  return { id: e.id, name: e.name.trim() }
}

interface FilaTarea {
  id: string
  text: string
  done: boolean
  priority: string | null
  importante: boolean | null
  due_date: string | null
  due_time: string | null
  company_id: string | null
  proyecto_id: string | null
  minutos_estimados: number | null
  estado: string | null
  notes: string | null
}

const COLS = 'id, text, done, priority, importante, due_date, due_time, company_id, proyecto_id, minutos_estimados, estado, notes'

function lineaTarea(t: FilaTarea, empresas: Map<string, string>, proyectos: Map<string, string>, hoy: string): string {
  const partes = [`[${t.id}]`, t.text]
  if (t.company_id && empresas.has(t.company_id)) partes.push(`· ${empresas.get(t.company_id)}`)
  if (t.due_date) partes.push(`· ${t.due_date < hoy ? 'VENCIDA ' : ''}${t.due_date}${t.due_time ? ` ${t.due_time.slice(0, 5)}` : ''}`)
  else partes.push('· sin fecha')
  if (t.priority && t.priority !== 'normal') partes.push(`· ${t.priority}`)
  if (t.importante) partes.push('· ★')
  if (t.minutos_estimados) partes.push(`· ${t.minutos_estimados} min`)
  if (t.estado === 'esperando') partes.push('· esperando')
  if (t.proyecto_id && proyectos.has(t.proyecto_id)) partes.push(`· proyecto «${proyectos.get(t.proyecto_id)}»`)
  return partes.join(' ')
}

/** Finds ONE open task: by its id, or by words of its title. Throws with the candidates when it is not clear. */
async function unaTarea(a: Args): Promise<FilaTarea> {
  const db = createServerClient()
  const id = str(a.id)
  if (id) {
    const { data, error } = await db.from('tasks').select(COLS).eq('id', id).maybeSingle<FilaTarea>()
    if (error) throw new Error(error.message)
    if (!data) throw new Error(`no hay ninguna tarea con el id ${id}`)
    return data
  }
  const buscar = str(a.buscar)
  if (!buscar) throw new Error('dime el id de la tarea, o "buscar" con palabras de su título')
  const { data, error } = await db.from('tasks').select(COLS).eq('done', false)
  if (error) throw new Error(error.message)
  const palabras = plano(buscar).split(/\s+/).filter((w) => w.length >= 2)
  const hits = ((data as FilaTarea[] | null) ?? []).filter((t) => palabras.every((w) => plano(t.text).includes(w)))
  if (hits.length === 1) return hits[0]
  if (hits.length === 0) throw new Error(`no encontré ninguna tarea abierta con «${buscar}». Usa listar_tareas para ver los títulos exactos.`)
  throw new Error(`«${buscar}» coincide con ${hits.length} tareas; dime cuál por su id:\n${hits.slice(0, 10).map((t) => `[${t.id}] ${t.text}${t.due_date ? ` · ${t.due_date}` : ''}`).join('\n')}`)
}

async function mapas() {
  const db = createServerClient()
  const [empresas, proy] = await Promise.all([cargarEmpresas(), db.from('proyectos').select('id, nombre')])
  return {
    empresas: new Map(empresas.map((c) => [c.id, c.name.trim()])),
    proyectos: new Map((((proy.data as { id: string; nombre: string }[] | null) ?? [])).map((p) => [p.id, p.nombre])),
  }
}

// ── Correos (fase 21) ────────────────────────────────────────────────────

/** The mail accounts "Chelsea", "IM Chelsea", "PD"… means: by the account's name or its owner. Throws when none matches. */
export function cuentasQue<T extends { id: string; nombre: string; duena: string | null }>(cuentas: T[], cual: string): T[] {
  const q = plano(cual)
  const hits = cuentas.filter((c) => plano(c.nombre) === q)
  const out = hits.length > 0 ? hits : cuentas.filter((c) => plano(c.nombre).includes(q) || plano(c.duena ?? '').includes(q))
  if (out.length === 0) throw new Error(`no hay ninguna cuenta de correo «${cual}». Las que hay: ${cuentas.map((c) => c.nombre).join(', ')}`)
  return out
}

async function pendientesDe(cual: string | undefined, dias: number): Promise<CorreoLite[]> {
  if (!cual) return correosPendientes({ dias, max: 300 })
  const cuentas = cuentasQue(await cargarCuentas(), cual)
  return (await Promise.all(cuentas.map((c) => correosPendientes({ cuentaId: c.id, dias, max: 300 })))).flat()
}

export function lineaCorreo(c: Pick<CorreoLite, 'id' | 'cuenta' | 'de_nombre' | 'de_email' | 'asunto' | 'resumen' | 'recibido_en' | 'urgencia' | 'estado' | 'vip'>, hoy: string): string {
  const dias = c.recibido_en ? Math.round((Date.parse(hoy) - Date.parse(cancunYmd(new Date(c.recibido_en)))) / 86_400_000) : null
  const cuando = dias === null ? '' : dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`
  const marcas = [c.vip ? 'VIP' : null, c.urgencia === 'alta' ? 'urgente' : null, c.estado === 'para_chelsea' ? 'esperando a Chelsea' : null].filter(Boolean).join(' · ')
  return `[${c.id}] ${c.cuenta ?? ''} · ${remitenteCorto(c)} — ${c.asunto ?? '(sin asunto)'}${cuando ? ` · ${cuando}` : ''}${marcas ? ` · ${marcas}` : ''}${c.resumen ? `\n    ${c.resumen}` : ''}`
}

export interface Herramienta {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** Read-only tools say so (Claude shows them differently from the ones that change things). */
  soloLectura: boolean
  run: (a: Args) => Promise<string>
}

const FECHA = { type: 'string', description: 'Fecha YYYY-MM-DD (hora de Cancún). Calcula tú la fecha exacta; nunca mandes "mañana" ni "viernes".' }

export const HERRAMIENTAS: Herramienta[] = [
  {
    name: 'hoy',
    description: 'Lo que Gabby tiene HOY en GabbyHQ: la fecha de hoy en Cancún, sus bloques del día con las tareas que caen en cada uno, las vencidas, lo que no cabe en ningún bloque y sus proyectos activos. Úsala primero cuando pregunte qué tiene hoy, por dónde empezar, o antes de calcular fechas.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    soloLectura: true,
    run: async () => {
      const hoy = cancunYmd()
      const p = await cargarPanorama(hoy)
      const t = await hoyTeToca(p.tasks, p.companies, hoy).catch(() => ({ bloques: [], sin_bloque: [] as { id: string; text: string }[] }))
      const vencidas = p.tasks.filter((x) => x.due_date && x.due_date < hoy)
      const proyectos = (await listarProyectos(hoy).catch(() => [])).filter((x) => x.estado === 'activo')
      const partes = [`HOY es ${formatDiaLargoEs(hoy)} (${hoy}), hora de Cancún.`]
      const bloques = t.bloques.length > 0 ? textoHoyTeToca(t.bloques) : null
      partes.push(bloques ? `BLOQUES DE HOY:\n${sinHtml(bloques)}` : 'No hay bloques para hoy.')
      if (t.sin_bloque.length > 0) partes.push(`HOY, SIN BLOQUE:\n${t.sin_bloque.map((x) => `[${x.id}] ${x.text}`).join('\n')}`)
      if (vencidas.length > 0) partes.push(`VENCIDAS (${vencidas.length}):\n${vencidas.slice(0, 25).map((x) => `[${x.id}] ${x.text} · ${x.due_date}`).join('\n')}`)
      if (proyectos.length > 0) partes.push(`PROYECTOS ACTIVOS:\n${proyectos.map((x) => textoProyecto(x, { pasos: false })).join('\n')}`)
      return partes.join('\n\n')
    },
  },
  {
    name: 'listar_tareas',
    description: 'Las tareas ABIERTAS de GabbyHQ, cada una con su id entre corchetes. Filtra por empresa (IM, PD, DATAVIA, Personal, Chelsea…), por cuándo, o por palabras del título. Úsala antes de cambiar, completar o borrar una tarea, para tener su id.',
    inputSchema: {
      type: 'object',
      properties: {
        empresa: { type: 'string', description: 'Nombre de la empresa, p. ej. "IM".' },
        cuando: { type: 'string', enum: ['hoy', 'semana', 'vencidas', 'sin_fecha', 'todas'], description: 'hoy = vence hoy o antes · semana = próximos 7 días y vencidas · todas (por defecto).' },
        texto: { type: 'string', description: 'Palabras que debe tener el título.' },
      },
      additionalProperties: false,
    },
    soloLectura: true,
    run: async (a) => {
      const hoy = cancunYmd()
      const db = createServerClient()
      const e = await empresaDe(str(a.empresa))
      let q = db.from('tasks').select(COLS).eq('done', false)
      if (e) q = q.eq('company_id', e.id)
      const { data, error } = await q
      if (error) throw new Error(error.message)
      let filas = ((data as FilaTarea[] | null) ?? []).filter((t) => t.estado !== 'cancelada')
      const cuando = str(a.cuando) ?? 'todas'
      if (cuando === 'hoy') filas = filas.filter((t) => t.due_date && t.due_date <= hoy)
      else if (cuando === 'semana') filas = filas.filter((t) => t.due_date && t.due_date <= addDays(hoy, 7))
      else if (cuando === 'vencidas') filas = filas.filter((t) => t.due_date && t.due_date < hoy)
      else if (cuando === 'sin_fecha') filas = filas.filter((t) => !t.due_date)
      const texto = str(a.texto)
      if (texto) {
        const palabras = plano(texto).split(/\s+/).filter(Boolean)
        filas = filas.filter((t) => palabras.every((w) => plano(t.text).includes(w)))
      }
      filas.sort((x, y) => (x.due_date ?? '9999').localeCompare(y.due_date ?? '9999') || x.text.localeCompare(y.text))
      if (filas.length === 0) return 'No hay tareas abiertas con ese filtro.'
      const m = await mapas()
      const max = 80
      return [`${filas.length} tareas abiertas${e ? ` de ${e.name}` : ''} (hoy es ${hoy}):`, ...filas.slice(0, max).map((t) => lineaTarea(t, m.empresas, m.proyectos, hoy)), ...(filas.length > max ? [`(+${filas.length - max} más: afina el filtro)`] : [])].join('\n')
    },
  },
  {
    name: 'crear_tareas',
    description: 'Crea una o varias tareas en GabbyHQ. Cada una debe llevar empresa y, si Gabby dio una, su fecha exacta. Una tarea con fecha aparece ese día en su lista y en su bloque. Si además lleva HORA puntual, se crea sola su cita en Google Calendar (sin hora, nunca va al calendario). No inventes fechas, tiempos ni tareas que ella no dijo. Una alarma que se REPITE (sin tarea, solo Calendar) se hace con alarma_repetida, o aquí con la primera línea de descripcion "repetir: mes 13" o "repetir: semana LU,JU" y el detalle debajo.',
    inputSchema: {
      type: 'object',
      properties: {
        tareas: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              titulo: { type: 'string', description: 'Solo lo que hay que hacer. Sin la empresa, la fecha ni el bloque.' },
              empresa: { type: 'string', description: 'IM, PD, DATAVIA, Personal, Chelsea…' },
              fecha: FECHA,
              hora: { type: 'string', description: 'HH:MM en 24 h, solo si tiene hora puntual (entonces también va a Google Calendar).' },
              prioridad: { type: 'string', enum: ['urgente', 'normal', 'cuando'] },
              importante: { type: 'boolean', description: 'true = con estrella ★ (lo primero del día).' },
              minutos: { type: 'number', description: 'Cuánto tarda, solo si ella lo dijo.' },
              proyecto: { type: 'string', description: 'Nombre de un proyecto existente, si es un paso de ese proyecto.' },
              asignar_a: { type: 'string', description: 'Para darle la tarea a alguien del equipo: "Doe", "Frey" o "Kenny". Queda en su página, le llega un correo y en el tablero de Gabby queda en ⏳ Esperando. "fecha" es la entrega.' },
              descripcion: { type: 'string', description: 'Descripción de la tarea (el Loom, instrucciones…), tal como ella la dio.' },
              link: { type: 'string', description: 'Link principal de la tarea, si lo dio.' },
              inicio: { type: 'string', description: 'Fecha de inicio YYYY-MM-DD, si la dio.' },
              fija: { type: 'boolean', description: 'true para las tareas fijas/mensuales del equipo programadas a futuro: no manda correo al crearla; le llega el correo de las 8 am el día que empieza o se entrega.' },
            },
            required: ['titulo'],
            additionalProperties: false,
          },
        },
      },
      required: ['tareas'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const lista = Array.isArray(a.tareas) ? (a.tareas as Args[]) : []
      if (lista.length === 0) throw new Error('manda al menos una tarea')
      const db = createServerClient()
      const proyectos = await listarProyectos().catch(() => [])
      const out: string[] = []
      for (const t of lista.slice(0, 30)) {
        // 👥 Equipo: "@Doe título ¦ desc: … ¦ link: … ¦ inicio: …" or the asignar_a fields.
        const asig = parsearAsignacion(str(t.titulo) ?? '')
        const miembro = asig?.miembro ?? miembroDe(str(t.asignar_a))
        const titulo = asig ? asig.titulo : str(t.titulo)
        const descripcion = asig?.descripcion ?? str(t.descripcion) ?? null
        const link = asig?.link ?? str(t.link) ?? null
        const inicio = asig?.inicio ?? ymd(t.inicio) ?? null
        const fija = asig?.fija === true || t.fija === true
        if (!titulo) {
          out.push('⚠️ una tarea sin título no se creó')
          continue
        }
        const rep = miembro ? null : leerRepetir(str(t.descripcion))
        if (rep) {
          out.push(...(await crearAlarmasRepetidas([{ titulo, empresa: t.empresa, hora: t.hora, desde: t.fecha, ...rep }])))
          continue
        }
        try {
          const e = await empresaDe(str(t.empresa))
          const fecha = ymd(t.fecha)
          if (t.fecha !== undefined && !fecha) throw new Error(`la fecha «${String(t.fecha)}» no es YYYY-MM-DD`)
          const p = prioridad(t.prioridad) ?? 'normal'
          const g = await guardarTarea({
            text: titulo.slice(0, 300),
            priority: p,
            company_id: e?.id ?? null,
            company_name: e?.name ?? null,
            importante: t.importante === true || p === 'urgente',
            due_date: fecha ?? null,
            due_time: fecha ? (hhmm(t.hora) ?? null) : null,
          })
          const extra: Record<string, unknown> = {}
          const min = minutos(t.minutos)
          if (min) extra.minutos_estimados = min
          const nombreProyecto = str(t.proyecto)
          const proy = nombreProyecto ? elegirProyecto(nombreProyecto, proyectos.filter((x) => x.estado !== 'terminado')) : null
          if (nombreProyecto && !proy) out.push(`⚠️ no encontré el proyecto «${nombreProyecto}»: la tarea quedó suelta`)
          if (proy) extra.proyecto_id = proy.id
          if (miembro) {
            extra.estado = 'esperando'
            extra.esperando_a = miembro.nombre
          }
          if (descripcion) extra.notes = descripcion.slice(0, 5000)
          if (link) extra.link_url = link.slice(0, 1000)
          if (inicio) extra.start_date = inicio
          if (Object.keys(extra).length > 0) {
            const { error: eu } = await db.from('tasks').update(extra).eq('id', g.id)
            if (eu) throw new Error(`Supabase tasks: ${eu.message}`)
          }
          const aviso = miembro ? (fija ? '📌 fija: le llega el correo de las 8 am el día que le toca' : await avisarAsignacion(g.id)) : ''
          // Connector rule: an hour means Calendar too (no hour → task only, never an event).
          const cal = fecha && hhmm(t.hora) ? await agregarACalendar(g.id).catch((err): ResultadoSync => ({ estado: 'error', aviso: `⚠️ sin evento en Calendar: ${mensajeError(err)}` })) : null
          out.push(`✅ [${g.id}] ${titulo}${e ? ` · ${e.name}` : ' · SIN EMPRESA'}${fecha ? ` · ${fecha}${hhmm(t.hora) ? ` ${hhmm(t.hora)}` : ''}` : ' · sin fecha'}${t.importante === true ? ' · ★' : ''}${proy ? ` · proyecto «${proy.nombre}»` : ''}${cal?.confirmacion ? ' · 📅 en Calendar' : ''}`)
          if (cal?.aviso) out.push(`   ${cal.aviso}`)
          if (miembro) out.push(`   👥 para ${miembro.nombre}${inicio ? ` · inicio ${inicio}` : ''}${descripcion ? ' · con descripción' : ''}${link ? ' · con link' : ''} · ${aviso}`)
        } catch (err) {
          out.push(`⚠️ «${titulo}» no se creó: ${mensajeError(err)}`)
        }
      }
      return out.join('\n')
    },
  },
  {
    name: 'actualizar_tarea',
    description: 'Cambia UNA tarea existente: moverla de fecha, ponerle hora, prioridad, estrella, empresa, tiempo, renombrarla, marcarla hecha o borrarla. Identifícala con "id" (de listar_tareas) o con "buscar" (palabras de su título). Borrar no se puede deshacer: hazlo solo si Gabby lo pidió.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        buscar: { type: 'string', description: 'Palabras del título, si no tienes el id.' },
        titulo: { type: 'string', description: 'Nombre nuevo.' },
        fecha: { ...FECHA, description: 'Fecha nueva YYYY-MM-DD.' },
        quitar_fecha: { type: 'boolean' },
        hora: { type: 'string', description: 'HH:MM en 24 h. Con hora, la tarea también queda en Google Calendar.' },
        prioridad: { type: 'string', enum: ['urgente', 'normal', 'cuando'] },
        importante: { type: 'boolean' },
        empresa: { type: 'string' },
        minutos: { type: 'number' },
        hecha: { type: 'boolean', description: 'true = completarla.' },
        borrar: { type: 'boolean', description: 'true = eliminarla para siempre.' },
      },
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const t = await unaTarea(a)
      if (a.borrar === true) return await ejecutarAccion({ accion: 'borra' }, [t.id])
      if (a.hecha === true) {
        const r = await ejecutarAccion({ accion: 'listo' }, [t.id])
        // A series episode seen from here also brings the next one, like the Series page does.
        await siguienteCap(t.id)
        return r
      }
      const db = createServerClient()
      const hechos: string[] = []
      const cambios: Cambios = {}
      const fecha = ymd(a.fecha)
      if (a.fecha !== undefined && !fecha) throw new Error(`la fecha «${String(a.fecha)}» no es YYYY-MM-DD`)
      if (fecha) cambios.due_date = fecha
      const hora = hhmm(a.hora)
      if (hora) {
        cambios.due_time = hora
        cambios.calendar = true // connector rule: an hour means Calendar too
      }
      const p = prioridad(a.prioridad)
      if (p) cambios.priority = p
      if (typeof a.importante === 'boolean') cambios.importante = a.importante
      const e = await empresaDe(str(a.empresa))
      if (e) {
        cambios.company_id = e.id
        cambios.company_name = e.name
      }
      if (Object.keys(cambios).length > 0) hechos.push(await ejecutarAccion({ accion: 'editar', cambios }, [t.id]))
      const directo: Record<string, unknown> = {}
      const titulo = str(a.titulo)
      if (titulo) directo.text = titulo.slice(0, 300)
      const min = minutos(a.minutos)
      if (min) directo.minutos_estimados = min
      if (a.quitar_fecha === true && !fecha) {
        directo.due_date = null
        directo.due_time = null
      }
      if (Object.keys(directo).length > 0) {
        const { error } = await db.from('tasks').update(directo).eq('id', t.id)
        if (error) throw new Error(error.message)
        hechos.push(`✏️ «${titulo ?? t.text}»${min ? ` · ${min} min` : ''}${directo.due_date === null ? ' · sin fecha' : ''}`)
        // Keep an existing Calendar event in step (new title, or no date → event removed).
        if (directo.text !== undefined || directo.due_date === null) {
          const r = await sincronizarTarea(t.id)
          if (r.aviso) hechos.push(r.aviso)
        }
      }
      if (hechos.length === 0) throw new Error('no me dijiste qué cambiar')
      return hechos.join('\n')
    },
  },
  {
    name: 'listar_proyectos',
    description: 'Los proyectos de GabbyHQ con sus 4 definiciones (qué es terminado, producción, pruebas, salida), cuántos días faltan, sus pasos pendientes y lo que falta definir.',
    inputSchema: { type: 'object', properties: { incluir_terminados: { type: 'boolean' } }, additionalProperties: false },
    soloLectura: true,
    run: async (a) => {
      const todos = await listarProyectos()
      const ps = todos.filter((p) => a.incluir_terminados === true || p.estado !== 'terminado')
      if (ps.length === 0) return 'No hay proyectos todavía.'
      return ps.map((p) => `${textoProyecto(p)}${p.estado !== 'activo' ? `\n   (${p.estado})` : ''}\n   pasos con id: ${p.pasos.filter((s) => !s.done).map((s) => `[${s.id}] ${s.text}`).join(' · ') || '—'}`).join('\n\n')
    },
  },
  {
    name: 'guardar_proyecto',
    description: 'Crea un proyecto, o completa uno que ya existe con ese nombre (fechas, qué es terminado, estado, pasos nuevos). Regla de Gabby: todo proyecto lleva qué es "terminado" (la versión mínima), producción, pruebas y fecha de salida. Manda solo lo que ella definió: lo que falte queda marcado en rojo en GabbyHQ y se lo preguntas. Los pasos son tareas: aparecen en sus bloques el día de su fecha.',
    inputSchema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        empresa: { type: 'string' },
        terminado: { type: 'string', description: 'Qué tiene que existir para decir "ya está", en palabras de Gabby.' },
        produccion_desde: FECHA,
        produccion_hasta: FECHA,
        pruebas_desde: FECHA,
        pruebas_hasta: FECHA,
        salida: FECHA,
        estado: { type: 'string', enum: ['activo', 'pausado', 'terminado'] },
        pasos: {
          type: 'array',
          maxItems: 30,
          items: {
            type: 'object',
            properties: { titulo: { type: 'string' }, fecha: FECHA, minutos: { type: 'number' } },
            required: ['titulo'],
            additionalProperties: false,
          },
        },
      },
      required: ['nombre'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const nombre = str(a.nombre)
      if (!nombre) throw new Error('el proyecto necesita un nombre')
      const e = await empresaDe(str(a.empresa))
      const fechas: Record<string, string> = {}
      for (const k of ['produccion_desde', 'produccion_hasta', 'pruebas_desde', 'pruebas_hasta', 'salida'] as const) {
        if (a[k] === undefined) continue
        const f = ymd(a[k])
        if (!f) throw new Error(`${k} «${String(a[k])}» no es YYYY-MM-DD`)
        fechas[k] = f
      }
      const estado = a.estado === 'activo' || a.estado === 'pausado' || a.estado === 'terminado' ? (a.estado as ProyectoEstado) : undefined
      const pasos = (Array.isArray(a.pasos) ? (a.pasos as Args[]) : []).map((p) => ({ titulo: str(p.titulo) ?? '', fecha: ymd(p.fecha) ?? null, minutos: minutos(p.minutos) ?? null })).filter((p) => p.titulo)
      const r = await guardarProyecto({ nombre, ...(e ? { company_id: e.id } : {}), ...(str(a.terminado) ? { terminado: str(a.terminado) } : {}), ...fechas, ...(estado ? { estado } : {}) }, pasos)
      const p = (await listarProyectos()).find((x) => x.id === r.proyecto.id)
      return `${r.nuevo ? 'Proyecto creado' : 'Proyecto actualizado'}${r.pasos > 0 ? ` (+${r.pasos} pasos)` : ''}:\n${p ? textoProyecto(p) : r.proyecto.nombre}`
    },
  },
  {
    name: 'semana_por_bloques',
    description: 'La semana de Gabby por BLOQUES (su horario fijo por empresa: PD, IM, DATAVIA, estudio…) con lo que ya tiene cada bloque y cuánto tiempo le queda libre. Úsala para proponer en qué día y bloque poner un trabajo, respetando de qué empresa es cada bloque.',
    inputSchema: { type: 'object', properties: { dias: { type: 'number', description: 'Cuántos días a partir de hoy (por defecto 7, máximo 14).' } }, additionalProperties: false },
    soloLectura: true,
    run: async (a) => {
      const hoy = cancunYmd()
      const dias = typeof a.dias === 'number' ? Math.min(14, Math.max(1, Math.round(a.dias))) : 7
      const [plantilla, p] = await Promise.all([cargarPlantilla(), cargarPanorama(hoy)])
      return `Hoy es ${formatDiaLargoEs(hoy)} (${hoy}).\n${semanaParaPrompt(plantilla, hoy, dias, p.tasks, p.companies, hoy)}`
    },
  },
  {
    name: 'listar_correos',
    description:
      'Los correos PENDIENTES de GabbyHQ (los que siguen sin decidir o esperando a Chelsea), cada uno con su id entre corchetes, de quién es, el asunto y qué pide. Filtra por cuenta: "Chelsea" (todas las de Chelsea), "IM Chelsea", "PD"… Úsala antes de resolver correos o pasarlos a tarea.',
    inputSchema: { type: 'object', properties: { cuenta: { type: 'string', description: 'Nombre de la cuenta o de su dueña, p. ej. "Chelsea". Sin esto, todas.' }, dias: { type: 'number', description: 'Cuántos días hacia atrás (por defecto 7, máximo 60).' } }, additionalProperties: false },
    soloLectura: true,
    run: async (a) => {
      const hoy = cancunYmd()
      const dias = typeof a.dias === 'number' ? Math.min(60, Math.max(1, Math.round(a.dias))) : 7
      const lista = await pendientesDe(str(a.cuenta), dias)
      if (lista.length === 0) return `No hay correos pendientes${str(a.cuenta) ? ` de «${str(a.cuenta)}»` : ''} en los últimos ${dias} días.`
      return `${lista.length} ${lista.length === 1 ? 'correo pendiente' : 'correos pendientes'}${str(a.cuenta) ? ` de «${str(a.cuenta)}»` : ''} (últimos ${dias} días):\n${lista.map((c) => lineaCorreo(c, hoy)).join('\n')}`
    },
  },
  {
    name: 'resolver_correos',
    description:
      'Saca correos de la lista de pendientes de GabbyHQ SIN tocar Gmail y sin crear tareas ("limpia los correos de Chelsea", "ese ya lo vi"). Dale los ids (de listar_correos), o una cuenta para resolver TODOS sus pendientes. Antes de resolver una cuenta entera, dile a Gabby cuántos son y espera su OK. No se puede deshacer desde aquí.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, maxItems: 300, description: 'Los ids de los correos a resolver.' },
        cuenta: { type: 'string', description: 'En vez de ids: resolver TODOS los pendientes de esta cuenta o dueña ("Chelsea", "IM Chelsea").' },
        dias: { type: 'number', description: 'Con "cuenta": cuántos días hacia atrás (por defecto 60).' },
      },
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const dados = Array.isArray(a.ids) ? a.ids.map((x) => str(x)).filter((x): x is string => !!x) : []
      const cual = str(a.cuenta)
      if (dados.length === 0 && !cual) throw new Error('dime los ids de los correos, o la cuenta cuyos pendientes quieres resolver')
      const dias = typeof a.dias === 'number' ? Math.min(60, Math.max(1, Math.round(a.dias))) : 60
      const ids = dados.length > 0 ? dados : (await pendientesDe(cual, dias)).map((c) => c.id)
      if (ids.length === 0) return `No había correos pendientes${cual ? ` de «${cual}»` : ''}.`
      const hechos = await resolverCorreos(ids)
      if (hechos.length === 0) return 'Ninguno de esos correos estaba pendiente; no cambié nada.'
      const muestra = hechos.slice(0, 15).map((c) => `• ${remitenteCorto(c)} — ${c.asunto ?? '(sin asunto)'}`)
      return `🧹 ${hechos.length} ${hechos.length === 1 ? 'correo salió' : 'correos salieron'} de los pendientes${cual ? ` de «${cual}»` : ''}. Gmail no se tocó.\n${muestra.join('\n')}${hechos.length > 15 ? `\n… y ${hechos.length - 15} más` : ''}`
    },
  },
  {
    name: 'correo_a_tarea',
    description: 'Decide UN correo pendiente: "tarea" lo convierte en tarea, "yo" = lo hace Gabby (también crea la tarea), "chelsea" = queda esperando a Chelsea. No toca Gmail. Usa el id de listar_correos.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, que: { type: 'string', enum: ['tarea', 'yo', 'chelsea'] } }, required: ['id', 'que'], additionalProperties: false },
    soloLectura: false,
    run: async (a) => {
      const id = str(a.id)
      const que = a.que === 'tarea' || a.que === 'yo' || a.que === 'chelsea' ? a.que : null
      if (!id || !que) throw new Error('dime el id del correo y qué hacer: "tarea", "yo" o "chelsea"')
      return sinHtml((await decidirCorreo(id, que)).texto)
    },
  },
  {
    name: 'cambiar_bloque_del_dia',
    description:
      'Cambia de empresa UN bloque de UN día, sin tocar la plantilla de la semana: "mañana el Bloque A es de PD", "el miércoles el de las 10:30 es de IM", "hoy todo el día es IM". Las tareas de esa empresa con esa fecha caen solas en ese bloque. Con "restaurar": true el día vuelve a su plantilla. Úsala cuando Gabby diga que un día va a trabajar otra empresa en un bloque; mira antes semana_por_bloques para saber qué bloques tiene ese día.',
    inputSchema: {
      type: 'object',
      properties: {
        fecha: FECHA,
        bloque: { type: 'string', description: 'Cuál bloque: su nombre ("Bloque A", "A"), su hora de inicio ("10:30") o "todos" para todos los bloques de trabajo del día.' },
        empresa: { type: 'string', description: 'La empresa de ese bloque ese día: IM, PD, DATAVIA, Personal…' },
        tema: { type: 'string', description: 'Opcional: de qué va el bloque ese día, solo si ella lo dijo ("Shift: contenido SEO").' },
        restaurar: { type: 'boolean', description: 'true = quitar el cambio y volver a la plantilla (con "bloque", solo ese; sin él, todo el día).' },
      },
      required: ['fecha'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const fecha = ymd(a.fecha)
      if (!fecha) throw new Error('dime la fecha como YYYY-MM-DD')
      const hoy = cancunYmd()
      if (fecha < hoy) throw new Error(`${fecha} ya pasó (hoy es ${hoy})`)
      const plantilla = await cargarPlantilla()
      const cual = str(a.bloque)
      const elegidos = cual ? elegirBloques(plantilla.bloques, diaDeLaSemana(fecha), cual) : []
      const delDia = () => cargarPlantilla().then(async (p) => {
        const pan = await cargarPanorama(hoy)
        return bloquesDelDia(p, fecha, pan.tasks, pan.companies, hoy).filter((b) => !b.bloqueado).map((b) => `• ${lineaBloque(b)}`).join('\n')
      })
      if (a.restaurar === true) {
        if (cual && elegidos.length === 0) throw new Error(`no encontré el bloque «${cual}» el ${formatDiaLargoEs(fecha)}`)
        let n = 0
        if (cual) for (const b of elegidos) n += await quitarCambioDia(fecha, b.inicio)
        else n = await quitarCambioDia(fecha)
        return `↩️ ${formatDiaLargoEs(fecha)}: ${n === 0 ? 'no había cambios; sigue con su plantilla' : `quité ${n} ${n === 1 ? 'cambio' : 'cambios'}; vuelve a su plantilla`}.\n${await delDia()}`
      }
      if (!cual) throw new Error('dime cuál bloque: su nombre ("Bloque A"), su hora ("10:30") o "todos"')
      if (elegidos.length === 0) {
        const hay = plantilla.bloques.filter((b) => b.activo && b.dia === diaDeLaSemana(fecha) && !b.bloqueado).map((b) => `${b.nombre} (${b.inicio})`)
        throw new Error(`no encontré el bloque «${cual}» el ${formatDiaLargoEs(fecha)}. Ese día hay: ${hay.join(', ') || 'ningún bloque'}`)
      }
      const empresa = await empresaDe(str(a.empresa))
      if (!empresa) throw new Error('dime de qué empresa es el bloque ese día')
      for (const b of elegidos) await guardarCambioDia({ fecha, inicio: b.inicio, company_id: empresa.id, tema: str(a.tema) ?? null })
      return `📅 ${formatDiaLargoEs(fecha)}: ${elegidos.map((b) => `${b.nombre} (${b.inicio})`).join(', ')} → ${empresa.name}, solo ese día. La plantilla de la semana no cambió.\n${await delDia()}`
    },
  },
  {
    name: 'nota_por_donde_iba',
    description:
      'La nota "por dónde iba" de una empresa: la que Gabby ve dentro de cada bloque de esa empresa en "Hoy te toca" y en el mensaje de las 8. Una sola nota viva por empresa. modo "leer" la muestra; "agregar" suma una línea al final sin borrar lo que hay; "reemplazar" la cambia entera (la anterior queda en el historial); "borrar" la quita. Escribe solo lo que ella dijo.',
    inputSchema: {
      type: 'object',
      properties: {
        empresa: { type: 'string', description: 'IM, PD, DATAVIA, Personal, Chelsea…' },
        modo: { type: 'string', enum: ['leer', 'agregar', 'reemplazar', 'borrar'] },
        texto: { type: 'string', description: 'Lo que va en la nota (para agregar o reemplazar).' },
      },
      required: ['empresa', 'modo'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const e = await empresaDe(str(a.empresa))
      if (!e) throw new Error('dime de qué empresa es la nota')
      const modo = str(a.modo)
      if (modo === 'leer') {
        const { data, error } = await createServerClient().from('notas_empresa').select('*').eq('company_id', e.id).maybeSingle<NotaEmpresa>()
        if (error) throw new Error(`Supabase notas_empresa: ${error.message}`)
        return data?.nota?.trim() ? `📝 Por dónde iba (${e.name}), escrita ${data.updated_at.slice(0, 10)}:\n${data.nota.trim()}` : `📝 ${e.name} no tiene nota "por dónde iba".`
      }
      if (modo === 'borrar') return await ejecutarNota({ company_id: e.id, company_name: e.name, modo: 'borrar', texto: '' })
      const texto = str(a.texto)
      if (!texto) throw new Error('dime qué escribo en la nota')
      return await ejecutarNota({ company_id: e.id, company_name: e.name, modo: modo === 'agregar' ? 'agregar' : 'reemplazar', texto: texto.slice(0, 2000) })
    },
  },
  {
    name: 'alarma_repetida',
    description:
      'Alarmas que se repiten SOLAS en el Google Calendar de Gabby, cada mes o cada semana ("el 13 de cada mes pagar la Amex", "todos los lunes a las 9"). No crean tareas. Mensual: dia_del_mes (3 a 28); si ese día cae sábado o domingo suena el viernes anterior. Semanal: dias_semana. Suenan a la hora exacta (9:00 si no dijo otra). Pedir la misma alarma (misma empresa, título y día) la actualiza, no la duplica. "borrar" quita la serie entera por su id: solo si ella lo pidió.',
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['crear', 'borrar'] },
        alarmas: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              titulo: { type: 'string', description: 'Lo que debe decir la alarma, sin la empresa.' },
              empresa: { type: 'string', description: 'IM, PD, DATAVIA, Personal, Chelsea…' },
              nota: { type: 'string', description: 'Detalle: de qué cuenta sale, montos, qué revisar.' },
              hora: { type: 'string', description: 'HH:MM en 24 h (por defecto 09:00).' },
              dia_del_mes: { type: 'number', description: 'Mensual: el día en que suena (3 a 28).' },
              dias_semana: { type: 'array', items: { type: 'string', enum: ['LU', 'MA', 'MI', 'JU', 'VI', 'SA', 'DO'] }, description: 'Semanal: qué días.' },
              desde: { type: 'string', description: 'Primera fecha posible YYYY-MM-DD (por defecto mañana).' },
            },
            required: ['titulo', 'empresa'],
            additionalProperties: false,
          },
        },
        ids: { type: 'array', items: { type: 'string' }, description: 'Para borrar: los ids que devolvió "crear".' },
      },
      required: ['accion'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      if (a.accion === 'borrar') {
        const ids = Array.isArray(a.ids) ? a.ids.filter((x): x is string => typeof x === 'string' && /^ghqr[0-9a-f]{32}$/.test(x)) : []
        if (ids.length === 0) throw new Error('dime los ids de las alarmas que borro')
        for (const id of ids) await borrarEvento(id)
        return `🗑 ${ids.length} ${ids.length === 1 ? 'alarma borrada' : 'alarmas borradas'} del calendario`
      }
      const lista = Array.isArray(a.alarmas) ? (a.alarmas as Args[]) : []
      if (lista.length === 0) throw new Error('dime qué alarmas creo')
      return (await crearAlarmasRepetidas(lista)).join('\n')
    },
  },
  {
    name: 'plantilla_semana',
    description:
      'Cambia la PLANTILLA fija de la semana (vale para todas las semanas, no solo un día): crear un bloque nuevo en un día de la semana, cambiarle horas/nombre/tema/empresa a uno que existe, o quitarlo. Úsala solo cuando Gabby pida un cambio permanente de su horario ("los sábados el bloque es de 5 a 6:45"); para un solo día usa cambiar_bloque_del_dia. Antes de quitar un bloque dile cuál y espera su OK.',
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['crear', 'cambiar', 'quitar'] },
        dia: { type: 'string', description: 'lunes, martes, miércoles, jueves, viernes, sábado o domingo.' },
        bloque: { type: 'string', description: 'Para cambiar o quitar: su nombre ("Bloque A") o su hora de inicio ("07:30").' },
        inicio: { type: 'string', description: 'HH:MM en 24 h.' },
        fin: { type: 'string', description: 'HH:MM en 24 h.' },
        nombre: { type: 'string', description: 'Nombre corto del bloque ("Mañana", "Bloque A", "Noche").' },
        tema: { type: 'string', description: 'De qué va el bloque, solo si ella lo dijo.' },
        empresa: { type: 'string', description: 'IM, PD, DATAVIA, Personal… Vacío = recibe tareas de cualquier empresa.' },
      },
      required: ['accion', 'dia'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
      const dia = DIAS.indexOf(plano(str(a.dia) ?? ''))
      if (dia < 0) throw new Error('dime el día de la semana (lunes … domingo)')
      const db = createServerClient()
      const plantilla = await cargarPlantilla()
      const accion = str(a.accion)
      const inicio = hhmm(a.inicio)
      const fin = hhmm(a.fin)
      const e = str(a.empresa) ? await empresaDe(str(a.empresa)) : null
      const delDia = async () => {
        const p = await cargarPlantilla()
        const lista = p.bloques.filter((b) => b.activo && b.dia === dia).sort((x, y) => x.inicio.localeCompare(y.inicio))
        const empresas = await cargarEmpresas()
        const n = (id: string | null) => (id ? empresas.find((c) => c.id === id)?.name.trim() ?? '' : '')
        return lista.map((b) => `• ${b.inicio}–${b.fin} ${b.nombre}${b.tema ? ` · ${b.tema}` : ''}${n(b.company_id) ? ` (${n(b.company_id)})` : ''}${b.bloqueado ? ' · no disponible' : ''}`).join('\n') || '• (sin bloques)'
      }
      const nombreDiaTxt = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][dia]
      if (accion === 'crear') {
        if (!inicio || !fin) throw new Error('dime la hora de inicio y fin (HH:MM)')
        if (fin <= inicio) throw new Error('el bloque tiene que terminar después de empezar')
        const choque = plantilla.bloques.find((b) => b.activo && b.dia === dia && b.inicio < fin && inicio < b.fin)
        if (choque) throw new Error(`se cruza con «${choque.nombre}» (${choque.inicio}–${choque.fin}) del ${nombreDiaTxt}: cámbialo o quítalo primero`)
        const { error } = await db.from('semana_bloques').insert({
          dia, inicio, fin, nombre: (str(a.nombre) ?? 'Bloque').slice(0, 60), tema: (str(a.tema) ?? '').slice(0, 200),
          company_id: e?.id ?? null, palabras: [], fijas: [], toma_tareas: true, bloqueado: false, activo: true, actualizado: new Date().toISOString(),
        })
        if (error) throw new Error(`Supabase semana_bloques: ${error.message}`)
        return `🗓️ Plantilla del ${nombreDiaTxt}: bloque nuevo ${inicio}–${fin}. Vale para todas las semanas.\n${await delDia()}`
      }
      const cual = str(a.bloque)
      if (!cual) throw new Error('dime cuál bloque: su nombre o su hora de inicio')
      const elegido = plantilla.bloques
        .filter((b) => b.activo && b.dia === dia)
        .find((b) => b.inicio === (hhmm(cual) ?? '') || plano(b.nombre) === plano(cual) || plano(b.nombre).replace(/^bloque\s+/, '') === plano(cual).replace(/^bloque\s+/, ''))
      if (!elegido) throw new Error(`no encontré «${cual}» el ${nombreDiaTxt}. Ese día hay:\n${await delDia()}`)
      if (accion === 'quitar') {
        const { error } = await db.from('semana_bloques').update({ activo: false, actualizado: new Date().toISOString() }).eq('id', elegido.id)
        if (error) throw new Error(`Supabase semana_bloques: ${error.message}`)
        return `🗓️ Plantilla del ${nombreDiaTxt}: quité «${elegido.nombre}» (${elegido.inicio}–${elegido.fin}).\n${await delDia()}`
      }
      const cambios: Record<string, unknown> = { actualizado: new Date().toISOString() }
      const ni = inicio ?? elegido.inicio
      const nf = fin ?? elegido.fin
      if (nf <= ni) throw new Error('el bloque tiene que terminar después de empezar')
      const choque = plantilla.bloques.find((b) => b.id !== elegido.id && b.activo && b.dia === dia && b.inicio < nf && ni < b.fin)
      if (choque) throw new Error(`se cruzaría con «${choque.nombre}» (${choque.inicio}–${choque.fin}): cámbialo o quítalo primero`)
      if (inicio) cambios.inicio = inicio
      if (fin) cambios.fin = fin
      if (str(a.nombre)) cambios.nombre = str(a.nombre)!.slice(0, 60)
      if (a.tema !== undefined) cambios.tema = (str(a.tema) ?? '').slice(0, 200)
      if (e) cambios.company_id = e.id
      const { error } = await db.from('semana_bloques').update(cambios).eq('id', elegido.id)
      if (error) throw new Error(`Supabase semana_bloques: ${error.message}`)
      return `🗓️ Plantilla del ${nombreDiaTxt}: cambié «${elegido.nombre}». Vale para todas las semanas.\n${await delDia()}`
    },
  },
  {
    name: 'radar',
    description:
      'La página Radar de GabbyHQ: fichas de ideas, planes y líneas de trabajo que Gabby abre para leer completas. "listar" muestra títulos y estado; "leer" muestra una ficha entera; "guardar" crea la ficha o, si ya existe una con ese título, le reemplaza el texto (respeta los saltos de línea tal cual ella los escribió). Escribe solo lo que ella dijo.',
    inputSchema: {
      type: 'object',
      properties: {
        accion: { type: 'string', enum: ['listar', 'leer', 'guardar'] },
        titulo: { type: 'string', description: 'Título de la ficha (para leer o guardar). Busca por parecido.' },
        texto: { type: 'string', description: 'Contenido completo de la ficha, con sus saltos de línea.' },
        categoria: { type: 'string', description: 'Opcional (Personal, IM, DATAVIA…).' },
        estado: { type: 'string', enum: ['idea', 'explorando', 'en progreso', 'descartado'] },
      },
      required: ['accion'],
      additionalProperties: false,
    },
    soloLectura: false,
    run: async (a) => {
      const db = createServerClient()
      const { data, error } = await db.from('radar').select('*').order('created_at', { ascending: false })
      if (error) throw new Error(`Supabase radar: ${error.message}`)
      const items = (data ?? []) as { id: string; titulo: string; descripcion: string | null; categoria: string | null; estado: string }[]
      const accion = str(a.accion)
      if (accion === 'listar') {
        if (!items.length) return '📡 El Radar está vacío.'
        return '📡 Radar:\n' + items.map((i) => `• ${i.titulo} — ${i.estado}${i.descripcion?.trim() ? '' : ' (sin texto)'}`).join('\n')
      }
      const titulo = str(a.titulo)
      if (!titulo) throw new Error('dime el título de la ficha')
      const q = plano(titulo)
      const hallada = items.find((i) => plano(i.titulo) === q) ?? items.find((i) => plano(i.titulo).includes(q) || q.includes(plano(i.titulo)))
      if (accion === 'leer') {
        if (!hallada) return `📡 No encontré «${titulo}» en el Radar.`
        return `📡 ${hallada.titulo} (${hallada.estado})\n${hallada.descripcion?.trim() || '(sin texto)'}`
      }
      const texto = typeof a.texto === 'string' ? a.texto.trim() : ''
      const estado = str(a.estado)
      const cambios: Record<string, unknown> = {}
      if (texto) cambios.descripcion = texto.slice(0, 20000)
      if (str(a.categoria)) cambios.categoria = str(a.categoria)!.slice(0, 60)
      if (estado) cambios.estado = estado
      if (hallada) {
        if (!Object.keys(cambios).length) throw new Error('dime qué le cambio a la ficha')
        const { error: e2 } = await db.from('radar').update(cambios).eq('id', hallada.id)
        if (e2) throw new Error(`Supabase radar: ${e2.message}`)
        return `📡 Actualicé «${hallada.titulo}» en el Radar.`
      }
      const { error: e3 } = await db.from('radar').insert({ titulo: titulo.slice(0, 200), estado: estado ?? 'idea', ...cambios })
      if (e3) throw new Error(`Supabase radar: ${e3.message}`)
      return `📡 Creé «${titulo}» en el Radar.`
    },
  },
]

// ── JSON-RPC ─────────────────────────────────────────────────────────────

const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05']

const INSTRUCCIONES =
  'GabbyHQ es el sistema de Gabby para sus tareas, proyectos y su semana por bloques (empresas: IM, PD, DATAVIA, Personal, Chelsea). ' +
  'Cuando te pida anotar, mover o revisar algo, hazlo aquí. Llama a "hoy" para saber la fecha en Cancún antes de calcular fechas. ' +
  'Sus reglas: toda tarea lleva empresa; lo que tiene HORA puntual va a su calendario, lo demás es tarea con fecha; todo proyecto lleva qué es "terminado", producción, pruebas y salida. ' +
  'Los correos pendientes se ven con listar_correos y se limpian con resolver_correos (no toca Gmail); antes de limpiar una cuenta entera, di cuántos son y espera su OK. ' +
  'Si un día va a trabajar otra empresa en un bloque ("mañana el Bloque A es de PD"), usa cambiar_bloque_del_dia: cambia solo ese día, nunca la plantilla. ' +
  'La nota "por dónde iba" de cada empresa (la que ve dentro de sus bloques) se lee y escribe con nota_por_donde_iba. ' +
  'Para darle una tarea a Doe, Frey o Kenny usa crear_tareas con asignar_a (y descripcion, link, inicio; fecha = entrega): le llega un correo y la ve en su página. ' +
  'No inventes tareas, pasos, fechas ni tiempos que ella no dijo: pregúntale. Después de cambiar algo, dile en una línea qué quedó.'

interface Peticion {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

/** Answers one JSON-RPC message. Null = a notification (no answer). */
export async function atender(m: Peticion): Promise<Record<string, unknown> | null> {
  const id = m.id
  const esNotificacion = id === undefined || id === null
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
  const fallo = (code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fallo(-32600, 'Invalid Request')

  switch (m.method) {
    case 'initialize': {
      const pedida = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : ''
      return ok({
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'gabbyhq', title: 'GabbyHQ', version: '1.0.0' },
        instructions: INSTRUCCIONES,
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({
        tools: HERRAMIENTAS.map((h) => ({
          name: h.name,
          title: h.name.replace(/_/g, ' '),
          description: h.description,
          inputSchema: h.inputSchema,
          annotations: { readOnlyHint: h.soloLectura, destructiveHint: h.name === 'actualizar_tarea', openWorldHint: false },
        })),
      })
    case 'tools/call': {
      const nombre = typeof m.params?.name === 'string' ? m.params.name : ''
      const h = HERRAMIENTAS.find((x) => x.name === nombre)
      if (!h) return fallo(-32602, `Unknown tool: ${nombre}`)
      const args = (m.params?.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}) as Args
      try {
        return ok({ content: [{ type: 'text', text: await h.run(args) }], isError: false })
      } catch (err) {
        // A tool that fails is a RESULT the model can read and fix, not a protocol error.
        console.warn(`[mcp] ${nombre}: ${mensajeError(err)}`)
        return ok({ content: [{ type: 'text', text: `No se pudo: ${mensajeError(err)}` }], isError: true })
      }
    }
    case 'resources/list':
      return ok({ resources: [] })
    case 'prompts/list':
      return ok({ prompts: [] })
    default:
      if (esNotificacion || m.method.startsWith('notifications/')) return null
      return fallo(-32601, `Method not found: ${m.method}`)
  }
}
