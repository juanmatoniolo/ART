"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BedDouble, FileText, FolderOpen } from "lucide-react";
import AppShell from "@/components/AppShell/AppShell";
import s from "@/components/Admision/admision.module.css";

// Panel de Enfermería (rol ENFERMERO): croquis de camas e historias clínicas.
// Camas: ocupa, traslada y da egreso; no edita sectores ni habitaciones (lo impiden también las reglas).
// HC: busca y crea; no edita las existentes (ver puedeEditar en historia-clinica/page.jsx).
// Internaciones: misma pantalla que /ingresos (PISO, UTI o CX; genera la carpeta en PDF).
const SOLAPAS = [
  { href: "/enfermeria", label: "Habitaciones", icon: BedDouble, exacta: true },
  { href: "/enfermeria/hc", label: "Historias clínicas", icon: FileText },
  { href: "/enfermeria/internaciones", label: "Internaciones", icon: FolderOpen },
];

export default function EnfermeriaLayout({ children }) {
  const pathname = usePathname() || "";
  return (
    <AppShell basePath="/enfermeria" navItems={[]} allowedRoles={["ENFERMERO", "ADM"]} settingsHref="/enfermeria/opciones" settingsLabel="Opciones">
      <nav className={s.solapas} aria-label="Secciones de enfermería">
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
