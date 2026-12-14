export type Priority = 'urgente' | 'normal' | 'cuando'

/**
 * Fase 9: 'esperando' = in someone else's hands. It leaves "🔥 Hoy sí o sí"
 * and "¿qué sigue?" even with an overdue date, and shows in "⏳ Esperando".
 */
export type TaskEstado = 'abierta' | 'esperando'

export interface Company {
  id: string
  name: string
  color: string
  created_at: string
}

export interface Subtask {
  id: string
  task_id: string
  text: string
  done: boolean
  position?: number
  created_at: string
}

export interface Task {
  id: string
  company_id: string | null
  /** Set when the task is a step of a project (tasks.proyecto_id). */
  proyecto_id?: string | null
  /** Filled in by the Tasks page from proyectos.nombre, to show which project a step belongs to. */
  proyecto_nombre?: string | null
  text: string
  priority: Priority
  due_date: string | null
  /** 'HH:MM:SS' or 'HH:MM' from Postgres `time`; with a date it is a Calendar event (fase 5). */
  due_time?: string | null
  /** Google Calendar event id when one exists for this task. */
  gcal_event_id?: string | null
  start_date: string | null
  /** Second axis, independent of `priority`: does this build something? */
  importante: boolean
  notes: string | null
  link_url: string | null
  link_label: string | null
  done: boolean
  /** Set by a DB trigger when `done` flips to true, cleared when it flips back. */
  completed_at?: string | null
  /** Fase 9: default 'abierta'. Missing before sql/2026-11-asistente-fase9-tablero.sql. */
  estado?: TaskEstado
  /** Fase 9: who the task waits for ("Andrew (TOTT)"). Only meaningful with estado 'esperando'. */
  esperando_a?: string | null
  created_at: string
  company?: Company
  subtasks?: Subtask[]
}

/** "Por dónde iba" — free text only. One live row per company, overwritten. */
export interface NotaEmpresa {
  id: string
  company_id: string
  nota: string
  updated_at: string
}

/** A "por dónde iba" note that was replaced or archived (fase 4b). */
export interface NotaHistorial {
  id: string
  company_id: string
  nota: string
  escrita_en: string | null
  archivada_en: string
}

export type RadarEstado = 'idea' | 'explorando' | 'en progreso' | 'descartado'

export interface RadarItem {
  id: string
  titulo: string
  descripcion: string | null
  categoria: string | null
  estado: RadarEstado
  created_at: string
}

/** A Google account connected in Settings → Conexiones (fase 5). The token never leaves the server. */
export interface ConexionGoogle {
  id: string
  email: string
  scopes: string
  conectado_en: string
  ultimo_uso: string | null
  activa: boolean
  /** Fase 6: roles. Calendar on ONE account at most; mail on any number. */
  usa_calendar: boolean
  usa_gmail: boolean
  /** 'Gabby' | 'Chelsea' — whose mailbox it is. */
  duena: string | null
  /** The company its tasks belong to (null = no company). */
  company_id: string | null
}

// ── Fase 6: correo dentro de GabbyHQ ────────────────────────────────────

export type CorreoUrgencia = 'alta' | 'media' | 'baja'

export type CorreoTipo =
  | 'necesita_respuesta'
  | 'pedido_de_tarea'
  | 'fyi'
  | 'notificacion'
  | 'marketing'
  | 'reunion'
  | 'pago'

export type CorreoEstado =
  | 'nuevo'
  | 'para_chelsea'
  | 'lo_hago_yo'
  | 'tarea'
  | 'archivado'
  | 'respondido'
  | 'registrado'

/** What a rule imported from n8n (or written by hand) does with a match. */
export type ReglaCorreoAccion = 'vip' | 'ruido' | 'solo_app' | 'para_chelsea' | 'lo_hago_yo' | 'archivar' | 'registrar'

export interface ReglaCorreo {
  /** An email, a domain, or a piece of the subject (case-insensitive); `^texto` = the subject starts with it. */
  match: string
  accion: ReglaCorreoAccion
  /** Alert in Telegram even if the action already decided the state. */
  alerta?: boolean
}

/** Ajuste 6c: the language of a mail account's owner. */
export type IdiomaCorreo = 'es' | 'en'

export const IDIOMA_CORREO_LABELS: Record<IdiomaCorreo, string> = { es: '🇲🇽 Español', en: '🇺🇸 English' }

