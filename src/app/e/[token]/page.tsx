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
  const [form, setForm] = useState(false)
  const [nueva, setNueva] = useState({ titulo: '', descripcion: '', link: '', inicio: '', entrega: '', tipo: 'trabajo', empresa: '' })
  const [empresas, setEmpresas] = useState<string[]>([])
  const [aviso, setAviso] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function crear(e: React.FormEvent) {
    e.preventDefault()
    if (!nueva.titulo.trim()) return
    setGuardando(true)
    try {
      const res = await fetch(`/api/equipo/${params.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'crear', ...nueva }) })
      if (!res.ok) throw new Error((await res.json()).error ?? 'No se pudo guardar')
      const fueAGabby = nueva.tipo === 'gabby'
      setNueva({ titulo: '', descripcion: '', link: '', inicio: '', entrega: '', tipo: 'trabajo', empresa: '' })
      setForm(false)
      setAviso(fueAGabby ? '📨 Listo, ya se la pasé a Gabby' : '')
      await cargar()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGuardando(false)
    }
  }

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`/api/equipo/${params.token}`, { cache: 'no-store' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'No pude cargar tus tareas')
      setNombre(j.nombre)
      setHoy(j.hoy)
      setTareas(j.tareas)
      setEmpresas(j.empresas ?? [])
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
          {aviso && <p className="text-sm text-[#7fd1a8]">{aviso}</p>}
          {!form ? (
            <button onClick={() => { setForm(true); setAviso('') }} className="px-3 py-2 rounded-lg bg-[#1f1d33] text-[#b5b0ef] text-sm font-medium hover:bg-[#2a2650]">
              + Agregar una tarea
            </button>
          ) : (
            <form onSubmit={crear} className="rounded-xl border border-[#2a2a2a] bg-[#161616] p-4 space-y-3">
              <input autoFocus value={nueva.titulo} onChange={(e) => setNueva({ ...nueva, titulo: e.target.value })} placeholder="Título de la tarea" className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#7F77DD]" />
              <textarea value={nueva.descripcion} onChange={(e) => setNueva({ ...nueva, descripcion: e.target.value })} placeholder="Descripción (opcional)" rows={3} className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#7F77DD] resize-y" />
              <input value={nueva.link} onChange={(e) => setNueva({ ...nueva, link: e.target.value })} placeholder="Link (opcional)" className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#7F77DD]" />
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-[#9a9a9a] space-y-1">Inicio
                  <input type="date" value={nueva.inicio} onChange={(e) => setNueva({ ...nueva, inicio: e.target.value })} className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm text-[#e8e8e8] [color-scheme:dark]" />
                </label>
                <label className="text-xs text-[#9a9a9a] space-y-1">Entrega
                  <input type="date" value={nueva.entrega} onChange={(e) => setNueva({ ...nueva, entrega: e.target.value })} className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm text-[#e8e8e8] [color-scheme:dark]" />
                </label>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {([['trabajo', '💼 De trabajo (Gabby la ve)'], ['personal', '🔒 Personal (solo yo)'], ['gabby', '📨 Para Gabby (ella la hace)']] as const).map(([v, l]) => (
                  <button type="button" key={v} onClick={() => setNueva({ ...nueva, tipo: v })} className={`px-3 py-1.5 rounded-lg ${nueva.tipo === v ? 'bg-[#7F77DD] text-white' : 'bg-[#1c1c1c] border border-[#2a2a2a] text-[#cfcfcf]'}`}>{l}</button>
                ))}
              </div>
              {nueva.tipo === 'gabby' && (
                <div className="flex flex-wrap gap-2 text-sm">
                  <span className="text-xs text-[#9a9a9a] self-center">Empresa:</span>
                  {empresas.map((e) => (
                    <button type="button" key={e} onClick={() => setNueva({ ...nueva, empresa: e })} className={`px-3 py-1.5 rounded-lg ${nueva.empresa === e ? 'bg-[#7F77DD] text-white' : 'bg-[#1c1c1c] border border-[#2a2a2a] text-[#cfcfcf]'}`}>{e}</button>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <button type="submit" disabled={guardando || !nueva.titulo.trim() || (nueva.tipo === 'gabby' && !nueva.empresa)} className="px-4 py-2 rounded-lg bg-[#7F77DD] text-white text-sm disabled:opacity-50">{guardando ? 'Guardando…' : 'Guardar'}</button>
                <button type="button" onClick={() => setForm(false)} className="px-3 py-2 text-sm text-[#9a9a9a]">Cancelar</button>
              </div>
            </form>
          )}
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
