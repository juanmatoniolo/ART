"use client";
import { notify } from "@/lib/notify";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { dniKey, asegurarPacientePami, obtenerPacientePami } from "@/lib/pami";
import { registroDesdePersona } from "@/lib/personas";
import BuscadorPersona from "@/components/Admision/BuscadorPersona";
import { getSession } from "@/utils/session";
import PacienteFormBasico from "@/components/pami/presupuesto/PacienteFormBasico";
import styles from "@/components/pami/presupuesto/presupuesto.module.css";

const PACIENTE_VACIO = {
    dni: "", afiliado: "", nombreCompleto: "", historiaClinica: "", sexo: "",
    fechaNacimiento: "", telefono: "", domicilio: "", localidad: "", provincia: "", cp: "",
    famNombre: "", famParentezco: "", famTelefono: "",
    hcPiso: "", hcUti: "",
};

const aDb = (f) => {
    const { famNombre, famParentezco, famTelefono, nombreCompleto, hcPiso, hcUti, ...resto } = f;
    const partes = String(nombreCompleto || "").trim().split(/\s+/).filter(Boolean);
    return {
        ...resto,
        apellido: partes[0] || "",
        nombre: partes.slice(1).join(" "),
        // Mismos nombres que usa la ficha PAMI
        historiaClinicaPiso: (hcPiso || "").trim(),
        historiaClinica: (hcPiso || "").trim(),
        historiaClinicaUti: (hcUti || "").trim(),
        familiar: {
            nombre: (famNombre || "").trim(),
            parentezco: (famParentezco || "").trim(),
            telefono: (famTelefono || "").trim()
        }
    };
};

export default function NuevoPacientePage() {
    const router = useRouter();
    const [paciente, setPaciente] = useState(PACIENTE_VACIO);
    const [oncoplan, setOncoplan] = useState(false);
    const [saving, setSaving] = useState(false);
    const [flash, setFlash] = useState("");
    // Apellido y nombre tal como están en pacientes generales (el formulario los junta en un solo campo)
    const [nombrePersona, setNombrePersona] = useState(null);

    const mostrarFlash = (m) => { setFlash(m); setTimeout(() => setFlash(""), 3000); };

    // Completa el alta con los datos de un paciente general (ART, OS, privados). El afiliado PAMI se carga a mano.
    const completarDesdePersona = async (persona) => {
        const r = registroDesdePersona(persona);
        const completo = [r.apellido, r.nombre].filter(Boolean).join(" ");
        setNombrePersona(r.apellido ? { apellido: r.apellido, nombre: r.nombre, completo } : null);
        setPaciente((prev) => ({
            ...prev,
            dni: r.dni || prev.dni,
            nombreCompleto: completo || prev.nombreCompleto,
            hcPiso: r.historiaClinica || prev.hcPiso,
            hcUti: persona.hcUti || prev.hcUti,
            sexo: r.sexo || prev.sexo,
            fechaNacimiento: r.fechaNacimiento || prev.fechaNacimiento,
            telefono: r.telefono || prev.telefono,
            domicilio: r.domicilio || prev.domicilio,
            localidad: r.localidad || prev.localidad,
            provincia: r.provincia || prev.provincia,
            cp: r.cp || prev.cp,
            famNombre: r.familiar.nombre || prev.famNombre,
            famParentezco: r.familiar.parentezco || prev.famParentezco,
            famTelefono: r.familiar.telefono || prev.famTelefono,
        }));
        try {
            if (r.dni && (await obtenerPacientePami(r.dni))) notify.info("Ya está cargado en PAMI: al guardar se actualizan sus datos.");
        } catch { /* solo es un aviso */ }
    };

    const guardarPaciente = async () => {
        if (!paciente.nombreCompleto.trim()) return mostrarFlash("⚠️ Completá apellido y nombre.");
        if (dniKey(paciente.dni).length < 7) return mostrarFlash("⚠️ Ingresá un DNI válido.");
        if (!paciente.afiliado.trim()) return mostrarFlash("⚠️ Ingresá el N° de afiliado PAMI.");

        setSaving(true);
        try {
            const s = (typeof getSession === "function" && getSession()) || {};
            const usuario = s.user || s.usuario || s.nombre || "sistema";

            const datos = aDb(paciente);
            if (nombrePersona && paciente.nombreCompleto.trim().toUpperCase() === nombrePersona.completo.toUpperCase()) {
                datos.apellido = nombrePersona.apellido;
                datos.nombre = nombrePersona.nombre;
            }
            await asegurarPacientePami({
                ...datos,
                oncoplan,
                oncoplanEstado: oncoplan ? "pendiente" : null
            }, { usuario });

            mostrarFlash("✅ Paciente guardado correctamente.");
            setTimeout(() => router.push("/administrador/pami"), 1200);
        } catch (e) {
            console.error(e);
            notify("Error al guardar el paciente: " + e.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className={`${styles.wrapper} ${styles.dark}`} style={{ display: "flex", justifyContent: "center" }}>
            <div style={{ width: "100%", maxWidth: "900px", marginTop: "2rem" }}>

                <div className={styles.headerBar}>
                    <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
                        <button type="button" className={styles.btn} onClick={() => router.push("/administrador/pami")}>
                            ← Volver
                        </button>
                        <h2 className={styles.title} style={{ margin: 0 }}>Agregar Paciente</h2>
                    </div>
                </div>

                {flash && <div className={styles.toast}>{flash}</div>}

                <div className={styles.card}>
                    <p className={styles.hint} style={{ marginBottom: "1.5rem" }}>
                        Cargá todos los datos del paciente. Esta información se usará para autocompletar futuras OPs, Cirugías e Internaciones, y queda en el padrón general de pacientes (lo ven Admisión y todos los paneles).
                    </p>

                    <div style={{ marginBottom: "1.5rem" }}>
                        <BuscadorPersona titulo="¿Ya es paciente de la clínica (ART, obra social, privado)? Buscalo para no cargar todo de nuevo" onElegir={completarDesdePersona} />
                    </div>

                    <PacienteFormBasico
                        paciente={paciente}
                        onChange={(p) => setPaciente({ ...paciente, ...p })}
                        onDniBlur={() => { }}
                        oncoplan={oncoplan}
                        onOncoplanChange={setOncoplan}
                        pacientesDb={[]}
                    />

                    <div style={{ display: "flex", justifyContent: "flex-end", gap: "1rem", marginTop: "2rem", borderTop: "1px solid var(--border)", paddingTop: "1.5rem" }}>
                        <button type="button" className={styles.btn} onClick={() => router.push("/administrador/pami")} disabled={saving}>
                            Cancelar
                        </button>
                        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={guardarPaciente} disabled={saving} style={{ minWidth: "200px" }}>
                            {saving ? "Guardando..." : "Guardar Paciente"}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}