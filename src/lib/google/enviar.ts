// Sends one HTML mail from a connected Google account (Gmail API, scope
// gmail.modify — already granted for the mail triage). Used by 👥 Equipo.

import { createServerClient } from '@/lib/supabase-server'
import { GoogleError, accessToken, type ConexionRow } from './oauth'

function b64url(s: string | Buffer): string {
  return Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function cabecera(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`
}

export async function enviarCorreo(desde: string, para: string, asunto: string, html: string): Promise<void> {
  const { data, error } = await createServerClient().from('conexiones_google').select('*').eq('email', desde.toLowerCase()).eq('activa', true).maybeSingle<ConexionRow>()
  if (error) throw new GoogleError(`Supabase conexiones_google: ${error.message}`)
  if (!data) throw new GoogleError(`la cuenta ${desde} no está conectada en Settings → Conexiones`)
  const token = await accessToken(data)
  const mime = [
    `From: GabbyHQ <${desde}>`,
    `To: ${para}`,
    `Subject: ${cabecera(asunto)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(html).toString('base64'),
  ].join('\r\n')
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(mime) }),
  })
  if (!res.ok) {
    const j = await res.json().catch(() => null)
    throw new GoogleError(j?.error?.message ?? `Gmail HTTP ${res.status}`)
  }
}
