import { NextResponse } from 'next/server'
import { ALERTAS_TELEGRAM_PAUSADAS } from '@/lib/asistente/pausa'
import { isCronAuthorized } from '@/lib/asistente/cron-auth'
import { enviarRecordatoriosVencidos } from '@/lib/asistente/recordatorios'
import { mensajeError } from '@/lib/errores'

// Vercel Cron → GET here every 5 minutes (see vercel.json): sends Gabby's own
// alarms whose time has come. Same CRON_SECRET as the two daily alarms. No
// retry loop: whatever fails stays pending and the next run picks it up.
export const dynamic = 'force-dynamic'
// GET-only handler: without this, Next 14 caches every fetch (Supabase, Google) in its Data Cache.
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (ALERTAS_TELEGRAM_PAUSADAS) return NextResponse.json({ ok: true, pausada: true })
  try {
    const r = await enviarRecordatoriosVencidos()
    if (r.vencidos > 0) console.log(`[recordatorios] vencidos ${r.vencidos} · enviados ${r.enviados} · fallidos ${r.fallidos}`)
    return NextResponse.json({ ok: r.fallidos === 0, ...r }, { status: r.fallidos === 0 ? 200 : 500 })
  } catch (err) {
    const error = mensajeError(err)
    console.error(`[recordatorios] error: ${error}`)
    return NextResponse.json({ ok: false, error }, { status: 500 })
  }
}
