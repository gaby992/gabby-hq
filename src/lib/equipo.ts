// 👥 Equipo: Doe and Frey get their own private page (/e/<token>) with only
// the tasks Gabby hands them, a calendar, and a "✅ Terminada" button. No new
// table: a team task is a normal task with estado 'esperando' and
// esperando_a = the member's name, so it also sits in Gabby's ⏳ column.
// The private link is an HMAC of the member's key — no passwords to share.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServerClient } from '@/lib/supabase-server'
import { enviarCorreo } from '@/lib/google/enviar'
import { formatVenceEs } from '@/lib/asistente/cancun'

export interface Miembro {
  clave: string
  nombre: string
  email: string
  /** Other ways Gabby writes the name ("Freymar"). */
  alias: string[]
}

export const MIEMBROS: Miembro[] = [
  { clave: 'doe', nombre: 'Doe', email: 'cucurrumaxu@gmail.com', alias: ['doe'] },
  { clave: 'frey', nombre: 'Frey', email: 'freymarcaldera@gmail.com', alias: ['frey', 'freymar'] },
  { clave: 'kenny', nombre: 'Kenny', email: 'yenyyoaena@gmail.com', alias: ['kenny', 'keny'] },
]

/** The account the "nueva tarea" mail goes out from (a connected Google account with Gmail). */
export const REMITENTE = process.env.EQUIPO_REMITENTE || 'gabriela@interactivemarketing.net'

function appUrl(): string {
  return (process.env.APP_URL ?? 'https://gabby-hq.vercel.app').replace(/\/$/, '')
}

const plano = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** A member's own personal task: only she sees it (not Gabby's board nor 👥 Equipo). */
export function esPersonal(esperandoA: string | null | undefined): boolean {
  return /\(personal\)/i.test(esperandoA ?? '')
}

export function miembroDe(nombre: string | null | undefined): Miembro | null {
  if (!nombre) return null
  const n = plano(nombre)
  return MIEMBROS.find((m) => m.alias.some((a) => n === a || n.startsWith(`${a} `) || n.startsWith(`${a}(`))) ?? null
}

export function tokenDe(m: Miembro): string {
  const seed = process.env.API_SECRET_SEED || process.env.MCP_SECRET || 'gabbyhq'
  return createHmac('sha256', seed).update(`equipo:${m.clave}`).digest('hex').slice(0, 24)
}

export function miembroPorToken(token: string): Miembro | null {
  for (const m of MIEMBROS) {
    const t = tokenDe(m)
    if (t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token))) return m
  }
  return null
}

export function linkDe(m: Miembro): string {
  return `${appUrl()}/e/${tokenDe(m)}`
}

export interface TareaEquipo {
  id: string
  text: string
  notes: string | null
  link_url: string | null
  start_date: string | null
  due_date: string | null
  done: boolean
  completed_at: string | null
  esperando_a: string | null
  company: { name: string } | null
}

const COLS = 'id, text, notes, link_url, start_date, due_date, done, completed_at, esperando_a, company:companies(name)'

