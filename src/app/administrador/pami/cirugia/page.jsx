"use client";
// Cirugía PAMI (misma pantalla en /admin y /administrador, ver components/pami/cirugia).
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import CirugiaPami from "@/components/pami/cirugia/CirugiaPami";

function Inner() {
    const sp = useSearchParams();
    return <CirugiaPami basePath="/administrador" dniInicial={sp.get("dni") || ""} opIdInicial={sp.get("opId") || ""} cxInicial={sp.get("cx") || ""} />;
}

export default function CirugiaPamiPage() {
    return (
        <Suspense fallback={<div style={{ padding: "2rem", textAlign: "center" }}>Cargando…</div>}>
            <Inner />
        </Suspense>
    );
}
