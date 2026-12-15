"use client";
import { notify } from "@/lib/notify";
import { useState } from "react";
import { getPdfPages } from "@/app/ingresos/helpers";
import styles from "./ingreso.module.css";
import { pedirDorsoIngreso } from "@/lib/formularioCliente";

export default function IngresoPdfPreview({ payload, tipoIngreso, onContinue }) {
    const [loading, setLoading] = useState(false);
    const [pdfUrl, setPdfUrl] = useState(null);
    const [dorsoUrl, setDorsoUrl] = useState(null);

    const generarPDF = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/ingresos", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    payload,
                    fileName: `PAMI_${payload.trabajador.apellido}_${payload.trabajador.dni}.pdf`,
                    pages: getPdfPages(tipoIngreso || payload.tipoIngreso),
                }),
            });
            if (!res.ok) throw new Error(`Error ${res.status}`);
            const blob = await res.blob();
            setPdfUrl(URL.createObjectURL(blob));
            try {
                const dorso = await pedirDorsoIngreso({ payload, pages: getPdfPages(tipoIngreso || payload.tipoIngreso) });
                setDorsoUrl(URL.createObjectURL(dorso));
            } catch (err) {
                console.error(err);
                notify.warning("Se generó el frente, pero no el dorso.");
            }
        } catch (e) {
            notify("No se pudo generar el PDF: " + e.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className={styles.previewBox}>
            <button type="button" className={styles.btnPrimario} onClick={generarPDF} disabled={loading}>
                {loading ? "Generando…" : "🖨️ Generar PDF"}
            </button>
            {pdfUrl && (
                <>
                    <a className={styles.btnSecundario} href={pdfUrl} target="_blank" rel="noopener noreferrer">Abrir PDF</a>
                    <a className={styles.btnSecundario} href={pdfUrl} download={`PAMI_${payload.trabajador.apellido}_${payload.trabajador.dni}.pdf`}>Descargar</a>
                    {dorsoUrl && <a className={styles.btnSecundario} href={dorsoUrl} download={`DORSO_PAMI_${payload.trabajador.apellido}_${payload.trabajador.dni}.pdf`}>Dorso</a>}
                </>
            )}
            {onContinue && (
                <button type="button" className={styles.btnPrimario} onClick={onContinue}>
                    Continuar →
                </button>
            )}
        </div>
    );
}