export interface CuentaCorreo {
  id: string
  conexion_id: string
  nombre: string
  duena: string | null
  activa: boolean
  /** 🔔 Alerta: Telegram inmediato + lista de las 8 (column `vip`). */
  vip: string[]
  /** 🔇 Silencio: only recorded, never shown (column `ruido`). */
  ruido: string[]
  /** 📋 Solo app: /correo and the "correos" list, never a Telegram alert (ajuste 6c). */
  solo_app: string[]
  reglas: ReglaCorreo[]
  chat_id_alertas: number | null
  alertar: boolean
  /** "07:00-21:00" in Cancún time. */
  horario_alertas: string
  /** Ajuste 6c: the language of what is meant for the owner (summary, reason, alert, lists). */
  idioma: IdiomaCorreo
  ultimo_history_id: string | null
  created_at: string
  /** Joined for the UI. */
  conexion?: Pick<ConexionGoogle, 'email' | 'usa_gmail' | 'activa' | 'company_id'>
}

export interface Correo {
  id: string
  cuenta_id: string
  gmail_message_id: string
  gmail_thread_id: string | null
  de_nombre: string | null
  de_email: string | null
  asunto: string | null
  resumen: string | null
  cuerpo_texto: string | null
  recibido_en: string | null
  urgencia: CorreoUrgencia | null
  tipo: CorreoTipo | null
  categoria: string | null
  confianza: number | null
  razon: string | null
  estado: CorreoEstado
  alertado: boolean
  decidido_en: string | null
  telegram_chat_id: number | null
  telegram_message_id: number | null
  task_id: string | null
  /** Ajuste 6-6: sender on the VIP list; "respondido" stays 48 h in the lists. */
  vip: boolean
  /** Ajuste 6-6: when the autoresolver saw the reply (kept even if Gabby later makes it a task). */
  respondido_en: string | null
  created_at: string
}

/** The four decisions — the Telegram buttons, the web row and "el correo de Andrew lo hago yo". */
export type CorreoAccion = 'chelsea' | 'yo' | 'tarea' | 'archivar'

export interface CorreoEvaluacion {
  id: string
  correo_id: string
  modelo: string
  urgencia: CorreoUrgencia | null
  tipo: CorreoTipo | null
  razon: string | null
  created_at: string
}

export interface CorreoVeredicto {
  id: string
  correo_id: string
  urgencia: CorreoUrgencia
  tipo: CorreoTipo
  created_at: string
}

export const CORREO_URGENCIA_ORDER: CorreoUrgencia[] = ['alta', 'media', 'baja']

export const CORREO_URGENCIA_EMOJI: Record<CorreoUrgencia, string> = { alta: '✴️', media: '▫️', baja: '▪️' }

export const CORREO_URGENCIA_LABELS: Record<CorreoUrgencia, string> = { alta: 'Alta', media: 'Media', baja: 'Baja' }

export const CORREO_TIPO_LABELS: Record<CorreoTipo, string> = {
  necesita_respuesta: 'Necesita respuesta',
  pedido_de_tarea: 'Pedido de tarea',
  fyi: 'FYI',
  notificacion: 'Notificación',
  marketing: 'Marketing',
  reunion: 'Reunión',
  pago: 'Pago',
}

export const CORREO_ESTADO_LABELS: Record<CorreoEstado, string> = {
  nuevo: 'Nuevo',
  para_chelsea: 'Para Chelsea',
  lo_hago_yo: 'Lo hago yo',
  tarea: 'Tarea',
  archivado: 'Archivado',
  respondido: 'Respondido',
  registrado: 'Silencio (registrado)',
}

export const CORREO_ACCION_LABELS: Record<CorreoAccion, string> = {
  chelsea: 'Para Chelsea',
  yo: 'Lo hago yo',
  tarea: 'Tarea',
  archivar: 'Archivar',
}

/**
 * Ajuste 6c: the three levels a sender can be on, per account. Evaluation
 * order: silencio > alerta > solo_app > the model (alta → alerta, else solo app).
 */
export type NivelRemitente = 'silencio' | 'solo_app' | 'alerta'

export const NIVEL_REMITENTE_EMOJI: Record<NivelRemitente, string> = { silencio: '🔇', solo_app: '📋', alerta: '🔔' }

export const NIVEL_REMITENTE_LABELS: Record<NivelRemitente, string> = { silencio: 'Silencio', solo_app: 'Solo app', alerta: 'Alerta' }

export const REGLA_CORREO_ACCION_LABELS: Record<ReglaCorreoAccion, string> = {
  vip: '🔔 Alerta (alta + Telegram)',
  ruido: '🔇 Silencio (solo registrar, sin IA)',
  solo_app: '📋 Solo app (clasifica, nunca alerta)',
  para_chelsea: 'Auto → Chelsea',
  lo_hago_yo: 'Auto → Gabby (tarea)',
  archivar: 'Auto archivar',
  registrar: 'Solo registrar',
}

/** A monthly payment date (fase 5-C). Not a task: lives in Settings and in Calendar. */
export interface PagoRecurrente {
  id: string
  company_id: string
  nombre: string
  dia_del_mes: number
  monto_texto: string | null
  /** Days before to remind: default [7, 3, 0]. */
  recordatorios: number[]
  gcal_event_id: string | null
  activo: boolean
  created_at: string
}

