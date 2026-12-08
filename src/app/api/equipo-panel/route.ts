import { NextResponse } from 'next/server'
import { isValidSession } from '@/lib/session'
import { MIEMBROS, linkDe, tareasDe } from '@/lib/equipo'
import { mensajeError } from '@/lib/errores'

// Gabby's 👥 Equipo page: each member with her private link, open and finished tasks.
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'

export async function GET() {
  if (!(await isValidSession())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const miembros = await Promise.all(
      MIEMBROS.map(async (m) => ({ nombre: m.nombre, email: m.email, link: linkDe(m), tareas: await tareasDe(m, 14, false) })),
    )
    return NextResponse.json({ miembros })
  } catch (err) {
    return NextResponse.json({ error: mensajeError(err) }, { status: 500 })
  }
}
