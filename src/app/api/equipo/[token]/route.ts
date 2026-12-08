import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'
import { miembroDe, miembroPorToken, tareasDe } from '@/lib/equipo'
import { sincronizarTarea } from '@/lib/google/sync'
import { allowedChatIds, escapeHtml, sendTelegram } from '@/lib/asistente/telegram'
import { cancunYmd } from '@/lib/asistente/cancun'
import { mensajeError } from '@/lib/errores'

// The member's private page: GET = her tasks; POST {task_id, accion} =
// 'terminar' (done, Gabby gets a Telegram line) or 'reabrir'.
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'

export async function GET(_req: Request, { params }: { params: { token: string } }) {
  const m = miembroPorToken(params.token)
  if (!m) return NextResponse.json({ error: 'Link no válido' }, { status: 404 })
  try {
    return NextResponse.json({ nombre: m.nombre, hoy: cancunYmd(), tareas: await tareasDe(m) })
  } catch (err) {
    return NextResponse.json({ error: mensajeError(err) }, { status: 500 })
  }
}

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const m = miembroPorToken(params.token)
  if (!m) return NextResponse.json({ error: 'Link no válido' }, { status: 404 })
  try {
    const b = await request.json().catch(() => ({}))
    const id = typeof b?.task_id === 'string' ? b.task_id : ''
    const accion = b?.accion === 'reabrir' ? 'reabrir' : 'terminar'
    const db = createServerClient()
    const { data: t, error } = await db.from('tasks').select('id, text, esperando_a, done').eq('id', id).maybeSingle<{ id: string; text: string; esperando_a: string | null; done: boolean }>()
    if (error) throw new Error(error.message)
    if (!t || miembroDe(t.esperando_a)?.clave !== m.clave) return NextResponse.json({ error: 'Esa tarea no es tuya' }, { status: 403 })
    const { error: e2 } = await db.from('tasks').update({ done: accion === 'terminar' }).eq('id', id)
    if (e2) throw new Error(e2.message)
    await sincronizarTarea(id).catch(() => null)
    if (accion === 'terminar' && !t.done) {
      for (const chat of allowedChatIds()) {
        await sendTelegram(chat, `✅ <b>${escapeHtml(m.nombre)}</b> terminó: ${escapeHtml(t.text)}`, { html: true, tag: 'equipo-terminada' }).catch(() => null)
      }
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: mensajeError(err) }, { status: 500 })
  }
}
