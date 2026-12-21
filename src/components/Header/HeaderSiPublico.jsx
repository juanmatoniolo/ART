"use client";
// Cabecera pública (Header) salvo dentro de un panel con su propia barra (AppShell).
// La usan /foja y /foja/medicos, que también se muestran dentro del panel Médicos (/medico).
import { usePathname } from "next/navigation";
import Header from "./Header";

const PANELES = ["/medico", "/admin", "/administrador"];

export default function HeaderSiPublico() {
  const pathname = usePathname() || "";
  if (PANELES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  return <Header />;
}
