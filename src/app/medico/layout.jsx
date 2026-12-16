"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BedDouble, BookOpen, FilePlus2, FolderOpen } from "lucide-react";
import AppShell from "@/components/AppShell/AppShell";
import s from "@/components/Admision/admision.module.css";

// Panel Médicos (rol MEDICO, 2026-12-16): ver camas, consultar nomencladores y hacer fojas quirúrgicas.
// Reutiliza las pantallas existentes: Habitaciones (solo lectura para este rol), nomencladores de
// consulta (los mismos del panel OS), /foja (nueva foja) y /foja/medicos (fojas y plantillas).
const SOLAPAS = [
  { href: "/medico", label: "Camas", icon: BedDouble, exacta: true },
  { href: "/medico/nomencladores", label: "Nomencladores", icon: BookOpen },
  { href: "/medico/foja", label: "Nueva foja quirúrgica", icon: FilePlus2 },
  { href: "/medico/fojas", label: "Mis fojas y plantillas", icon: FolderOpen },
];

export default function MedicoLayout({ children }) {
  const pathname = usePathname() || "";
  return (
    <AppShell basePath="/medico" navItems={[]} allowedRoles={["MEDICO", "ADM"]} settingsHref="/medico/opciones" settingsLabel="Opciones">
      <nav className={s.solapas} aria-label="Secciones del panel médico">
        {SOLAPAS.map(({ href, label, icon: Icon, exacta }) => {
          const activa = exacta ? pathname === href : pathname.startsWith(href);
          return (
            <Link key={href} href={href} className={`${s.solapa} ${activa ? s.solapaActiva : ""}`} aria-current={activa ? "page" : undefined}>
              <Icon size={16} aria-hidden /> {label}
            </Link>
          );
        })}
      </nav>
      {children}
    </AppShell>
  );
}
