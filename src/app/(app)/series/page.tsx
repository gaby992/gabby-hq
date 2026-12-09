'use client'

import { useCallback, useEffect, useState } from 'react'
import { CLARO } from '@/components/Fondo'
import type { EnFila, Serie } from '@/lib/series'

// 🍿 Series — what Gabby is watching, which episode she's on and when the next one
// drops. Built from her "Serie: …" episode tasks; ✓ Visto completes the task.

export default function SeriesPage() {
  const [series, setSeries] = useState<Serie[] | null>(null)
  const [enFila, setEnFila] = useState<EnFila[]>([])
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set())
  const [busca, setBusca] = useState('')

  const cargar = useCallback(async () => {
    try {
      const res = await fetch('/api/series', { cache: 'no-store' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'No pude cargar las series')
      setSeries(j.series)
      setEnFila(j.enFila ?? [])
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function marcar(id: string, visto: boolean, empezar = false) {
    setOcupado(id)
    try {
      const res = await fetch('/api/series', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task_id: id, visto, empezar }) })
      if (!res.ok) throw new Error((await res.json()).error ?? 'No se pudo guardar')
      await cargar()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOcupado(null)
    }
  }

  function alternar(nombre: string) {
    setAbiertas((prev) => {
      const n = new Set(prev)
      if (n.has(nombre)) n.delete(nombre)
      else n.add(nombre)
      return n
    })
  }

  const plano = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const q = plano(busca)
  const coincide = (nombre: string) => !q || plano(nombre).includes(q)
  const viendo = (series ?? []).filter((s) => !s.terminada && coincide(s.nombre))
  const terminadas = (series ?? []).filter((s) => s.terminada && coincide(s.nombre))
  const filaVisible = enFila.filter((f) => coincide(f.nombre))
  const sinResultados = !!q && series !== null && viendo.length + terminadas.length + filaVisible.length === 0

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold" style={{ color: CLARO.texto }}>🍿 Series</h1>
        <p className="text-sm" style={{ color: CLARO.textoSuave }}>Lo que estás viendo, por qué capítulo vas y cuándo sale el siguiente.</p>
      </header>

      <div className="relative max-w-md">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="🔍 Buscar una serie… ¿ya la vi?"
          className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none"
          style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}`, color: CLARO.texto }}
        />
        {busca && (
          <button onClick={() => setBusca('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs px-1" style={{ color: CLARO.textoApagado }} title="Borrar">✕</button>
        )}
      </div>
      {series && series.length > 0 && <MiniCalendario series={series.filter((x) => !x.terminada)} />}

      {q && !sinResultados && (
        <p className="text-xs" style={{ color: CLARO.textoSuave }}>
          {viendo.length > 0 && `▶ Viendo: ${viendo.map((x) => x.nombre).join(', ')}. `}
          {terminadas.length > 0 && `✅ Ya la viste: ${terminadas.map((x) => x.nombre).join(', ')}. `}
          {filaVisible.length > 0 && `🎬 En fila: ${filaVisible.map((x) => x.nombre).join(', ')}.`}
        </p>
      )}
      {sinResultados && <p className="text-sm" style={{ color: CLARO.textoSuave }}>No la tengo: ni la estás viendo, ni la viste, ni está en fila.</p>}

      {error && <p className="text-sm text-red-400">{error}</p>}
      {series === null && !error && <p className="text-sm" style={{ color: CLARO.textoApagado }}>Cargando…</p>}
      {series?.length === 0 && (
        <p className="text-sm" style={{ color: CLARO.textoApagado }}>Todavía no hay series. Dile a Clau «la serie X sale los sábados, voy en el cap 3 de 10» y aparece aquí.</p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {viendo.map((s) => (
          <TarjetaSerie key={s.nombre} s={s} abierta={abiertas.has(s.nombre)} onAlternar={() => alternar(s.nombre)} onMarcar={marcar} ocupado={ocupado} />
        ))}
      </div>

      {filaVisible.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold" style={{ color: CLARO.textoSuave }}>🎬 En fila para ver</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filaVisible.map((f) => (
              <article key={f.id} className="rounded-xl p-4 space-y-2" style={{ backgroundColor: CLARO.tarjeta, border: `1px dashed ${CLARO.borde}` }}>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-[15px] font-semibold leading-tight" style={{ color: CLARO.texto }}>{f.nombre}</h3>
                  {f.plataforma && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: CLARO.acentoSuave, color: CLARO.acento }}>{f.plataforma}</span>}
                </div>
                {f.detalle && <p className="text-xs" style={{ color: CLARO.textoSuave }}>{f.detalle}</p>}
                <button
                  onClick={() => marcar(f.id, true, true)}
                  disabled={ocupado === f.id}
                  className="text-xs px-3 py-1 rounded-md disabled:opacity-50"
                  style={{ backgroundColor: CLARO.acentoSuave, color: CLARO.acento }}
                >
                  ▶ Ya la empecé
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      {terminadas.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold" style={{ color: CLARO.textoSuave }}>✅ Terminadas</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {terminadas.map((s) => (
              <TarjetaSerie key={s.nombre} s={s} abierta={abiertas.has(s.nombre)} onAlternar={() => alternar(s.nombre)} onMarcar={marcar} ocupado={ocupado} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function TarjetaSerie({ s, abierta, onAlternar, onMarcar, ocupado }: {
  s: Serie
  abierta: boolean
  onAlternar: () => void
  onMarcar: (id: string, visto: boolean) => void
  ocupado: string | null
}) {
  const pct = s.total && s.voy_en !== null ? Math.round((s.voy_en / s.total) * 100) : null
  return (
    <article className="rounded-xl p-4 space-y-3" style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}`, opacity: s.terminada ? 0.7 : 1 }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold leading-tight" style={{ color: CLARO.texto }}>{s.nombre}</h3>
          <p className="text-xs mt-0.5" style={{ color: CLARO.textoSuave }}>
            {s.plataforma ?? 'plataforma por definir'}{s.dia ? ` · sale los ${s.dia}` : ''}
          </p>
        </div>
        {s.plataforma && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: CLARO.acentoSuave, color: CLARO.acento }}>{s.plataforma}</span>}
      </div>

      <div>
        <p className="text-sm" style={{ color: CLARO.texto }}>
          {s.voy_en !== null ? <>Voy en el cap <b>{s.voy_en}</b>{s.total ? <> de {s.total}</> : null}</> : 'Capítulos por definir'}
        </p>
        {pct !== null && (
          <div className="mt-1.5 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: CLARO.chip }}>
            <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: CLARO.acento }} />
          </div>
        )}
      </div>

      {s.proximo && !s.terminada && (
        <div className="flex items-center justify-between gap-2 rounded-lg px-3 py-2" style={{ backgroundColor: CLARO.chip, border: `1px solid ${CLARO.borde}` }}>
          <div className="text-[13px]" style={{ color: CLARO.texto }}>
            <span style={{ color: CLARO.textoSuave }}>Próximo:</span> {s.proximo.cap ? `cap ${s.proximo.cap}` : s.proximo.etiqueta}
            <span className="block text-xs" style={{ color: CLARO.textoSuave }}>{s.proximo.fecha_txt}{s.proximo.hora ? ` · ${s.proximo.hora}` : ''}</span>
          </div>
          <button
            onClick={() => onMarcar(s.proximo!.id, true)}
            disabled={ocupado === s.proximo.id}
            className="text-xs font-medium px-3 py-1.5 rounded-lg disabled:opacity-50"
            style={{ backgroundColor: CLARO.acento, color: '#fff' }}
          >
            ✓ Visto
          </button>
        </div>
      )}

      <button onClick={onAlternar} className="text-xs hover:underline" style={{ color: CLARO.acento }}>
        {abierta ? 'Ocultar capítulos' : `Ver capítulos (${s.caps.length})`}
      </button>
      {abierta && (
        <ul className="space-y-1">
          {s.caps.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={c.visto}
                disabled={ocupado === c.id}
                onChange={(e) => onMarcar(c.id, e.target.checked)}
                className="accent-[#7F77DD]"
              />
              <span style={{ color: c.visto ? CLARO.textoApagado : CLARO.texto, textDecoration: c.visto ? 'line-through' : 'none' }}>
                {c.cap ? `Cap ${c.cap}` : c.etiqueta}
              </span>
              <span className="ml-auto text-xs" style={{ color: CLARO.textoApagado }}>{c.fecha_txt}</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

// ── Mini calendario: a week strip under the search box — which series drops each day ──
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

function hoyCancun(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}
function sumarDias(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
function diaDe(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** day → [{nombre, cap}] : the episodes already scheduled, plus the weekly ones after the last scheduled one. */
function capsPorDia(series: Serie[], desde: string, hasta: string): Map<string, { nombre: string; cap: number | null }[]> {
  const out = new Map<string, { nombre: string; cap: number | null }[]>()
  const poner = (dia: string, nombre: string, cap: number | null) => {
    if (dia < desde || dia > hasta) return
    const lista = out.get(dia) ?? []
    if (!lista.some((x) => x.nombre === nombre)) lista.push({ nombre, cap })
    out.set(dia, lista)
  }
  for (const s of series) {
    const conFecha = s.caps.filter((c) => !c.visto && c.fecha)
    for (const c of conFecha) poner(c.fecha!, s.nombre, c.cap)
    // Weekly projection from the last dated episode, until the last episode (if known).
    const ultimo = s.caps.filter((c) => c.fecha).sort((a, b) => a.fecha!.localeCompare(b.fecha!)).pop()
    if (!ultimo?.fecha) continue
    let dia = sumarDias(ultimo.fecha, 7)
    let cap = ultimo.cap
    while (dia <= hasta) {
      if (cap !== null) cap += 1
      if (s.total !== null && cap !== null && cap > s.total) break
      poner(dia, s.nombre, cap)
      dia = sumarDias(dia, 7)
    }
  }
  return out
}

function MiniCalendario({ series }: { series: Serie[] }) {
  const hoy = hoyCancun()
  const [semana, setSemana] = useState(0)
  const desde = sumarDias(hoy, semana * 7)
  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(desde, i))
  const porDia = capsPorDia(series, dias[0], dias[6])
  return (
    <section className="rounded-xl p-3 space-y-2" style={{ backgroundColor: CLARO.tarjeta, border: `1px solid ${CLARO.borde}` }}>
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold" style={{ color: CLARO.texto }}>📅 Qué sale cada día</h2>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setSemana((n) => n - 1)} className="text-xs px-2 py-0.5 rounded" style={{ color: CLARO.textoSuave, border: `1px solid ${CLARO.borde}` }}>←</button>
          {semana !== 0 && <button onClick={() => setSemana(0)} className="text-xs px-2 py-0.5 rounded" style={{ color: CLARO.textoSuave, border: `1px solid ${CLARO.borde}` }}>hoy</button>}
          <button onClick={() => setSemana((n) => n + 1)} className="text-xs px-2 py-0.5 rounded" style={{ color: CLARO.textoSuave, border: `1px solid ${CLARO.borde}` }}>→</button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1.5 overflow-x-auto">
        {dias.map((d) => {
          const lista = porDia.get(d) ?? []
          const esHoy = d === hoy
          return (
            <div key={d} className="rounded-lg p-1.5 min-h-[72px] min-w-[84px]" style={{ backgroundColor: esHoy ? CLARO.acentoSuave : 'transparent', border: `1px solid ${esHoy ? CLARO.acento : CLARO.borde}` }}>
              <div className="text-[11px] font-semibold mb-1" style={{ color: esHoy ? CLARO.acento : CLARO.textoSuave }}>
                {DIAS_CORTOS[diaDe(d)]} {Number(d.slice(8))}
              </div>
              <div className="space-y-0.5">
                {lista.map((x) => (
                  <div key={x.nombre} className="text-[11px] leading-tight" style={{ color: CLARO.texto }} title={x.nombre}>
                    {x.nombre}{x.cap !== null ? <span style={{ color: CLARO.textoApagado }}> · {x.cap}</span> : null}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
