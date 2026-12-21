import { NextResponse } from 'next/server'
import { isValidSession } from '@/lib/session'
import { createServerClient } from '@/lib/supabase-server'
import { ejecutarAccion } from '@/lib/asistente/acciones'
import { correoAHorizonte, esHorizonte, limpiarQuien, moverTarea } from '@/lib/asistente/esperando'
import { correosRecientes } from '@/lib/correo/pendientes'
import { cargarCuentas } from '@/lib/correo/cuentas'
import { listarPagos } from '@/lib/asistente/pagos'
import { mensajeError } from '@/lib/errores'
import { quitarLineaNota } from '@/lib/notas'
import type { Company, NotaEmpresa, RadarItem, Task } from '@/types'

// Fase 9: the board at /hoy. GET is everything the page shows (tasks with
// company and subtasks, companies, notes, radar, the pending mail of the
// active accounts); POST is every action a drag or a tap does — the SAME
// functions the bot runs (moverTarea, ejecutarAccion, decidirCorreo), so
// the browser never writes to Supabase on its own for the board.
// Session-guarded: the middleware lets /api/* through.
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'
export const maxDuration = 30

export async function GET() {
  if (!(await isValidSession())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const db = createServerClient()
    const [tasksRes, companiesRes, notasRes, radarRes, cuentas, correos, pagos] = await Promise.all([
      db.from('tasks').select('*, company:companies(*), subtasks(*)').eq('done', false).order('created_at', { ascending: false }),
      db.from('companies').select('*').order('name'),
      db.from('notas_empresa').select('*'),
      db.from('radar').select('*').order('created_at', { ascending: false }),
      cargarCuentas().catch((err) => {
        console.error(`[hoy] cuentas: ${mensajeError(err)}`)
        return []
      }),
      // Pending = waiting on Gabby (nuevo) or handed to Chelsea. Never the body.
      correosRecientes({ estados: ['nuevo', 'para_chelsea'], dias: 14, max: 200 }),
      // Fase 9b: active recurring payments, painted on their day in the Calendario view.
      listarPagos().catch((err) => {
        console.error(`[hoy] pagos: ${mensajeError(err)}`)
        return []
      }),
    ])
    if (tasksRes.error) throw new Error(`Supabase tasks: ${tasksRes.error.message}`)
    if (companiesRes.error) throw new Error(`Supabase companies: ${companiesRes.error.message}`)
    // Notes and radar are optional: an unrun migration must not blank the board.
    if (notasRes.error) console.error(`[hoy] notas_empresa: ${notasRes.error.message}`)
    if (radarRes.error) console.error(`[hoy] radar: ${radarRes.error.message}`)
    const activas = new Set(cuentas.filter((c) => c.activa).map((c) => c.id))
    return NextResponse.json({
      tasks: (tasksRes.data as Task[]) ?? [],
      companies: (companiesRes.data as Company[]) ?? [],
      notas: (notasRes.data as NotaEmpresa[]) ?? [],
      radar: (radarRes.data as RadarItem[]) ?? [],
      notas_error: notasRes.error?.message ?? null,
      correos: correos.filter((c) => activas.has(c.cuenta_id)),
      cuentas: cuentas.map((c) => ({ id: c.id, nombre: c.nombre, duena: c.duena, activa: c.activa, company_id: c.conexion?.company_id ?? null })),
      pagos,
    })
  } catch (err) {
    const error = mensajeError(err)
    console.error(`[hoy] GET: ${error}`)
    return NextResponse.json({ error }, { status: 500 })
  }
}

