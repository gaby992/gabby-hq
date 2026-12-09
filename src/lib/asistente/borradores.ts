// A draft is a task the bot understood only partly (no company, or no
// priority). It lives in `bot_borradores` until the inline button that
// completes it arrives — at most 10 minutes, and only one per chat: a new
// message replaces whatever was pending.

import { createServerClient } from '@/lib/supabase-server'
import type { NotaParsed, TareaParsed } from '@/lib/parser'
import type { AccionParams } from './acciones'
import type { AccionResuelta } from './plan'
import type { OpcionDuda } from './correcciones'
import type { SugerenciaDraft } from './sugerencias'
import type { OrganizarDraft } from './organizar'
import type { Repeticion } from '@/lib/google/calendar'

/**
 * What waits in a draft. Tasks are stored flat (the phase 2 shape, no `tipo`);
 * notes and actions carry a discriminator.
 *   accion    → buttons to pick ONE of `candidatos`
 *   confirmar → [Sí, borrar] [No] over `ids`
 * Fase 4 (the interpreter):
 *   plan        → [✅ Hacer todo] [✏️ No, corrijo] over resolved actions
 *   plan_duda   → buttons for an ambiguous correction of that plan
 *   elegir      → one interpreted action whose ref matched 2–5 tasks
 *   alarma_hora → "alarma …" without an hour: [9am] [12pm] [3pm] [6pm]
 *   aclarar     → "No te entendí": [Tarea nueva] [Orden] [Alarma]
 */
export type BorradorParsed =
  | (TareaParsed & { tipo?: 'tarea' })
  | { tipo: 'nota'; nota: NotaParsed }
  | { tipo: 'accion'; params: AccionParams; candidatos: string[] }
  | { tipo: 'confirmar'; params: AccionParams; ids: string[] }
  | { tipo: 'plan'; acciones: AccionResuelta[] }
  /** Ajuste 7-G: a correction that could mean two things — the plan waits while she picks. */
  | { tipo: 'plan_duda'; acciones: AccionResuelta[]; opciones: OpcionDuda[] }
  | { tipo: 'elegir'; accion: AccionResuelta; candidatos: string[] }
  | { tipo: 'alarma_hora'; texto: string; fecha: string | null; repetir?: Repeticion | null }
  | { tipo: 'aclarar'; texto: string }
  /** Fase 5-B: "ponla en calendar" on a task without an hour: [9am] [12pm] [3pm] [6pm] [todo el día]. */
  | { tipo: 'calendar_hora'; task_id: string; texto: string }
  /** Ajuste 9c-1: "correos de X" where X matches none or several accounts: [IM Chelsea] [IM Gabby]… (or typed). */
  | { tipo: 'cuenta_correo'; cuenta_ids: string[]; importante: boolean }
  /** Fase 7: one suggestion with buttons, and the guided "organízame" session. */
  | SugerenciaDraft
  | OrganizarDraft

export const BORRADOR_TTL_MS = 10 * 60 * 1000
/** "organízame" takes longer than a button tap. */
export const ORGANIZAR_TTL_MS = 30 * 60 * 1000
/** 🎙️ A meeting's promises wait for her OK longer: she may tap hours after the call. */
export const REUNION_TTL_MS = 12 * 60 * 60 * 1000

export interface Borrador {
  id: string
  chat_id: number
  texto: string
  parsed: BorradorParsed
  created_at: string
}

/** The 8 hex chars that travel inside callback_data to tie a tap to its draft. */
export function nonceDe(id: string): string {
  return id.replace(/-/g, '').slice(0, 8)
}

export async function crearBorrador(chatId: number, texto: string, parsed: BorradorParsed): Promise<Borrador> {
  const db = createServerClient()
  // One live draft per chat.
  await db.from('bot_borradores').delete().eq('chat_id', chatId)
  const { data, error } = await db
    .from('bot_borradores')
    .insert({ chat_id: chatId, texto, parsed })
    .select()
    .single<Borrador>()
  if (error) throw new Error(`Supabase bot_borradores: ${error.message}`)
  return data
}

/** The chat's pending draft, or null if there is none or it is older than 10 min. */
export async function borradorVigente(chatId: number): Promise<Borrador | null> {
  const db = createServerClient()
  const { data, error } = await db
    .from('bot_borradores')
    .select('*')
    .eq('chat_id', chatId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<Borrador>()
  if (error) throw new Error(`Supabase bot_borradores: ${error.message}`)
  if (!data) return null
  const ttl = data.parsed && 'tipo' in data.parsed && data.parsed.tipo === 'organizar' ? ORGANIZAR_TTL_MS : data.texto?.startsWith('[reunión]') ? REUNION_TTL_MS : BORRADOR_TTL_MS
  if (Date.now() - new Date(data.created_at).getTime() > ttl) return null
  return data
}

export async function actualizarBorrador(id: string, parsed: BorradorParsed): Promise<void> {
  const db = createServerClient()
  const { error } = await db.from('bot_borradores').update({ parsed }).eq('id', id)
  if (error) throw new Error(`Supabase bot_borradores: ${error.message}`)
}

export async function borrarBorrador(id: string): Promise<void> {
  const db = createServerClient()
  await db.from('bot_borradores').delete().eq('id', id)
}
