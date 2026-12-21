import { NextResponse } from 'next/server'
import { ALERTAS_TELEGRAM_PAUSADAS } from '@/lib/asistente/pausa'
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
    const { data: emp } = await createServerClient().from('companies').select('name').order('name')
    const empresas = ((emp as { name: string }[] | null) ?? []).map((c) => c.name).filter((n) => !/^personal$/i.test(n))
    return NextResponse.json({ nombre: m.nombre, hoy: cancunYmd(), tareas: await tareasDe(m), empresas })
  } catch (err) {
    return NextResponse.json({ error: mensajeError(err) }, { status: 500 })
  }
}

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const m = miembroPorToken(params.token)
  if (!m) return NextResponse.json({ error: 'Link no válido' }, { status: 404 })
  try {
    const b = await request.json().catch(() => ({}))
    if (b?.accion === 'crear') {
      const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
      const titulo = typeof b.titulo === 'string' ? b.titulo.trim().slice(0, 300) : ''
      if (!titulo) return NextResponse.json({ error: 'Ponle un título' }, { status: 400 })
      if (b.tipo === 'gabby') {
        // A task FOR Gabby: lands in her own list (not "esperando"), with who sent it.
        const db = createServerClient()
        const empresa = typeof b.empresa === 'string' ? b.empresa.trim() : ''
        const { data: c } = empresa ? await db.from('companies').select('id, name').ilike('name', empresa).maybeSingle<{ id: string; name: string }>() : { data: null }
        if (!c) return NextResponse.json({ error: 'Elige la empresa' }, { status: 400 })
        const desc = typeof b.descripcion === 'string' && b.descripcion.trim() ? b.descripcion.trim().slice(0, 5000) : ''
        const { data: nuevaT, error: eg } = await db.from('tasks').insert({
          text: titulo,
          notes: `📨 De ${m.nombre}${desc ? `\n\n${desc}` : ''}`,
          link_url: typeof b.link === 'string' && b.link.trim() ? b.link.trim().slice(0, 1000) : null,
          start_date: ymd(b.inicio),
          due_date: ymd(b.entrega),
          priority: 'normal',
          importante: false,
          done: false,
          company_id: c.id,
        }).select('id').single<{ id: string }>()
        if (eg) throw new Error(eg.message)
        await sincronizarTarea(nuevaT.id).catch(() => null)
        const fecha = ymd(b.entrega)
        for (const chat of ALERTAS_TELEGRAM_PAUSADAS ? [] : allowedChatIds()) {
          await sendTelegram(chat, `📨 <b>${escapeHtml(m.nombre)}</b> te pasó una tarea (${escapeHtml(c.name)}): ${escapeHtml(titulo)}${fecha ? ` · para el ${fecha}` : ''}`, { html: true, tag: 'equipo-para-gabby' }).catch(() => null)
        }
        return NextResponse.json({ ok: true, paraGabby: true })
      }
      const personal = b.tipo === 'personal'
      const { error: ec } = await createServerClient().from('tasks').insert({
        text: titulo,
        notes: typeof b.descripcion === 'string' && b.descripcion.trim() ? b.descripcion.trim().slice(0, 5000) : null,
        link_url: typeof b.link === 'string' && b.link.trim() ? b.link.trim().slice(0, 1000) : null,
        start_date: ymd(b.inicio),
        due_date: ymd(b.entrega),
        priority: 'normal',
        importante: false,
        done: false,
        estado: 'esperando',
        esperando_a: personal ? `${m.nombre} (personal)` : m.nombre,
      })
      if (ec) throw new Error(ec.message)
      return NextResponse.json({ ok: true })
    }
    const id = typeof b?.task_id === 'string' ? b.task_id : ''
    const accion = b?.accion === 'reabrir' ? 'reabrir' : 'terminar'
    const db = createServerClient()
    const { data: t, error } = await db.from('tasks').select('id, text, esperando_a, done').eq('id', id).maybeSingle<{ id: string; text: string; esperando_a: string | null; done: boolean }>()
    if (error) throw new Error(error.message)
    if (!t || miembroDe(t.esperando_a)?.clave !== m.clave) return NextResponse.json({ error: 'Esa tarea no es tuya' }, { status: 403 })
    const { error: e2 } = await db.from('tasks').update({ done: accion === 'terminar' }).eq('id', id)
    if (e2) throw new Error(e2.message)
    await sincronizarTarea(id).catch(() => null)
    if (!ALERTAS_TELEGRAM_PAUSADAS && accion === 'terminar' && !t.done && !/\(personal\)/i.test(t.esperando_a ?? '')) {
      for (const chat of allowedChatIds()) {
        await sendTelegram(chat, `✅ <b>${escapeHtml(m.nombre)}</b> terminó: ${escapeHtml(t.text)}`, { html: true, tag: 'equipo-terminada' }).catch(() => null)
      }
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: mensajeError(err) }, { status: 500 })
  }
}
