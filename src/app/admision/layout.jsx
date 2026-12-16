"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import AppShell from "@/components/AppShell/AppShell";
import { HardHat, HeartPulse, Building2, BedDouble, UserRound, FileText, FolderOpen, MessageCircle } from "lucide-react";
import s from "@/components/Admision/admision.module.css";

// Panel de Admisión: roles MESA_ENTRADA y RECEPCION. ROOT y ADM también entran.
// Cada solapa es una ruta: /admision/siniestros, /hc, /pami, /os, /privados, /habitaciones.
// "Internaciones" (/admision/ingresos, misma pantalla que /ingresos): carga de internaciones de PISO,
// UTI o CX y genera la carpeta (formulario INT-UIT-FOJA con las hojas de cada tipo).
const SOLAPAS = [
  { href: "/admision/siniestros", label: "Siniestros ART", icon: HardHat },
  { href: "/admision/hc", label: "Historias clínicas", icon: FileText },
  { href: "/admision/pami", label: "Pacientes PAMI", icon: HeartPulse },
  { href: "/admision/os", label: "Pacientes OS", icon: Building2 },
  { href: "/admision/privados", label: "Pacientes privados", icon: UserRound },
  { href: "/admision/ingresos", label: "Internaciones", icon: FolderOpen },
  { href: "/admision/habitaciones", label: "Habitaciones", icon: BedDouble },
  { href: "/admision/comunicador", label: "Comunicador", icon: MessageCircle },
];

export default function AdmisionLayout({ children }) {
  const pathname = usePathname() || "";
  return (
    <AppShell basePath="/admision" homeHref="/admision/siniestros" navItems={[]} allowedRoles={["MESA_ENTRADA", "RECEPCION", "ADM"]} settingsHref="/admision/opciones" settingsLabel="Opciones">
      <nav className={s.solapas} aria-label="Secciones de admisión">
        {SOLAPAS.map(({ href, label, icon: Icon }) => {
          const activa = pathname.startsWith(href);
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
