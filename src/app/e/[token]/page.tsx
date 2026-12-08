'use client'

import { useCallback, useEffect, useState } from 'react'
import { Calendario, TarjetaTarea, type TareaVista } from '@/components/EquipoVista'

// The private page of a team member (Doe, Frey): only her tasks, a calendar,
// and ✅ Terminada. The link itself is the key — no login.

export default function PaginaEquipo({ params }: { params: { token: string } }) {
  const [nombre, setNombre] = useState('')
  const [hoy, setHoy] = useState('')
  const [tareas, setTareas] = useState<TareaVista[] | null>(null)
  const [error, setError] = useState('')
  const [vista, setVista] = useState<'tareas' | 'calendario'>('tareas')
  const [ocupado, setOcupado] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`/api/equipo/${params.token}`, { cache: 'no-store' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'No pude cargar tus tareas')
      setNombre(j.nombre)
      setHoy(j.hoy)
      setTareas(j.tareas)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [params.token])
  useEffect(() => { cargar() }, [cargar])

  async function accion(id: string, a: 'terminar' | 'reabrir') {
    setOcupado(id)
    try {
      const res = await fetch(`/api/equipo/${params.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task_id: id, accion: a }) })
      if (!res.ok) throw new Error((await res.json()).error ?? 'No se pudo guardar')
      await cargar()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOcupado(null)
    }
  }

  const pendientes = (tareas ?? []).filter((t) => !t.done)
  const hechas = (tareas ?? []).filter((t) => t.done).sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))

  return (
    <main className="max-w-4xl w-full mx-auto px-4 py-8 space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{nombre ? `Hola, ${nombre} 👋` : 'Mis tareas'}</h1>
        <p className="text-sm text-[#9a9a9a]">Tus tareas de parte de Gabby. Cuando termines una, dale ✅ Terminada.</p>
      </header>

      <div className="flex gap-2">
        {(['tareas', 'calendario'] as const).map((v) => (
          <button key={v} onClick={() => setVista(v)} className={`px-3 py-1.5 rounded-lg text-sm ${vista === v ? 'bg-[#7F77DD] text-white' : 'bg-[#1c1c1c] border border-[#2a2a2a] text-[#cfcfcf]'}`}>
            {v === 'tareas' ? `📋 Tareas${tareas ? ` (${pendientes.length})` : ''}` : '📅 Calendario'}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}
      {tareas === null && !error && <p className="text-sm text-[#666666]">Cargando…</p>}

      {tareas && vista === 'tareas' && (
        <div className="space-y-6">
          <section className="space-y-3">
            {pendientes.length === 0 && <p className="text-sm text-[#9a9a9a]">No tienes tareas pendientes ✨</p>}
            {pendientes.map((t) => <TarjetaTarea key={t.id} t={t} hoy={hoy} onTerminar={(id) => accion(id, 'terminar')} ocupado={ocupado === t.id} />)}
          </section>
          {hechas.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#9a9a9a]">✅ Terminadas (últimos 30 días)</h2>
              {hechas.map((t) => <TarjetaTarea key={t.id} t={t} hoy={hoy} onReabrir={(id) => accion(id, 'reabrir')} ocupado={ocupado === t.id} />)}
            </section>
          )}
        </div>
      )}

      {tareas && vista === 'calendario' && <Calendario tareas={tareas} hoy={hoy} />}
    </main>
  )
}
