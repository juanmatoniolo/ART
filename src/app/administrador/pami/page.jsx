"use client";
// Inicio de PAMI (misma pantalla en /admin y /administrador, ver components/pami/circuito).
import PamiInicio from "@/components/pami/circuito/PamiInicio";

export default function PamiPage() {
  return <PamiInicio basePath="/administrador" />;
}
