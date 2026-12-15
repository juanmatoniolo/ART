"use client";
import { notify } from "@/lib/notify";
import { useEffect, useMemo, useState } from "react";
import { onValue, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { matchesAllTerms } from "@/app/farmacia/utils/farmacia";
import { dniKey, asegurarPacientePami } from "@/lib/pami";
import { registroDesdePersona } from "@/lib/personas";
import { getSession } from "@/utils/session";
import BuscadorPersona from "@/components/Admision/BuscadorPersona";
import styles from "./wizard.module.css";

const OncoplanTag = () => (
    <span style={{ padding: "2px 6px", borderRadius: 4, background: "#e11d48", color: "#fff", fontWeight: 700, fontSize: 10, letterSpacing: 0.6 }}>ONCOPLAN</span>
);

export default function Paso1Paciente({ estado, actualizar }) {
    const [busqueda, setBusqueda] = useState("");
    const [pacientes, setPacientes] = useState([]);
    const [cargando, setCargando] = useState(true);
    const [modoManual, setModoManual] = useState(false);
    const [copiedField, setCopiedField] = useState(null);

    const MANUAL_VACIO = { nombreCompleto: "", dni: "", afiliado: "", telefono: "", extra: null };
    const [manual, setManual] = useState(MANUAL_VACIO);
    const [guardandoManual, setGuardandoManual] = useState(false);

    useEffect(() => {
        const unsub = onValue(ref(db, "PAMI/pacientes"), (snap) => {
            const data = snap.val() || {};
            setPacientes(
                Object.entries(data).map(([dni, p]) => ({
                    dni, ...p,
                    nombreCompleto: [p.apellido, p.nombre].filter(Boolean).join(" "),
                }))
            );
            setCargando(false);
        });
        return () => unsub();
    }, []);

    const filtrados = useMemo(() => {
        const q = busqueda.trim();
        if (!q) return pacientes.slice(0, 15);
        return pacientes.filter((p) =>
            matchesAllTerms(`${p.dni} ${p.afiliado || ""} ${p.apellido || ""} ${p.nombre || ""}`, q)
        ).slice(0, 30);
    }, [pacientes, busqueda]);

    const seleccionar = (p) => actualizar({ paciente: p, pacienteKey: dniKey(p.dni) });
    const deseleccionar = () => actualizar({ paciente: null });

    const handleCopy = (text, field) => {
        if (!text) return;
        navigator.clipboard.writeText(text);
        setCopiedField(field);
        setTimeout(() => setCopiedField(null), 2000);
    };

    // 👇 NUEVA FUNCIÓN PARA TILDEAR ONCOPLAN
    const toggleOncoplan = (isChecked) => {
        const pregunta = isChecked
            ? "¿Estás seguro que este paciente es un Onco plan activo?"
            : "¿Quitar la marca de ONCOPLAN de este paciente?";

        if (window.confirm(pregunta)) {
            // Actualizamos el estado local del wizard, para que se guarde al final
            actualizar({ paciente: { ...estado.paciente, oncoplan: isChecked } });
        }
    };

    const existentePami = (dni) => {
        const key = dniKey(dni);
        return key ? pacientes.find((p) => dniKey(p.dni) === key) : null;
    };

    // Paciente general (ART, OS, privados...): si ya está en PAMI se elige ese; si no, se completa el alta.
    const elegirPersona = (persona) => {
        const reg = registroDesdePersona(persona);
        const yaPami = existentePami(reg.dni);
        if (yaPami) { seleccionar(yaPami); return; }
        setManual({
            nombreCompleto: [reg.apellido, reg.nombre].filter(Boolean).join(" "),
            dni: reg.dni,
            afiliado: "",
            telefono: reg.telefono,
            extra: reg,
        });
        setModoManual(true);
    };

    // El alta queda guardada en PAMI (y en pacientes generales) antes de seguir, así todos lo ven.
    const guardarManual = async () => {
        if (!manual.nombreCompleto.trim() || !manual.dni) return notify("Nombre y DNI son obligatorios");
        if (dniKey(manual.dni).length < 7) return notify("Ingresá un DNI válido.");
        const yaPami = existentePami(manual.dni);
        if (yaPami) {
            notify.info("Ese DNI ya está cargado en PAMI: se usa la ficha existente.");
            seleccionar(yaPami);
            setModoManual(false);
            return;
        }
        const extra = manual.extra || {};
        const nombreCompleto = manual.nombreCompleto.trim().toUpperCase();
        const mismoNombre = extra.apellido && nombreCompleto === [extra.apellido, extra.nombre].filter(Boolean).join(" ").toUpperCase();
        const partes = nombreCompleto.split(/\s+/);
        const datos = {
            ...extra,
            dni: manual.dni,
            afiliado: manual.afiliado.trim(),
            telefono: manual.telefono,
            apellido: mismoNombre ? extra.apellido : partes[0] || "",
            nombre: mismoNombre ? extra.nombre : partes.slice(1).join(" "),
            oncoplan: false,
        };
        setGuardandoManual(true);
        try {
            const s = (typeof getSession === "function" && getSession()) || {};
            const { key } = await asegurarPacientePami(datos, { usuario: s.user || s.usuario || s.nombre || "sistema" });
            actualizar({ paciente: { ...datos, dni: key, nombreCompleto }, pacienteKey: key });
            setManual(MANUAL_VACIO);
            setModoManual(false);
        } catch (e) {
            console.error(e);
            notify.error("No se pudo guardar el paciente: " + e.message);
        } finally {
            setGuardandoManual(false);
        }
    };

    return (
        <div>
            <h2 className={styles.titulo}>Paso 1 · Paciente</h2>
            <p className={styles.hint}>Buscá un paciente existente o cargalo manualmente si no está en la base.</p>

            {estado.paciente ? (
                <div style={{ padding: "1.25rem", border: "1px solid var(--accent-border)", borderRadius: "12px", background: "var(--accent-weak)", display: "flex", flexDirection: "column", gap: "1rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--accent-border)", paddingBottom: "0.75rem" }}>
                        <div style={{ fontSize: "1.1rem", fontWeight: 800, color: "var(--text)" }}>
                            Datos del Paciente
                        </div>
                        <button type="button" className={styles.btnSecundario} onClick={deseleccionar} style={{ padding: "4px 12px", fontSize: "0.8rem", minHeight: "32px" }}>Cambiar Paciente</button>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: "1rem" }}>
                        {/* BLOQUE NOMBRE */}
                        <div style={{ background: "var(--surface)", padding: "0.85rem", borderRadius: "8px", border: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div>
                                <div style={{ fontSize: "0.75rem", color: "var(--muted)", textTransform: "uppercase", fontWeight: 700, marginBottom: "4px" }}>Apellido y Nombre</div>
                                <div style={{ fontWeight: 800, fontSize: "1rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                    {estado.paciente.apellido}, {estado.paciente.nombre}
                                </div>
                            </div>
                            <button onClick={() => handleCopy(`${estado.paciente.apellido}, ${estado.paciente.nombre}`, 'nombre')} style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: "6px", padding: "6px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px", fontSize: "0.8rem", color: "var(--text)" }} title="Copiar Nombre">
                                {copiedField === 'nombre' ? "✅" : "📋"}
                            </button>
                        </div>

                        {/* BLOQUE DNI */}
                        <div style={{ background: "var(--surface)", padding: "0.85rem", borderRadius: "8px", border: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div>
                                <div style={{ fontSize: "0.75rem", color: "var(--muted)", textTransform: "uppercase", fontWeight: 700, marginBottom: "4px" }}>DNI</div>
                                <div style={{ fontWeight: 800, fontSize: "1rem" }}>{estado.paciente.dni}</div>
                            </div>
                            <button onClick={() => handleCopy(estado.paciente.dni, 'dni')} style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: "6px", padding: "6px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px", fontSize: "0.8rem", color: "var(--text)" }} title="Copiar DNI">
                                {copiedField === 'dni' ? "✅" : "📋"}
                            </button>
                        </div>

                        {/* BLOQUE AFILIADO */}
                        <div style={{ background: "var(--surface)", padding: "0.85rem", borderRadius: "8px", border: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div>
                                <div style={{ fontSize: "0.75rem", color: "var(--muted)", textTransform: "uppercase", fontWeight: 700, marginBottom: "4px" }}>N° Afiliado</div>
                                <div style={{ fontWeight: 800, fontSize: "1rem" }}>{estado.paciente.afiliado || "—"}</div>
                            </div>
                            <button onClick={() => handleCopy(estado.paciente.afiliado?.split('/')[0] || "", 'afil')} style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: "6px", padding: "6px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px", fontSize: "0.8rem", color: "var(--text)" }} title="Copiar Afiliado">
                                {copiedField === 'afil' ? "✅" : "📋"}
                            </button>
                        </div>
                    </div>

                    {/* 👇 NUEVA SECCIÓN PARA MARCAR ONCOPLAN */}
                    <div style={{
                        marginTop: "0.5rem",
                        padding: "1rem",
                        background: estado.paciente.oncoplan ? "rgba(225, 29, 72, 0.1)" : "var(--surface)",
                        border: estado.paciente.oncoplan ? "1px solid #e11d48" : "1px solid var(--border)",
                        borderRadius: "8px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "0.5rem"
                    }}>
                        <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", fontWeight: 800 }}>
                            <input
                                type="checkbox"
                                checked={!!estado.paciente.oncoplan}
                                onChange={(e) => toggleOncoplan(e.target.checked)}
                                style={{ width: "20px", height: "20px", accentColor: "#e11d48", cursor: "pointer" }}
                            />
                            <span style={{ color: estado.paciente.oncoplan ? "#e11d48" : "var(--text)" }}>
                                Paciente ONCOPLAN Activo
                            </span>
                        </label>
                        {estado.paciente.oncoplan && <OncoplanTag />}
                    </div>
                </div>
            ) : modoManual ? (
                <div style={{ padding: "1.5rem", border: "1px solid var(--border)", borderRadius: "12px", background: "var(--surface-2)" }}>
                    <h3 style={{ fontSize: "1.1rem", marginBottom: "1.25rem", color: "var(--accent)" }}>Cargar Paciente Manualmente</h3>
                    <label className={styles.campo}><span>Apellido y Nombre *</span><input className={styles.input} value={manual.nombreCompleto} onChange={e => setManual({ ...manual, nombreCompleto: e.target.value.toUpperCase() })} /></label>
                    <label className={styles.campo}><span>DNI *</span><input className={styles.input} value={manual.dni} onChange={e => setManual({ ...manual, dni: e.target.value })} /></label>
                    <label className={styles.campo}><span>Afiliado</span><input className={styles.input} value={manual.afiliado} onChange={e => setManual({ ...manual, afiliado: e.target.value })} /></label>
                    <label className={styles.campo}><span>Teléfono</span><input className={styles.input} value={manual.telefono} onChange={e => setManual({ ...manual, telefono: e.target.value })} /></label>

                    <div style={{ display: "flex", gap: "0.5rem", marginTop: "1.5rem" }}>
                        <button type="button" className={styles.btnPrimario} onClick={guardarManual} disabled={guardandoManual} style={{ flex: 1 }}>{guardandoManual ? "Guardando…" : "Guardar y continuar"}</button>
                        <button type="button" className={styles.btnSecundario} onClick={() => { setManual(MANUAL_VACIO); setModoManual(false); }}>Cancelar</button>
                    </div>
                </div>
            ) : (
                <>
                    <input className={styles.input} type="search" placeholder="Buscar por DNI, afiliado o nombre…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />

                    {/* LISTA SIN SCROLL INTERNO */}
                    <ul className={styles.listaResultados}>
                        {cargando && <li className={styles.vacio}>Cargando…</li>}
                        {!cargando && filtrados.length === 0 && <li className={styles.vacio}>No se encontraron pacientes.</li>}
                        {filtrados.map((p) => (
                            <li key={p.dni}>
                                <button type="button" className={styles.item} onClick={() => seleccionar(p)}>
                                    <div>
                                        <strong>{p.nombreCompleto || `DNI ${p.dni}`} {p.oncoplan && <OncoplanTag />}</strong>
                                        <div className={styles.meta}>DNI {p.dni} · Afil {p.afiliado}</div>
                                    </div>
                                </button>
                            </li>
                        ))}
                    </ul>

                    <div style={{ marginTop: "1.5rem" }}>
                        <BuscadorPersona titulo="¿No está en PAMI? Buscalo en pacientes generales (ART, obras sociales, privados)" onElegir={elegirPersona} />
                    </div>

                    <button type="button" className={styles.btnSecundario} style={{ marginTop: "1rem", width: "100%" }} onClick={() => setModoManual(true)}>
                        + Cargar paciente manualmente
                    </button>
                </>
            )}
        </div>
    );
}