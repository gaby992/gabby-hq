'use client'

import { useState } from 'react'

// One member's tasks: a list (pending by due date, then finished) and a month
// calendar. Used by the member's private page (/e/<token>) with the buttons,
// and read-only on Gabby's 👥 Equipo page.

export interface TareaVista {
  id: string
  text: string
  notes: string | null
  link_url: string | null
  start_date: string | null
  due_date: string | null
  done: boolean
  completed_at: string | null
  company: { name: string } | null
  esperando_a?: string | null
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']

export function fechaCorta(ymd: string | null): string {
  if (!ymd) return ''
  const [y, m, d] = ymd.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][dow]} ${d} ${MESES[m - 1].slice(0, 3)}`
}

function Texto({ s }: { s: string }) {
  const partes = s.split(/(https?:\/\/[^\s]+)/g)
  return (
    <p className="text-sm whitespace-pre-line break-words text-[#cfcfcf] leading-relaxed">
      {partes.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer" className="text-[#9b95e8] underline break-all">{p}</a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  )
}

export function TarjetaTarea({ t, hoy, onTerminar, onReabrir, ocupado }: {
  t: TareaVista
  hoy: string
  onTerminar?: (id: string) => void
  onReabrir?: (id: string) => void
  ocupado?: boolean
}) {
  const [abierta, setAbierta] = useState(false)
  const vencida = !t.done && t.due_date && t.due_date < hoy
  const tieneDetalle = !!(t.notes?.trim() || t.link_url)
  return (
    <article className={`rounded-xl border px-4 py-3 space-y-2 ${t.done ? 'border-[#2a2a2a] bg-[#151515] opacity-70' : vencida ? 'border-red-900/70 bg-[#1c1c1c]' : 'border-[#2a2a2a] bg-[#1c1c1c]'}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className={`text-[15px] font-semibold leading-snug break-words ${t.done ? 'line-through text-[#888888]' : 'text-[#e8e8e8]'}`}>{t.text}</h3>
          <p className="mt-1 text-xs text-[#9a9a9a]">
            {/\(personal\)/i.test(t.esperando_a ?? '') && <span className="mr-2 px-1.5 py-0.5 rounded bg-[#2d1f00] text-amber-400">🔒 Personal</span>}
            {t.company?.name && <span className="mr-2 px-1.5 py-0.5 rounded bg-[#2a2a2a] text-[#cfcfcf]">{t.company.name}</span>}
            {t.start_date && <>Inicio {fechaCorta(t.start_date)} · </>}
            {t.due_date ? <span className={vencida ? 'text-red-400 font-medium' : ''}>Entrega {fechaCorta(t.due_date)}{vencida ? ' · vencida' : ''}</span> : 'Sin fecha de entrega'}
            {t.done && t.completed_at && <> · ✅ terminada {fechaCorta(t.completed_at.slice(0, 10))}</>}
          </p>
        </div>
        {onTerminar && !t.done && (
          <button onClick={() => onTerminar(t.id)} disabled={ocupado} className="flex-shrink-0 px-3 py-1.5 rounded-lg bg-[#1D9E75] text-white text-sm font-medium hover:bg-[#178a66] disabled:opacity-50">
            ✅ Terminada
          </button>
        )}
        {onReabrir && t.done && (
          <button onClick={() => onReabrir(t.id)} disabled={ocupado} className="flex-shrink-0 px-2 py-1 rounded text-xs text-[#888888] hover:text-[#e8e8e8] disabled:opacity-50">
            ↩ Reabrir
          </button>
        )}
      </div>
      {tieneDetalle && (
        <button onClick={() => setAbierta((v) => !v)} className="text-xs text-[#9b95e8] hover:text-[#b5b0ef]">
          {abierta ? '▾ Ocultar detalle' : '▸ Ver descripción y links'}
        </button>
      )}
      {abierta && (
        <div className="space-y-2 pt-1">
          {t.notes?.trim() && <Texto s={t.notes.trim()} />}
          {t.link_url && (
            <a href={t.link_url} target="_blank" rel="noreferrer" className="inline-block text-sm text-[#9b95e8] underline break-all">🔗 {t.link_url}</a>
          )}
        </div>
      )}
    </article>
  )
}

export function Calendario({ tareas, hoy }: { tareas: TareaVista[]; hoy: string }) {
  const [y0, m0] = hoy.split('-').map(Number)
  const [mes, setMes] = useState({ y: y0, m: m0 })
  const primero = new Date(Date.UTC(mes.y, mes.m - 1, 1))
  const offset = (primero.getUTCDay() + 6) % 7
  const diasMes = new Date(Date.UTC(mes.y, mes.m, 0)).getUTCDate()
  const celdas: (string | null)[] = []
  for (let i = 0; i < offset; i++) celdas.push(null)
  for (let d = 1; d <= diasMes; d++) celdas.push(`${mes.y}-${String(mes.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
  while (celdas.length % 7) celdas.push(null)
  const mover = (delta: number) => setMes(({ y, m }) => {
    const n = m + delta
    return n < 1 ? { y: y - 1, m: 12 } : n > 12 ? { y: y + 1, m: 1 } : { y, m: n }
  })
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <button onClick={() => mover(-1)} className="px-2 py-1 rounded bg-[#1c1c1c] border border-[#2a2a2a] text-sm">←</button>
        <h3 className="text-base font-semibold capitalize">{MESES[mes.m - 1]} {mes.y}</h3>
        <button onClick={() => mover(1)} className="px-2 py-1 rounded bg-[#1c1c1c] border border-[#2a2a2a] text-sm">→</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-xs">
        {DIAS.map((d) => <div key={d} className="px-1 py-1 text-[#666666] uppercase">{d}</div>)}
        {celdas.map((f, i) => {
          const deEseDia = f ? tareas.filter((t) => t.due_date === f) : []
          const inicios = f ? tareas.filter((t) => t.start_date === f && t.due_date !== f && !t.done) : []
          return (
            <div key={i} className={`min-h-[84px] rounded-md border p-1 ${!f ? 'border-transparent' : f === hoy ? 'border-[#7F77DD] bg-[#1f1d33]' : 'border-[#2a2a2a] bg-[#161616]'}`}>
              {f && <div className="text-[11px] text-[#888888] mb-1">{Number(f.slice(8))}</div>}
              {deEseDia.map((t) => (
                <div key={t.id} title={t.text} className={`mb-1 rounded px-1 py-0.5 text-[11px] leading-tight break-words ${t.done ? 'bg-[#0d2110] text-green-400 line-through' : t.due_date! < hoy ? 'bg-red-950/60 text-red-300' : 'bg-[#1e1a3d] text-[#c9c5f5]'}`}>
                  🏁 {t.text}
                </div>
              ))}
              {inicios.map((t) => (
                <div key={`i-${t.id}`} title={t.text} className="mb-1 rounded px-1 py-0.5 text-[11px] leading-tight break-words bg-[#2a2a2a] text-[#aaaaaa]">
                  ▶ {t.text}
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <p className="text-[11px] text-[#666666]">🏁 día de entrega · ▶ día de inicio</p>
    </div>
  )
}
