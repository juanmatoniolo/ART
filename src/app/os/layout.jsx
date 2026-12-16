'use client';

import AppShell from '@/components/AppShell/AppShell';
import { Receipt, Handshake, BookOpen, FolderTree, BedDouble, MessageCircle } from 'lucide-react';
import styles from './os.module.css';

const NAV_ITEMS = [
  { href: '/med-descartables', label: 'Facturación', icon: Receipt },
  { href: '/conveniosos', label: 'Convenios', icon: Handshake },
  { href: '/nomencladores', label: 'Nomencladores', icon: BookOpen },
  { href: '/cx', label: 'CX', icon: FolderTree },
  { href: '/comunicador', label: 'Comunicador', icon: MessageCircle },
  // Solo lectura: disponibilidad de camas (no edita ni ocupa)
  { href: '/habitaciones', label: 'Habitaciones', icon: BedDouble },
];


export default function OSLayout({ children }) {
  return (
    <AppShell
      basePath="/os"
      homeHref="/os/inicio"
      navItems={NAV_ITEMS}
      allowedRoles={["OS"]}
    >
      <div className={styles.scope}>{children}</div>
    </AppShell>
  );
}
