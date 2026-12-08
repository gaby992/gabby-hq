'use client'

import { useCallback, useEffect, useState } from 'react'
import { TarjetaTarea, type TareaVista } from '@/components/EquipoVista'

// 👥 Equipo — what Doe and Frey have pending and what they finished (14 days),
// with each one's private link to copy.

interface MiembroPanel {
  nombre: string
  email: string
  link: string
  tareas: TareaVista[]
}

export default function EquipoPage() {
  const [miembros, setMiembros] = useState<MiembroPanel[] | null>(null)
  const [error, setError] = useState('')
  const [copiado, setCopiado] = useState<string | null>(null)
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun' }).format(new Date())

  const cargar = useCallback(async () => {
    try {
      const res = await fetch('/api/equipo-panel', { cache: 'no-store' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'No pude cargar el equipo')
      setMiembros(j.miembros)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => { cargar() }, [cargar])

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold">👥 Equipo</h1>
        <p className="text-sm text-[#9a9a9a]">Lo que le diste a cada una, lo que tiene pendiente y lo que ya terminó.</p>
      </header>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {miembros === null && !error && <p className="text-sm text-[#666666]">Cargando…</p>}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {(miembros ?? []).map((m) => {
          const pendientes = m.tareas.filter((t) => !t.done)
          const hechas = m.tareas.filter((t) => t.done).sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
          return (
            <section key={m.nombre} className="rounded-xl border border-[#2a2a2a] bg-[#161616] p-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{m.nombre}</h2>
                <span className="text-xs text-[#666666]">{m.email}</span>
                <button
                  onClick={async () => { await navigator.clipboard.writeText(m.link).catch(() => null); setCopiado(m.nombre); setTimeout(() => setCopiado(null), 2000) }}
                  className="ml-auto px-2.5 py-1 rounded bg-[#1f1d33] text-[#9b95e8] text-xs hover:bg-[#2a2650]"
                >
                  {copiado === m.nombre ? '✓ Copiado' : '🔗 Copiar su link'}
                </button>
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#cfcfcf]">⏳ Pendientes ({pendientes.length})</h3>
                {pendientes.length === 0 && <p className="text-xs text-[#666666]">Nada pendiente.</p>}
                {pendientes.map((t) => <TarjetaTarea key={t.id} t={t} hoy={hoy} />)}
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#1D9E75]">✅ Terminadas (14 días) ({hechas.length})</h3>
                {hechas.length === 0 && <p className="text-xs text-[#666666]">Todavía ninguna.</p>}
                {hechas.map((t) => <TarjetaTarea key={t.id} t={t} hoy={hoy} />)}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