export async function POST(request: Request) {
  if (!(await isValidSession())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await request.json().catch(() => ({}))
  const accion = typeof b?.accion === 'string' ? b.accion : ''
  try {
    if (accion === 'mover') {
      const taskId = typeof b.task_id === 'string' ? b.task_id : ''
      if (!taskId || !esHorizonte(b.destino)) return NextResponse.json({ error: 'task_id y destino requeridos' }, { status: 400 })
      const texto = await moverTarea([taskId], b.destino, { esperando_a: limpiarQuien(b.esperando_a) })
      return NextResponse.json({ ok: true, texto })
    }
    if (accion === 'completar') {
      const taskId = typeof b.task_id === 'string' ? b.task_id : ''
      if (!taskId) return NextResponse.json({ error: 'task_id requerido' }, { status: 400 })
      // "listo": done = true, the Calendar event goes, same wording as the bot.
      const texto = await ejecutarAccion({ accion: 'listo' }, [taskId])
      return NextResponse.json({ ok: true, texto })
    }
    if (accion === 'cerrar_linea') {
      // 21 dic 2026: ✓ on "Lo dejaste a medias": closes its task (or leaves a done one, so it counts in Logrado hoy) and takes the line out of the note.
      const companyId = typeof b.company_id === 'string' ? b.company_id : ''
      const linea = typeof b.linea === 'string' ? b.linea.trim().slice(0, 1000) : ''
      const taskId = typeof b.task_id === 'string' ? b.task_id : ''
      if (!companyId || !linea) return NextResponse.json({ error: 'company_id y linea requeridos' }, { status: 400 })
      const db = createServerClient()
      if (!(await quitarLineaNota(companyId, linea, db))) return NextResponse.json({ error: 'Esa línea ya no está en la nota. Recarga la página.' }, { status: 409 })
      if (taskId) await ejecutarAccion({ accion: 'listo' }, [taskId])
      else if (b.ya_hecha !== true) {
        const { data: t, error } = await db.from('tasks').insert({ text: linea, priority: 'normal', importante: false, done: false, company_id: companyId }).select('id').single<{ id: string }>()
        if (error) throw new Error(`Supabase tasks: ${error.message}`)
        // Insert open, then close: the trigger stamps completed_at on the change.
        const { error: e2 } = await db.from('tasks').update({ done: true }).eq('id', t.id)
        if (e2) throw new Error(`Supabase tasks: ${e2.message}`)
      }
      return NextResponse.json({ ok: true, texto: `✓ Cerrado: ${linea}` })
    }
    if (accion === 'fecha') {
      // Fase 9b: a task dragged to a day in the calendar. Same edit the bot runs for "paypal para el viernes": the hour stays.
      const taskId = typeof b.task_id === 'string' ? b.task_id : ''
      const fecha = typeof b.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha) ? b.fecha : ''
      if (!taskId || !fecha) return NextResponse.json({ error: 'task_id y fecha (YYYY-MM-DD) requeridos' }, { status: 400 })
      const texto = await ejecutarAccion({ accion: 'editar', cambios: { due_date: fecha } }, [taskId])
      return NextResponse.json({ ok: true, texto })
    }
    if (accion === 'empresa') {
      // Fase 9b: the "sin empresa" badge. Same edit as "la 5 es de PD".
      const taskId = typeof b.task_id === 'string' ? b.task_id : ''
      const companyId = typeof b.company_id === 'string' ? b.company_id : ''
      if (!taskId || !companyId) return NextResponse.json({ error: 'task_id y company_id requeridos' }, { status: 400 })
      const { data: c } = await createServerClient().from('companies').select('id, name').eq('id', companyId).maybeSingle<{ id: string; name: string }>()
      if (!c) return NextResponse.json({ error: 'empresa no encontrada' }, { status: 404 })
      const texto = await ejecutarAccion({ accion: 'editar', cambios: { company_id: c.id, company_name: c.name.trim() } }, [taskId])
      return NextResponse.json({ ok: true, texto })
    }
    if (accion === 'correo') {
      const correoId = typeof b.correo_id === 'string' ? b.correo_id : ''
      const destino = b.destino
      if (!correoId || !['hoy', 'manana', 'esperando'].includes(destino)) return NextResponse.json({ error: 'correo_id y destino (hoy | manana | esperando) requeridos' }, { status: 400 })
      const r = await correoAHorizonte(correoId, destino)
      return NextResponse.json({ ok: true, texto: r.texto, task_id: r.task_id })
    }
    return NextResponse.json({ error: 'acción inválida' }, { status: 400 })
  } catch (err) {
    const error = mensajeError(err)
    console.error(`[hoy] POST ${accion}: ${error}`)
    return NextResponse.json({ error }, { status: 500 })
  }
}
