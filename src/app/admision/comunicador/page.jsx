"use client";
// Comunicador (WhatsApp): componente compartido. Muestra solo los pacientes de las coberturas
// del rol (ver components/Comunicador/Comunicador.jsx y lib/coberturaRol.js).
import { Suspense } from "react";
import Comunicador from "@/components/Comunicador/Comunicador";

export default function ComunicadorPage() {
  return (
    <Suspense fallback={null}>
      <Comunicador />
    </Suspense>
  );
}
