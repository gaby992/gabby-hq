import { NextResponse } from 'next/server'
import { ALERTAS_TELEGRAM_PAUSADAS } from '@/lib/asistente/pausa'
import { isCronAuthorized } from '@/lib/asistente/cron-auth'
import { ejecutarAlarma } from '@/lib/asistente/alarmas'
import { enviarResumenChelsea } from '@/lib/asistente/canal-chelsea'
import { mensajeError } from '@/lib/errores'
import { avisarDiaEquipo } from '@/lib/equipo'
import { cancunYmd } from '@/lib/asistente/cancun'

// Vercel Cron → GET here (see vercel.json). Also callable by hand with
// `?test=1` and the same Bearer header. Never cached, and long enough to
// survive the 30 s retry.
export const dynamic = 'force-dynamic'
// GET-only handler: without this, Next 14 caches every fetch (Supabase, Google) in its Data Cache.
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const test = new URL(request.url).searchParams.get('test') === '1'
  console.log(`[alarma-manana] inicio (${test ? 'manual' : 'cron'})`)

  // Fase 18: el resumen de Chelsea va a su canal (si está configurado). Nunca tumba la alarma de Gabby.
  const chelsea = await enviarResumenChelsea({ test })
  if (chelsea) console.log(`[alarma-manana] canal de Chelsea: ${chelsea.correos} correos · ${chelsea.paraChelsea} para Chelsea · ${chelsea.tareas} tareas`)

  // 👥 Equipo: Doe y Frey reciben su correo de lo que empieza o se entrega hoy. Nunca tumba la alarma.
  if (!test) {
    const eq = await avisarDiaEquipo(cancunYmd()).catch((err) => [`error ${mensajeError(err)}`])
    if (eq.length) console.log(`[alarma-manana] equipo: ${eq.join(' · ')}`)
  }

  try {
    if (ALERTAS_TELEGRAM_PAUSADAS && !test) {
      console.log('[alarma-manana] pausada (alertas de Telegram en pausa)')
      return NextResponse.json({ ok: true, pausada: true })
    }
    const r = await ejecutarAlarma('manana', { test })
    return NextResponse.json({ ok: true, ...r, test })
  } catch (err) {
    const error = mensajeError(err)
    return NextResponse.json({ ok: false, tipo: 'manana', error, test }, { status: 500 })
  }
}
