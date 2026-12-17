"use client";
// Ficha PAMI con línea de tiempo. ?accion=op | internacion | nota abre esa ventana.
import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import PamiFicha from "@/components/pami/circuito/PamiFicha";

function Inner() {
  const { dni } = useParams();
  const accion = useSearchParams().get("accion") || "";
  return <PamiFicha key={dni} basePath="/administrador" dni={dni} accion={accion} />;
}

export default function FichaPamiPage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
