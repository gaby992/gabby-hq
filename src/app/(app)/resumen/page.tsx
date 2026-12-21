'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { COMPANY_COLORS, CORREO_ACCION_LABELS, CORREO_URGENCIA_EMOJI, type CorreoAccion } from '@/types'
import type { Resumen, ItemAgenda, Prioridad, CorreoResumen } from '@/lib/asistente/resumen'
import { relativeDaysEs } from '@/lib/dates'
import ChatPanel from '@/components/ChatPanel'
import { CLARO } from '@/components/Fondo'

// Fase 12: the Dashboard de vida. One page that gathers the day — agenda by
// hour (tasks, payments, the connected Google Calendar in read-only),
// priorities with a checkbox, the mail that waits for an answer, the "por
// dónde iba" notes, the KPIs and the connections. Everything comes from GET
// /api/resumen (the bot's own functions); every action goes through the
// same routes the board uses (POST /api/hoy, PATCH /api/correo).

const ICONO_ACCION: Record<CorreoAccion, string> = { chelsea: '📨', yo: '🙋', tarea: '➕', archivar: '🗄' }
const ACCIONES_CORREO: CorreoAccion[] = ['chelsea', 'yo', 'tarea', 'archivar']

function hora12(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

/** "1 h 30" · "45 min". */
function dur(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${m}`
}

/** 'HH:MM' now in Cancún, to mark the block she is in. */
function horaCancunAhora(): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Cancun', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
}

function Empresa({ empresa }: { empresa: { name: string; color: string } | null }) {
  if (!empresa) return null
  const color = COMPANY_COLORS[empresa.color] ?? '#888780'
  return (
    <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: color + '1f', color }}>
      {empresa.name}
    </span>
  )
}

/** A white card of the light palette (the reference's panels). */
function Tarjeta({ titulo, children, accion, className = '' }: { titulo: string; children: React.ReactNode; accion?: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl ${className}`} style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}` }}>
      <header className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
        <h2 className="text-[13px] font-semibold" style={{ color: CLARO.texto }}>{titulo}</h2>
        {accion}
      </header>
      <div className="px-5 pb-4">{children}</div>
    </section>
  )
}

function Enlace({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-xs font-medium hover:underline" style={{ color: CLARO.acento }}>
      {children}
    </Link>
  )
}

export default function ResumenPage() {
  const [datos, setDatos] = useState<Resumen | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ocupadas, setOcupadas] = useState<Set<string>>(new Set())
  const [mensaje, setMensaje] = useState<string | null>(null)
  // The "Resumen diario" panel.
  const [diario, setDiario] = useState<string | null>(null)
  const [diarioCargando, setDiarioCargando] = useState(false)
  const [diarioEnviado, setDiarioEnviado] = useState<string | null>(null)
  // Fase 16: the hour, refreshed every minute, so "AHORA" moves with the day.
  const [horaAhora, setHoraAhora] = useState(horaCancunAhora())
  useEffect(() => {
    const t = setInterval(() => setHoraAhora(horaCancunAhora()), 60_000)
    return () => clearInterval(t)
  }, [])

  const cargar = useCallback(async () => {
    try {
      const res = await fetch('/api/resumen')
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setDatos(json)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  function ocupar(id: string, v: boolean) {
    setOcupadas((prev) => {
      const n = new Set(prev)
      if (v) n.add(id)
      else n.delete(id)
      return n
    })
  }

  async function completar(id: string) {
    ocupar(id, true)
    setMensaje(null)
    try {
      const res = await fetch('/api/hoy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'completar', task_id: id }) })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setMensaje(typeof json?.texto === 'string' ? json.texto.split('\n')[0] : 'Hecho 👏')
      await cargar()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      ocupar(id, false)
    }
  }

  /** Ajuste 16b: tick / untick an agenda line that is not a task (it stays in Google Calendar as is). */
  /** ✓ on a "Lo dejaste a medias" line. */
  async function cerrarLinea(clave: string, companyId: string, l: Resumen['notas'][number]['lineas'][number]) {
    const abierta = l.estado === 'abierta' || l.estado === 'vencida'
    ocupar(clave, true)
    setMensaje(null)
    setError(null)
    try {
      const res = await fetch('/api/hoy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'cerrar_linea', company_id: companyId, linea: l.texto, task_id: abierta ? l.tarea?.id : undefined, ya_hecha: l.estado === 'hecha' }) })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setMensaje(json?.texto ?? 'Hecho 👏')
      await cargar()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      ocupar(clave, false)
    }
  }

  async function marcarHecho(it: ItemAgenda) {
    const clave = `${it.tipo}:${it.id}`
    const hecho = !it.hecho
    ocupar(clave, true)
    setError(null)
    try {
      const res = await fetch('/api/resumen/hecho', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave, hecho }) })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setDatos((d) => {
        if (!d) return d
        const poner = (x: ItemAgenda) => (x.tipo === it.tipo && x.id === it.id ? { ...x, hecho } : x)
        return { ...d, agenda: d.agenda.map(poner), sin_hora: d.sin_hora.map(poner) }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      ocupar(clave, false)
    }
  }

  async function decidirCorreo(c: CorreoResumen, accion: CorreoAccion) {
    ocupar(c.id, true)
    setMensaje(null)
    try {
      const res = await fetch('/api/correo', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [c.id], accion }) })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.[0]?.error) throw new Error(json?.[0]?.error ?? json?.error ?? `HTTP ${res.status}`)
      setMensaje(json?.[0]?.texto ?? 'Hecho')
      await cargar()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      ocupar(c.id, false)
    }
  }

  async function pedirDiario(enviar: boolean) {
    setDiarioCargando(true)
    setDiarioEnviado(null)
    try {
      const res = await fetch('/api/resumen/diario', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enviar }) })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      if (enviar) setDiarioEnviado(`Enviado a Telegram · ${json?.items ?? 0} líneas numeradas`)
      else setDiario(String(json?.texto ?? ''))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDiarioCargando(false)
    }
  }

  if (!datos && !error) return <div className="text-sm py-8 text-center" style={{ color: CLARO.textoSuave }}>Loading...</div>
  if (!datos) return <p className="text-xs text-red-400">No se pudo cargar: {error}</p>

  // 21 dic 2026: fuera "Hoy sí o sí" y "Vencidas" (la rueda de hámster); quedan los que piden algo de otros.
  const kpis = [
    { emoji: '⏳', label: 'Esperando', n: datos.kpis.esperando, color: CLARO.acento, href: '/hoy#col-esperando' },
    { emoji: '📧', label: 'Correos', n: datos.kpis.correos, color: '#1D9E75', href: '/hoy#col-correos' },
  ]

  const renderItem = (it: ItemAgenda) => {
    const clave = `${it.tipo}:${it.id}`
    const busy = ocupadas.has(clave) || ocupadas.has(it.id)
    const hecho = !!it.hecho
    return (
      <li key={clave} className="flex items-start gap-3 py-2">
        <button
          onClick={() => void (it.tipo === 'tarea' ? completar(it.id) : marcarHecho(it))}
          disabled={busy}
          title={it.tipo === 'tarea' ? 'Completar la tarea' : hecho ? 'Desmarcar' : 'Ya lo hice'}
          className="mt-0.5 flex-shrink-0 w-[18px] h-[18px] rounded-[5px] border-2 text-[11px] leading-[14px] text-white transition-colors disabled:opacity-40 hover:bg-[#262626]"
          style={{ borderColor: hecho || busy ? CLARO.acento : '#555555', backgroundColor: hecho || busy ? CLARO.acento : 'transparent' }}
        >
          {hecho ? '✓' : ''}
        </button>
        <span className="w-[4.5rem] flex-shrink-0 text-xs tabular-nums pt-0.5" style={{ color: CLARO.textoSuave }}>
          {it.hora ? hora12(it.hora) : it.tipo === 'evento' ? 'todo el día' : '—'}
        </span>
        <span className="flex-shrink-0 text-sm leading-5">{it.tipo === 'pago' ? '💳' : it.tipo === 'evento' ? '📆' : it.importante ? '★' : '•'}</span>
        <div className={`min-w-0 flex-1 ${hecho ? 'opacity-45' : ''}`}>
          <p className={`text-[13px] leading-5 truncate ${hecho ? 'line-through' : ''}`} style={{ color: CLARO.texto }}>
            {it.link ? <a href={it.link} target="_blank" rel="noreferrer" className="hover:underline">{it.titulo}</a> : it.titulo}
          </p>
          <div className="flex items-center gap-1.5 mt-0.5">
            <Empresa empresa={it.empresa} />
            {it.detalle && <span className="text-[10px]" style={{ color: CLARO.textoSuave }}>{it.detalle}</span>}
            {it.fin && it.hora && <span className="text-[10px]" style={{ color: CLARO.textoApagado }}>hasta {hora12(it.fin)}</span>}
            {it.tipo === 'evento' && <span className="text-[10px]" style={{ color: CLARO.textoApagado }}>Google Calendar</span>}
          </div>
        </div>
      </li>
    )
  }

  const renderPrioridad = (p: Prioridad) => {
    const busy = ocupadas.has(p.id)
    return (
      <li key={p.id} className="flex items-start gap-3 py-2">
        <button
          onClick={() => void completar(p.id)}
          disabled={busy}
          title="Completar"
          className="mt-0.5 flex-shrink-0 w-[18px] h-[18px] rounded-[5px] border-2 transition-colors disabled:opacity-40 hover:bg-[#262626]"
          style={{ borderColor: busy ? CLARO.acento : '#555555', backgroundColor: busy ? CLARO.acento : 'transparent' }}
        />
        <div className={`min-w-0 flex-1 ${busy ? 'opacity-50' : ''}`}>
          <p className="text-[13px] leading-5" style={{ color: CLARO.texto }}>{p.text}</p>
          <div className="flex items-center gap-1.5 mt-0.5">
            <Empresa empresa={p.empresa} />
            {p.importante && <span className="text-[10px] text-[#EF9F27]">★</span>}
            {p.porque && <span className="text-[10px]" style={{ color: CLARO.textoSuave }}>{p.porque}</span>}
          </div>
        </div>
      </li>
    )
  }

  return (
    <div className="space-y-5">
      {/* ── Cabecera ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight" style={{ color: CLARO.texto }}>
            Hola, {datos.nombre} ☀️
          </h1>
          <p className="text-sm capitalize" style={{ color: CLARO.textoSuave }}>{datos.fecha_larga}</p>
        </div>
        <button
          onClick={() => (diario === null ? void pedirDiario(false) : setDiario(null))}
          disabled={diarioCargando}
          className="px-4 py-2 text-[13px] font-semibold rounded-lg text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
          style={{ backgroundColor: CLARO.acento }}
        >
          {diarioCargando ? 'Armando…' : diario === null ? 'Resumen diario' : 'Cerrar resumen'}
        </button>
      </div>

      {(error || mensaje) && <p className={`text-xs ${error ? 'text-red-400' : 'text-emerald-400'}`}>{error ?? mensaje}</p>}

      {/* ── Resumen diario: the same text the 8:00 alarm sends, on demand ── */}
      {diario !== null && (
        <section className="rounded-xl px-5 py-4 space-y-3 shadow-sm" style={{ backgroundColor: CLARO.acentoSuave, border: `1px solid ${CLARO.acento}66` }}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold" style={{ color: CLARO.acento }}>Resumen diario</h2>
            <div className="flex items-center gap-2">
              {diarioEnviado && <span className="text-[11px] text-emerald-400">{diarioEnviado}</span>}
              <button
                onClick={() => void pedirDiario(true)}
                disabled={diarioCargando}
                className="px-3 py-1 text-xs font-medium rounded-md text-white hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: CLARO.acento }}
              >
                Enviar a Telegram
              </button>
            </div>
          </div>
          <p className="text-[13px] leading-6 whitespace-pre-wrap" style={{ color: CLARO.texto }}>{diario || 'Nada pendiente 🎉'}</p>
        </section>
      )}

      {/* ── 21 dic 2026: las 3 de hoy + lo logrado (Crear → Terminar → Monetizar) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section className="lg:col-span-2 rounded-xl px-5 py-4" style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}` }}>
          <header className="flex items-center justify-between mb-3">
            <h2 className="text-[13px] font-semibold" style={{ color: CLARO.texto }}>🎯 Tus 3 de hoy</h2>
            <span className="text-[11px]" style={{ color: CLARO.textoSuave }}>
              {datos.tres.filter((t) => t.hecha).length} de {datos.tres.length} terminadas{datos.tres_extra > 0 ? ` · +${datos.tres_extra} con ⭐ esperando lugar` : ''}
            </span>
          </header>
          {datos.tres.length === 0 ? (
            <p className="text-[13px]" style={{ color: CLARO.textoSuave }}>Todavía no hay ⭐ para hoy. Pídele a Claude tus 3 del día.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {datos.tres.map((t, i) => {
                const busy = ocupadas.has(t.id)
                return (
                  <div key={t.id} className={`rounded-lg p-3 flex flex-col gap-2 ${t.hecha ? 'opacity-60' : ''}`} style={{ backgroundColor: CLARO.fondo, border: `1px solid ${t.hecha ? '#1D9E75' : CLARO.borde}` }}>
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-bold" style={{ color: CLARO.textoSuave }}>{i + 1}</span>
                      <button
                        onClick={() => void (t.hecha ? null : completar(t.id))}
                        disabled={busy || t.hecha}
                        title={t.hecha ? 'Terminada' : 'Terminé'}
                        className="w-[22px] h-[22px] rounded-md border-2 text-[12px] leading-[18px] text-white transition-colors disabled:cursor-default hover:bg-[#262626]"
                        style={{ borderColor: t.hecha || busy ? '#1D9E75' : '#555555', backgroundColor: t.hecha || busy ? '#1D9E75' : 'transparent' }}
                      >
                        {t.hecha ? '✓' : ''}
                      </button>
                    </div>
                    <p className={`text-[13px] leading-5 ${t.hecha ? 'line-through' : ''}`} style={{ color: CLARO.texto }}>{t.text}</p>
                    <div className="flex items-center gap-1.5 mt-auto">
                      <Empresa empresa={t.empresa} />
                      {t.hora && <span className="text-[10px]" style={{ color: CLARO.textoSuave }}>{hora12(t.hora)}</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
        <section className="rounded-xl px-5 py-4" style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}` }}>
          <header className="flex items-center justify-between mb-3">
            <h2 className="text-[13px] font-semibold" style={{ color: CLARO.texto }}>🏆 Logrado hoy</h2>
            <span className="text-xl font-bold" style={{ color: datos.logrados.length ? '#1D9E75' : CLARO.textoApagado }}>{datos.logrados.length}</span>
          </header>
          {datos.logrados.length === 0 ? (
            <p className="text-[13px]" style={{ color: CLARO.textoSuave }}>Lo que termines hoy aparece aquí ✨</p>
          ) : (
            <ul className="space-y-1.5 max-h-56 overflow-y-auto">
              {datos.logrados.map((l) => (
                <li key={l.id} className="flex items-start gap-2 text-[12px] leading-5" style={{ color: CLARO.texto }}>
                  <span className="text-[#1D9E75]">✓</span>
                  <span className="min-w-0 flex-1">{l.text}</span>
                  <span className="text-[10px] tabular-nums flex-shrink-0" style={{ color: CLARO.textoSuave }}>{hora12(l.hora)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* ── 21 dic 2026: lo que dejó a medias (cada línea de "por dónde iba" con su tarea), pegado a las 3 ── */}
      <Tarjeta titulo="⏸ Lo dejaste a medias" accion={<Enlace href="/notas">Editar notas</Enlace>}>
        {datos.notas.length === 0 ? (
          <p className="text-[13px]" style={{ color: CLARO.textoSuave }}>Nada a medias ✨</p>
        ) : (
          <ul>
            {datos.notas
              .flatMap((n) => n.lineas.map((l, i) => ({ n, l, clave: `${n.company_id}-${i}` })))
              .sort((x, y) => Number(x.l.estado === 'hecha') - Number(y.l.estado === 'hecha'))
              .map(({ n, l, clave }) => {
                const f = l.tarea?.fecha ? `${Number(l.tarea.fecha.slice(8, 10))}/${l.tarea.fecha.slice(5, 7)}` : ''
                const chip = {
                  abierta: { t: f ? `Tarea: ${f}` : 'Tarea sin fecha', c: '#1D9E75' },
                  vencida: { t: `Vencida: ${f}`, c: '#f87171' },
                  hecha: { t: '✓ Hecha', c: '#888780' },
                  sin_tarea: { t: 'Sin tarea', c: '#EF9F27' },
                }[l.estado]
                return (
                  <li key={clave} className="flex items-center gap-3 py-2.5" style={{ borderTop: `1px solid ${CLARO.borde}` }}>
                    <button
                      onClick={() => void cerrarLinea(clave, n.company_id, l)}
                      disabled={ocupadas.has(clave)}
                      title={l.estado === 'hecha' ? 'Quitar de la lista' : l.tarea ? 'Ya lo terminé (cierra también su tarea)' : 'Ya lo terminé'}
                      className="flex-shrink-0 w-[18px] h-[18px] rounded-[5px] border-2 text-[11px] leading-[14px] text-white transition-colors disabled:opacity-40 hover:bg-[#262626]"
                      style={{ borderColor: l.estado === 'hecha' || ocupadas.has(clave) ? '#1D9E75' : '#555555', backgroundColor: l.estado === 'hecha' || ocupadas.has(clave) ? '#1D9E75' : 'transparent' }}
                    >
                      {l.estado === 'hecha' ? '✓' : ''}
                    </button>
                    <span className="w-[4.5rem] flex-shrink-0"><Empresa empresa={{ name: n.empresa, color: n.color }} /></span>
                    <div className={`min-w-0 flex-1 ${l.estado === 'hecha' ? 'opacity-60' : ''}`}>
                      <p className={`text-[13px] leading-5 ${l.estado === 'hecha' ? 'line-through' : ''}`} style={{ color: CLARO.texto }}>{l.texto}</p>
                      <p className="text-[11px]" style={{ color: CLARO.textoSuave }}>Nota de {relativeDaysEs(n.updated_at)}{l.tarea ? ` · tarea: ${l.tarea.text}` : ''}</p>
                    </div>
                    <span title={l.tarea?.text} className="flex-shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: chip.c + '1f', color: chip.c }}>{chip.t}</span>
                  </li>
                )
              })}
          </ul>
        )}
      </Tarjeta>

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 gap-3">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="rounded-xl px-4 py-3 hover:border-[#555555] transition-colors" style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}` }}>
            <p className="text-[11px] font-medium" style={{ color: CLARO.textoSuave }}>{k.emoji} {k.label}</p>
            <p className="text-2xl font-bold leading-tight" style={{ color: k.n === 0 ? CLARO.textoApagado : k.color }}>{k.n}</p>
          </Link>
        ))}
      </div>

      {/* ── Fase 16: Hoy te toca — los bloques del día con lo que cae en cada uno ── */}
      {datos.bloques_hoy.length > 0 && (
        <Tarjeta titulo="Hoy te toca" accion={<Enlace href="/settings/semana">Editar mi semana</Enlace>}>
          <ul className="space-y-1.5">
            {datos.bloques_hoy.map((b) => {
              const ahora = b.inicio <= horaAhora && horaAhora < b.fin
              const pasado = b.fin <= horaAhora
              if (b.bloqueado) {
                return (
                  <li key={b.id} className="flex items-baseline gap-3 text-[11px]" style={{ color: CLARO.textoApagado }}>
                    <span className="w-36 flex-shrink-0 tabular-nums">{hora12(b.inicio)} – {hora12(b.fin)}</span>
                    <span>{b.tema || b.nombre}</span>
                  </li>
                )
              }
              return (
                <li
                  key={b.id}
                  className="rounded-lg px-3 py-2"
                  style={{
                    backgroundColor: ahora ? CLARO.acentoSuave : 'transparent',
                    border: `1px solid ${ahora ? CLARO.acento : CLARO.borde}`,
                    opacity: pasado ? 0.5 : 1,
                  }}
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="w-36 flex-shrink-0 text-[11px] tabular-nums" style={{ color: CLARO.textoSuave }}>
                      {hora12(b.inicio)} – {hora12(b.fin)}
                    </span>
                    <span className="text-sm font-medium" style={{ color: CLARO.texto }}>{b.nombre}</span>
                    <span className="text-sm" style={{ color: CLARO.textoSuave }}>{b.tema}</span>
                    {ahora && <span className="text-[10px] font-semibold" style={{ color: CLARO.acento }}>AHORA</span>}
                    {b.tareas.length > 0 && (
                      <span className="ml-auto text-[11px]" style={{ color: b.no_cabe ? '#fb923c' : CLARO.textoApagado }}>
                        {b.no_cabe ? `⚠️ ${dur(b.carga)} en un bloque de ${dur(b.minutos)}` : `${dur(b.carga)} de ${dur(b.minutos)}`}
                      </span>
                    )}
                  </div>
                  {b.nota && (
                    <p className="mt-1 pl-[9.75rem] max-sm:pl-0 text-xs truncate" style={{ color: '#c9a227' }} title={b.nota}>
                      📝 Por dónde iba: {b.nota}
                    </p>
                  )}
                  {(b.fijas.length > 0 || b.tareas.length > 0) && (
                    <ul className="mt-1.5 space-y-0.5 pl-[9.75rem] max-sm:pl-0">
                      {b.fijas.map((f) => (
                        <li key={f} className="text-xs" style={{ color: CLARO.textoSuave }}>↻ {f}</li>
                      ))}
                      {b.tareas.map((t) => (
                        <li key={t.id} className="text-xs flex items-baseline gap-2" style={{ color: CLARO.texto }}>
                          <span>{t.importante ? '★' : '•'} {t.text}</span>
                          <span className="text-[10px] whitespace-nowrap" style={{ color: t.vencida ? '#f87171' : CLARO.textoApagado }}>
                            {t.estimado ? `~${dur(t.minutos)}` : dur(t.minutos)}{t.vencida ? ' · vencida' : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
          {datos.sin_bloque.length > 0 && (
            <p className="mt-2 text-[11px]" style={{ color: CLARO.textoApagado }}>
              Sin bloque hoy: {datos.sin_bloque.map((t) => t.text).join(' · ')}
            </p>
          )}
        </Tarjeta>
      )}

      {/* ── Fase 17: proyectos activos, con lo que falta para que salgan ── */}
      {(datos.proyectos?.length ?? 0) > 0 && (
        <Tarjeta titulo="Proyectos" accion={<Enlace href="/proyectos">Ver proyectos</Enlace>}>
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {datos.proyectos.map((p) => {
              const color = p.dias === null || p.dias < 0 ? '#f87171' : p.dias <= 7 ? '#fb923c' : '#1D9E75'
              const cuando = p.dias === null ? 'sin fecha de salida' : p.dias < 0 ? `atrasado ${-p.dias} d` : p.dias === 0 ? 'sale HOY' : p.dias === 1 ? 'sale mañana' : `faltan ${p.dias} días`
              return (
                <li key={p.id} className="rounded-lg px-3 py-2" style={{ border: `1px solid ${CLARO.borde}` }}>
                  <p className="text-[13px] font-medium truncate" style={{ color: CLARO.texto }}>{p.nombre}</p>
                  <p className="text-[11px] mt-0.5">
                    <span className="font-semibold" style={{ color }}>{cuando}</span>
                    <span style={{ color: CLARO.textoSuave }}>{p.empresa ? ` · ${p.empresa}` : ''}{p.total > 0 ? ` · ${p.hechos}/${p.total} pasos` : ' · sin pasos'}</span>
                  </p>
                  {p.falta > 0 && <p className="text-[10px] mt-0.5 text-[#f87171]">⚠️ faltan {p.falta} definiciones</p>}
                </li>
              )
            })}
          </ul>
        </Tarjeta>
      )}

      {/* ── Agenda · Prioridades ── */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <Tarjeta titulo="Agenda de hoy" className="lg:col-span-3" accion={<Enlace href="/calendario">Ver calendario</Enlace>}>
          {datos.agenda.length === 0 && datos.sin_hora.length === 0 ? (
            <>
              <p className="text-sm" style={{ color: CLARO.textoApagado }}>Nada con hora hoy.</p>
              {datos.calendar_fallo && (
                <p className="mt-2 text-[11px] text-amber-400">
                  ⚠️ {datos.calendar_error?.texto ?? 'No pude leer Google Calendar ahora.'}
                  {datos.calendar_error?.url
                    ? <> <a href={datos.calendar_error.url} target="_blank" rel="noreferrer" className="underline">{datos.calendar_error.urlTexto ?? 'abrir'}</a></>
                    : datos.calendar_error?.reconectar ? <> <Link href="/settings/conexiones" className="underline">Reconectar</Link></> : null}
                </p>
              )}
            </>
          ) : (
            <>
              <ul className="divide-y divide-[#2a2a2a]">{datos.agenda.map(renderItem)}</ul>
              {datos.sin_hora.length > 0 && (
                <>
                  <p className="mt-2 pt-2 border-t border-[#2a2a2a] text-[10px] uppercase tracking-wide" style={{ color: CLARO.textoApagado }}>Sin hora</p>
                  <ul className="divide-y divide-[#2a2a2a]">{datos.sin_hora.map(renderItem)}</ul>
                </>
              )}
              {datos.calendar_fallo && (
                <p className="mt-2 text-[11px] text-amber-400">
                  ⚠️ {datos.calendar_error?.texto ?? 'No pude leer Google Calendar ahora; la agenda muestra solo tareas y pagos.'}
                  {datos.calendar_error?.url
                    ? <> <a href={datos.calendar_error.url} target="_blank" rel="noreferrer" className="underline">{datos.calendar_error.urlTexto ?? 'abrir'}</a></>
                    : datos.calendar_error?.reconectar ? <> <Link href="/settings/conexiones" className="underline">Reconectar</Link></> : null}
                </p>
              )}
            </>
          )}
        </Tarjeta>

        <Tarjeta titulo="Prioridades principales" className="lg:col-span-2" accion={<Enlace href="/hoy">Ver tablero</Enlace>}>
          {datos.prioridades.length === 0 ? (
            <p className="text-sm" style={{ color: CLARO.textoApagado }}>Nada vencido ni urgente 🎉</p>
          ) : (
            <ul className="divide-y divide-[#2a2a2a]">{datos.prioridades.map(renderPrioridad)}</ul>
          )}
        </Tarjeta>
      </div>

      {/* ── Correos ── */}
      <div className="grid grid-cols-1 gap-4">
        <Tarjeta titulo="Correos que piden respuesta" accion={<Enlace href="/correo">Ver todos</Enlace>}>
          {datos.correos.length === 0 ? (
            <p className="text-sm" style={{ color: CLARO.textoApagado }}>Nadie espera respuesta ✨</p>
          ) : (
            <ul className="divide-y divide-[#2a2a2a]">
              {datos.correos.map((c) => {
                const busy = ocupadas.has(c.id)
                const u = c.urgencia ?? 'media'
                return (
                  <li key={c.id} className={`py-2 ${busy ? 'opacity-50' : ''}`}>
                    <div className="flex items-start gap-2">
                      <span className="flex-shrink-0 text-xs leading-5" title={u}>{CORREO_URGENCIA_EMOJI[u]}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] leading-5" style={{ color: CLARO.texto }}>{c.quien}</p>
                        <p className="truncate text-xs leading-4" style={{ color: CLARO.textoSuave }}>{c.asunto ?? '(sin asunto)'}</p>
                        <p className="text-[10px]" style={{ color: CLARO.textoApagado }}>{c.cuenta} · {c.hace}</p>
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        {ACCIONES_CORREO.map((a) => (
                          <button
                            key={a}
                            onClick={() => void decidirCorreo(c, a)}
                            disabled={busy}
                            title={CORREO_ACCION_LABELS[a]}
                            className="w-7 h-7 text-[12px] rounded-md disabled:opacity-40 transition-colors hover:bg-[#262626]"
                            style={{ backgroundColor: CLARO.hover, border: `1px solid ${CLARO.borde}` }}
                          >
                            {ICONO_ACCION[a]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Tarjeta>

      </div>

      {/* ── Fase 14: lo que vence (contratos, pólizas, identificaciones) ── */}
      {datos.vencimientos.length > 0 && (
        <Tarjeta titulo="Por vencer" accion={<Enlace href="/archivos">Ver archivos</Enlace>}>
          <div className="flex flex-wrap gap-2">
            {datos.vencimientos.map((v) => {
              const color = v.dias < 0 ? '#f87171' : v.dias <= 7 ? '#fb923c' : v.dias <= 30 ? '#facc15' : CLARO.textoSuave
              return (
                <Link
                  key={v.id}
                  href="/archivos"
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: CLARO.chip, border: `1px solid ${color}55`, color: CLARO.texto }}
                  title={`${v.categoria} · vence ${v.vence}`}
                >
                  <span>{v.emoji}</span>
                  <span className="max-w-[220px] truncate">{v.titulo}</span>
                  <span style={{ color }}>{v.dias < 0 ? `venció ${v.cuando}` : `vence ${v.cuando}`}</span>
                  {v.monto && <span style={{ color: CLARO.textoApagado }}>{v.monto}</span>}
                </Link>
              )
            })}
          </div>
        </Tarjeta>
      )}

      {/* ── Herramientas conectadas ── */}
      <Tarjeta titulo="Herramientas conectadas" accion={<Enlace href="/settings/conexiones">+ Agregar</Enlace>}>
        <div className="flex flex-wrap gap-2">
          {datos.conexiones.cuentas.map((c) => (
            <span
              key={c.email}
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs"
              style={{ border: `1px solid ${CLARO.borde}`, color: c.activa ? CLARO.texto : CLARO.textoApagado, backgroundColor: CLARO.chip }}
              title={c.email}
            >
              <span className="text-base leading-none">{c.calendar && c.correo ? '📅✉️' : c.calendar ? '📅' : c.correo ? '✉️' : '○'}</span>
              <span>
                <span className="block font-medium leading-tight">{c.calendar && c.correo ? 'Calendar + Gmail' : c.calendar ? 'Google Calendar' : c.correo ? 'Gmail' : 'Google'}</span>
                <span className="block text-[10px] leading-tight" style={{ color: CLARO.textoApagado }}>{c.email}</span>
              </span>
            </span>
          ))}
          <span className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs" style={{ border: `1px solid ${CLARO.borde}`, color: datos.conexiones.telegram ? CLARO.texto : CLARO.textoApagado, backgroundColor: CLARO.chip }}>
            <span className="text-base leading-none">📲</span>
            <span>
              <span className="block font-medium leading-tight">Telegram</span>
              <span className="block text-[10px] leading-tight" style={{ color: CLARO.textoApagado }}>{datos.conexiones.telegram ? 'asistente activo' : 'sin configurar'}</span>
            </span>
          </span>
          {!datos.conexiones.google_configurado && <span className="text-[11px] self-center" style={{ color: CLARO.textoApagado }}>Google sin configurar en Vercel</span>}
        </div>
      </Tarjeta>

      {/* The same 💬 chat as the board: the bot's engine, in a side panel. */}
      <ChatPanel onChanged={cargar} />
    </div>
  )
}