/** Settings → Asistente (fase 7): what is personalised per person. */
export interface AsistenteConfigRow {
  nombre_persona: string
  nombre_bot: string
  tono: 'informal' | 'formal'
  sugerencias: boolean
}

export interface ApiKey {
  id: string
  label: string
  key: string
  created_at: string
}

export const COMPANY_COLORS: Record<string, string> = {
  teal: '#1D9E75',
  purple: '#7F77DD',
  amber: '#EF9F27',
  coral: '#D85A30',
  blue: '#378ADD',
  pink: '#D4537E',
  gray: '#888780',
}

export const PRIORITY_LABELS: Record<Priority, string> = {
  urgente: 'Urgente',
  normal: 'Normal',
  cuando: 'Cuando pueda',
}

export const RADAR_ESTADO_LABELS: Record<RadarEstado, string> = {
  idea: 'Idea',
  explorando: 'Explorando',
  'en progreso': 'En progreso',
  descartado: 'Descartado',
}

// ── Inbox-IM triage module ──────────────────────────────────────────────

export type ImCategoria =
  | 'cliente'
  | 'facturacion_pagos'
  | 'operativo'
  | 'plataformas_seo'
  | 'informativo'
  | 'promocional_spam'

export type ImUrgencia = 'alta' | 'media' | 'baja'

export type ImTipo =
  | 'needs_reply'
  | 'task_request'
  | 'fyi'
  | 'notification'
  | 'marketing'
  | 'meeting'

export type ImStatus =
  | 'nuevo'
  | 'registrado'
  | 'pasado_a_chelsea'
  | 'lo_resuelvo_yo'
  | 'archivado'
  | 'resuelto'

export interface ImTriaje {
  id: string
  inbox: string
  gmail_message_id: string
  gmail_thread_id: string | null
  remitente: string | null
  asunto: string | null
  recibido_at: string | null
  resumen_ia: string | null
  categoria: ImCategoria | null
  urgencia: ImUrgencia | null
  tipo: ImTipo | null
  requiere_respuesta: boolean | null
  borrador_respuesta: string | null
  status: ImStatus
  asignado_a: string | null
  decidido_at: string | null
  resuelto_at: string | null
  telegram_message_id: string | null
  alertado: boolean | null
  regla_id: string | null
  created_at: string
}

export type ImReglaMatchTipo = 'remitente' | 'dominio' | 'asunto_contiene'
export type ImReglaAccion =
  | 'auto_chelsea'
  | 'auto_gabby'
  | 'auto_archivar'
  | 'solo_registrar'

export interface ImRegla {
  id: string
  inbox: string
  match_tipo: ImReglaMatchTipo
  match_valor: string
  accion: ImReglaAccion
  alerta: boolean
  activa: boolean
  created_at: string
}

// The four row actions — mirror the buttons in the Telegram bot.
export type InboxAction = 'for_chelsea' | 'ill_handle' | 'archive' | 'done'

export const URGENCIA_EMOJI: Record<ImUrgencia, string> = {
  alta: '🔴',
  media: '🟡',
  baja: '🟢',
}

export const URGENCIA_ORDER: ImUrgencia[] = ['alta', 'media', 'baja']

export const URGENCIA_LABELS: Record<ImUrgencia, string> = {
  alta: 'Alta',
  media: 'Media',
  baja: 'Baja',
}

export const IM_CATEGORIA_LABELS: Record<ImCategoria, string> = {
  cliente: 'Cliente',
  facturacion_pagos: 'Facturación/Pagos',
  operativo: 'Operativo',
  plataformas_seo: 'Plataformas/SEO',
  informativo: 'Informativo',
  promocional_spam: 'Promocional/Spam',
}

export const IM_TIPO_LABELS: Record<ImTipo, string> = {
  needs_reply: 'Needs reply',
  task_request: 'Task request',
  fyi: 'FYI',
  notification: 'Notification',
  marketing: 'Marketing',
  meeting: 'Meeting',
}

export const IM_STATUS_LABELS: Record<ImStatus, string> = {
  nuevo: 'Nuevo',
  registrado: 'Registrado',
  pasado_a_chelsea: 'For Chelsea',
  lo_resuelvo_yo: "I'll handle it",
  archivado: 'Archived',
  resuelto: 'Resolved',
}

export const IM_REGLA_MATCH_LABELS: Record<ImReglaMatchTipo, string> = {
  remitente: 'Sender',
  dominio: 'Domain',
  asunto_contiene: 'Subject contains',
}

export const IM_REGLA_ACCION_LABELS: Record<ImReglaAccion, string> = {
  auto_chelsea: 'Auto → Chelsea',
  auto_gabby: 'Auto → Gabby',
  auto_archivar: 'Auto archive',
  solo_registrar: 'Log only',
}
