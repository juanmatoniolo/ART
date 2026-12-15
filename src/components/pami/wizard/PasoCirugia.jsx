"use client";
import { notify } from "@/lib/notify";
import { useState } from "react";
import { getSession } from "@/utils/session";
import { guardarCirugiaPami } from "@/lib/pami/cirugias";
import { PAGINAS_FORMULARIO } from "@/lib/formularioPaginas";
import { pedirDorsoIngreso } from "@/lib/formularioCliente";
import styles from "./PasoEvento.module.css";

const usuarioActual = () => {
    const s = (typeof getSession === "function" && getSession()) || {};
    return s.user || s.usuario || s.nombre || "sistema";
};

function Campo({ label, error, children }) {
    return (
        <label className={styles.campo}>
            <span>{label}</span>
            {children}
            {error && <div className={styles.errorText}>{error}</div>}
        </label>
    );
}

export default function PasoCirugia({ estado, actualizar, avanzar, volver }) {
    const paciente = estado.paciente || {};
    const op = estado.op || {};

    const [form, setForm] = useState({
        procedimiento: op.diagnostico || "",
        doctor: paciente.cirujano || "",
        fechaCirugia: new Date().toISOString().slice(0, 10),
        diagnostico: op.diagnostico || "",
    });

    const [saving, setSaving] = useState(false);
    const [resultado, setResultado] = useState(estado.cirugia || null);
    const [pdfFrente, setPdfFrente] = useState(null);
    const [pdfDorso, setPdfDorso] = useState(null);
    const [generandoPdf, setGenerandoPdf] = useState(false);

    const onChange = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

    const guardar = async () => {
        if (!form.diagnostico || !form.procedimiento) return notify("Completá el diagnóstico y procedimiento.");

        setSaving(true);
        try {
            const res = await guardarCirugiaPami({
                pacienteDni: paciente.dni,
                pacienteData: paciente,
                opId: op.id,
                grupoMedico: { cirujano: form.doctor, ayudante1: paciente.ayudante1, ayudante2: paciente.ayudante2, anestesista: paciente.anestesista },
                form: {
                    tipoIngreso: "CIRUGIA",
                    trabajadorApellido: paciente.apellido,
                    trabajadorNombre: paciente.nombre,
                    trabajadorDni: paciente.dni,
                    trabajadorNacimiento: paciente.fechaNacimiento,
                    trabajadorSexo: paciente.sexo,
                    trabajadorTelefono: paciente.telefono,
                    trabajadorCalle: paciente.domicilio,
                    trabajadorLocalidad: paciente.localidad,
                    trabajadorProvincia: paciente.provincia,
                    OS: "PAMI",
                    afiliadoPaciente: paciente.afiliado,
                    historiaClinica: paciente.historiaClinica,
                    familiarNombre: paciente.familiar?.nombre || "",
                    familiarParentezco: paciente.familiar?.parentezco || "",
                    familiarTelefono: paciente.familiar?.telefono || "",
                    diaCirugia: form.fechaCirugia.split("-")[2],
                    mesCirugia: form.fechaCirugia.split("-")[1],
                    anioCirugia: form.fechaCirugia.split("-")[0],
                    medicoSolicitante: form.doctor,
                    diagnostico: form.diagnostico,
                    procedimiento: form.procedimiento,
                },
                oncoplan: !!paciente.oncoplan,
                usuario: usuarioActual(),
            });
            setResultado(res);
            actualizar({ cirugia: res });
        } catch (err) {
            console.error(err);
            notify("Error al guardar la cirugía: " + err.message);
        } finally {
            setSaving(false);
        }
    };

    // Formulario único de internación (INT-UIT-FOJA), hojas de CX: frente y dorso con la misma cantidad de hojas.
    const generarPDF = async () => {
        if (!resultado?.payload) return;
        setGenerandoPdf(true);
        try {
            const payload = resultado.payload;
            const base = `CX_${paciente.apellido || "PACIENTE"}_${paciente.dni || ""}`;
            const res = await fetch("/api/ingresos", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ payload, fileName: `${base}.pdf`, pages: PAGINAS_FORMULARIO.CX }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            setPdfFrente(URL.createObjectURL(await res.blob()));
            try {
                const dorso = await pedirDorsoIngreso({ payload, pages: PAGINAS_FORMULARIO.CX, fileName: `${base}_DORSO.pdf` });
                setPdfDorso(URL.createObjectURL(dorso));
            } catch (e) {
                console.error(e);
                notify.warning("Se generó el frente, pero no el dorso.");
            }
        } catch (err) {
            console.error(err);
            notify("No se pudo generar el PDF: " + err.message);
        } finally {
            setGenerandoPdf(false);
        }
    };

    if (resultado) {
        return (
            <div className={styles.paso}>
                <h2 className={styles.titulo}>✅ Cirugía guardada</h2>
                <p className={styles.hint}>{op.id ? "La cirugía se registró y se vinculó a la OP." : "La cirugía se registró (sin OP vinculada)."}</p>

                <div className={styles.pdfBox}>
                    <div>
                        <strong>Formulario de la cirugía</strong>
                        <p className={styles.hint}>Formulario único de internación con las hojas de CX. El dorso trae la misma cantidad de hojas para imprimir doble faz.</p>
                    </div>
                    <div className={styles.actions}>
                        <button type="button" className={styles.btnPrimary} onClick={generarPDF} disabled={generandoPdf}>
                            {generandoPdf ? "Generando…" : pdfFrente ? "🖨️ Volver a generar" : "🖨️ Generar frente y dorso"}
                        </button>
                        {pdfFrente && (
                            <>
                                <a className={styles.btnSecondary} href={pdfFrente} target="_blank" rel="noopener noreferrer">📂 Abrir frente</a>
                                <a className={styles.btnSecondary} href={pdfFrente} download={`CX_${paciente.apellido || "PACIENTE"}_${paciente.dni || ""}.pdf`}>⬇️ Frente</a>
                            </>
                        )}
                        {pdfDorso && (
                            <a className={styles.btnSecondary} href={pdfDorso} download={`CX_${paciente.apellido || "PACIENTE"}_${paciente.dni || ""}_DORSO.pdf`}>⬇️ Dorso</a>
                        )}
                    </div>
                </div>

                <div className={styles.actions}>
                    <button type="button" className={styles.btnPrimary} onClick={avanzar}>Continuar →</button>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.paso}>
            <h2 className={styles.titulo}>Cirugía</h2>
            <p className={styles.hint}>Completá los detalles del procedimiento quirúrgico.</p>

            <Campo label="Procedimiento / Cirugía *">
                <input className={styles.input} value={form.procedimiento} onChange={onChange("procedimiento")} />
            </Campo>

            <Campo label="Diagnóstico *">
                <input className={styles.input} value={form.diagnostico} onChange={onChange("diagnostico")} />
            </Campo>

            <div className={styles.row2}>
                <Campo label="Cirujano">
                    <input className={styles.input} value={form.doctor} onChange={onChange("doctor")} />
                </Campo>
                <Campo label="Fecha de Cirugía">
                    <input className={styles.input} type="date" value={form.fechaCirugia} onChange={onChange("fechaCirugia")} />
                </Campo>
            </div>

            <div className={styles.actions}>
                <button type="button" className={styles.btnSecondary} onClick={volver}>← Atrás</button>
                <button type="button" className={styles.btnPrimary} onClick={guardar} disabled={saving}>
                    {saving ? "Guardando…" : "Guardar cirugía"}
                </button>
            </div>
        </div>
    );
}

PasoCirugia.hideShellNav = true;