/** Open tasks of a member, plus the ones finished in the last `dias` days. */
export async function tareasDe(m: Miembro, dias = 30, conPersonales = true): Promise<TareaEquipo[]> {
  const db = createServerClient()
  const { data, error } = await db.from('tasks').select(COLS).eq('estado', 'esperando').order('due_date', { ascending: true, nullsFirst: false }).limit(500)
  if (error) throw new Error(`Supabase tasks: ${error.message}`)
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString()
  return ((data as unknown as TareaEquipo[]) ?? []).filter(
    (t) => miembroDe(t.esperando_a)?.clave === m.clave && (conPersonales || !esPersonal(t.esperando_a)) && (!t.done || (t.completed_at ?? '') >= desde),
  )
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

function conLinks(s: string): string {
  return esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#7F77DD">$1</a>').replace(/\n/g, '<br>')
}

/** The "nueva tarea" mail to the member. Returns a one-line result for the caller. */
export async function avisarAsignacion(taskId: string): Promise<string> {
  const { data, error } = await createServerClient().from('tasks').select(COLS).eq('id', taskId).maybeSingle()
  if (error || !data) return `⚠️ no pude leer la tarea para avisar${error ? `: ${error.message}` : ''}`
  const t = data as unknown as TareaEquipo
  const m = miembroDe(t.esperando_a)
  if (!m) return ''
  const filas = [
    t.start_date ? `<p style="margin:4px 0"><b>Inicio:</b> ${esc(formatVenceEs(t.start_date))}</p>` : '',
    t.due_date ? `<p style="margin:4px 0"><b>Entrega:</b> ${esc(formatVenceEs(t.due_date))}</p>` : '',
    t.notes?.trim() ? `<p style="margin:12px 0 4px"><b>Descripción:</b></p><p style="margin:0">${conLinks(t.notes.trim())}</p>` : '',
    t.link_url ? `<p style="margin:12px 0 4px"><b>Link:</b> <a href="${esc(t.link_url)}" style="color:#7F77DD">${esc(t.link_url)}</a></p>` : '',
  ].join('')
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:560px">
<p>Hola ${esc(m.nombre)} 👋</p>
<p>Gabby te asignó una tarea nueva:</p>
<div style="border:1px solid #ddd;border-radius:10px;padding:14px 16px;margin:12px 0">
<p style="margin:0 0 8px;font-size:17px"><b>${esc(t.text)}</b></p>${filas}
</div>
<p><a href="${linkDe(m)}" style="display:inline-block;background:#7F77DD;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ver mis tareas</a></p>
<p style="color:#888;font-size:12px">Cuando la termines, márcala con ✅ Terminada en tu página y Gabby lo ve al instante.</p>
</div>`
  try {
    await enviarCorreo(REMITENTE, m.email, `Nueva tarea: ${t.text}`, html)
    return `📧 aviso enviado a ${m.nombre} (${m.email})`
  } catch (err) {
    return `⚠️ la tarea quedó, pero no pude mandar el correo a ${m.nombre}: ${err instanceof Error ? err.message : String(err)}`
  }
}

/**
 * "@Doe Título ¦ desc: … ¦ link: https://… ¦ inicio: 2026-12-08" — the
 * connector's short way to hand a task over through crear_tareas.
 */
export function parsearAsignacion(titulo: string): { miembro: Miembro; titulo: string; descripcion: string | null; link: string | null; inicio: string | null; fija: boolean } | null {
  const m = /^@(\S+)\s+([\s\S]+)$/.exec(titulo.trim())
  if (!m) return null
  const miembro = miembroDe(m[1])
  if (!miembro) return null
  const partes = m[2].split('¦').map((x) => x.trim())
  let descripcion: string | null = null
  let link: string | null = null
  let inicio: string | null = null
  let fija = false
  for (const p of partes.slice(1)) {
    if (/^(fija|mensual)$/i.test(p)) {
      fija = true
      continue
    }
    const kv = /^(desc|descripcion|descripción|link|inicio)\s*:\s*([\s\S]*)$/i.exec(p)
    if (!kv) continue
    const k = plano(kv[1])
    if (k.startsWith('desc')) descripcion = kv[2].trim() || null
    else if (k === 'link') link = kv[2].trim() || null
    else if (k === 'inicio' && /^\d{4}-\d{2}-\d{2}$/.test(kv[2].trim())) inicio = kv[2].trim()
  }
  return { miembro, titulo: partes[0], descripcion, link, inicio, fija }
}

/**
 * 8:00 am (with Gabby's alarm): each member gets one mail with the tasks that
 * START or are DUE today — this is how the monthly fixed tasks reach them on
 * their day without a mail the day they were scheduled.
 */
export async function avisarDiaEquipo(hoy: string): Promise<string[]> {
  const out: string[] = []
  for (const m of MIEMBROS) {
    try {
      const del = (await tareasDe(m, 0)).filter((t) => !t.done && (t.start_date === hoy || t.due_date === hoy))
      if (del.length === 0) continue
      const filas = del
        .map((t) => `<li style="margin:6px 0"><b>${esc(t.text)}</b>${t.due_date === hoy ? ' — <span style="color:#c0392b">se entrega hoy</span>' : ' — empieza hoy'}${t.due_date && t.due_date !== hoy ? ` (entrega ${esc(formatVenceEs(t.due_date))})` : ''}</li>`)
        .join('')
      const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:560px">
<p>Buenos días ${esc(m.nombre)} ☀️</p><p>Esto te toca hoy:</p><ul style="padding-left:18px">${filas}</ul>
<p><a href="${linkDe(m)}" style="display:inline-block;background:#7F77DD;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ver mis tareas</a></p></div>`
      await enviarCorreo(REMITENTE, m.email, `Hoy te toca: ${del.length === 1 ? del[0].text : `${del.length} tareas`}`, html)
      out.push(`${m.nombre}: ${del.length}`)
    } catch (err) {
      out.push(`${m.nombre}: error ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return out
}
