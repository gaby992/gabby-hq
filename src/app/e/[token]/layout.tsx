import type { Metadata } from 'next'

// What WhatsApp shows when Gabby pastes the member's link.
export const metadata: Metadata = {
  title: 'Mis tareas · Equipo de Gabby',
  description: 'Tus tareas con fechas, Loom y links, y tu calendario. Cuando termines una, dale ✅ Terminada.',
  robots: { index: false, follow: false },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
