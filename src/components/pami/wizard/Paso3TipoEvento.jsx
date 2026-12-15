"use client";
import { notify } from "@/lib/notify";
import { useState, useEffect, useMemo } from "react";
import { useRouter, usePathname } from "next/navigation";
import { getSession } from "@/utils/session";
import Fuse from "fuse.js";
import { crearOP, listarOPsPaciente, ESTADOS_OP } from "@/lib/pami/op";
import { guardarPresupuestoPami } from "@/lib/pami/presupuestos";
import CatalogoProductos from "../presupuesto/CatalogoProductos";
import styles from "./wizard.module.css";

const usuarioActual = () => {
    const s = (typeof getSession === "function" && getSession()) || {};
    return s.user || s.usuario || s.nombre || "sistema";
};

const OPCIONES = [
    { id: "op", icon: "📄", label: "Solicitud de OP", desc: "Pedido inicial para que PAMI asigne un número." },
    { id: "material", icon: "📦", label: "Material de Cirugía", desc: "Pedido de insumos para una práctica." },
    { id: "internacion", icon: "🏥", label: "Internación", desc: "Requiere vincular una OP autorizada." },
    { id: "cirugia", icon: "🔪", label: "Cirugía", desc: "Abre la carga de cirugía PAMI (como la solapa CX)." },
];

export default function Paso3TipoEvento({ estado, actualizar, avanzar, volver, items = [] }) {
    const paciente = estado.paciente || {};
    const tipo = estado.tipoEvento;
    const requiereOPExistente = tipo === "internacion" || tipo === "cirugia";
    const esNuevaOP = tipo === "op" || tipo === "material";
    // La cirugía se puede cargar directo, sin OP (se vincula si ya existe). La internación sigue pidiendo OP.
    const opObligatoria = tipo === "internacion";

    const [opsPaciente, setOpsPaciente] = useState([]);
    const [opVinculada, setOpVinculada] = useState(estado.opVinculada?.id || "");
    const [loadingOps, setLoadingOps] = useState(false);
    const [manualOP, setManualOP] = useState("");

    const [formOP, setFormOP] = useState({ nroOP: "", diagnostico: "" });
    const [nomenclador, setNomenclador] = useState([]);
    const [busquedaCodigo, setBusquedaCodigo] = useState("");
    const [codigosAgregados, setCodigosAgregados] = useState([]);

    const [carrito, setCarrito] = useState([]);
    const [saving, setSaving] = useState(false);

    const router = useRouter();
    const panel = usePathname()?.startsWith("/administrador") ? "/administrador" : "/admin";

    // Limpiar datos al cambiar de tipo de evento
    const cambiarTipo = (nuevoTipo) => {
        // La cirugía tiene su propia pantalla (components/pami/cirugia), igual a la solapa CX
        if (nuevoTipo === "cirugia") {
            router.push(`${panel}/pami/cirugia${paciente.dni ? `?dni=${paciente.dni}` : ""}`);
            return;
        }
        actualizar({
            tipoEvento: nuevoTipo,
            op: null,
            opVinculada: null
        });
        setOpVinculada("");
        setManualOP("");
    };

    useEffect(() => {
        if (!requiereOPExistente || !paciente.dni) return;
        setLoadingOps(true);
        listarOPsPaciente(paciente.dni)
            .then(ops => {
                setOpsPaciente(ops);
                if (estado.opVinculada?.id) {
                    setOpVinculada(estado.opVinculada.id);
                    actualizar({ op: estado.opVinculada });
                }
            })
            .finally(() => setLoadingOps(false));
    }, [paciente.dni, requiereOPExistente]); // Al quitar estado.opVinculada evitamos bucles

    useEffect(() => {
        if (!esNuevaOP) return;
        fetch('/archivos/pami-nomenclador.json')
            .then(r => r.json())
            .then(j => { if (j && j.items) setNomenclador(j.items); });
    }, [esNuevaOP]);

    const fuse = useMemo(() => {
        if (!nomenclador.length) return null;
        return new Fuse(nomenclador, { keys: ['codigo', 'descripcion'], threshold: 0.3 });
    }, [nomenclador]);

    const sugerenciasCodigos = useMemo(() => {
        const q = busquedaCodigo.trim();
        if (q.length < 2 || !fuse) return [];
        return fuse.search(q, { limit: 10 }).map(r => r.item);
    }, [busquedaCodigo, fuse]);

    const seleccionarCodigo = (c) => {
        setCodigosAgregados([...codigosAgregados, { ...c, cantidad: 1 }]);
        setBusquedaCodigo("");
    };

    const seleccionarOP = (e) => {
        const id = e.target.value;
        setOpVinculada(id);
        const opObj = opsPaciente.find(o => o.id === id);
        actualizar({ op: opObj });
    };

    const vincularManual = async () => {
        const nro = manualOP.trim();
        if (!nro) return notify("Ingresá un número de OP.");

        const opExistente = opsPaciente.find(o => o.nroOP === nro);
        if (opExistente) {
            setOpVinculada(opExistente.id);
            actualizar({ op: opExistente });
            notify("✅ OP encontrada y vinculada correctamente.");
            setManualOP("");
            return;
        }

        if (!confirm(`La OP N° ${nro} no está en el sistema. ¿Deseás crearla y vincularla para continuar?`)) return;

        setSaving(true);
        try {
            const nuevaOp = await crearOP(
                paciente.dni,
                { dni: paciente.dni, oncoplanPaciente: !!paciente.oncoplan },
                { nroOP: nro, tipo: "internacion", diagnostico: "Diagnóstico a completar" },
                { usuario: usuarioActual() }
            );
            setOpVinculada(nuevaOp.id);
            actualizar({ op: nuevaOp });
            notify("✅ OP creada y vinculada.");
            setManualOP("");
            listarOPsPaciente(paciente.dni).then(setOpsPaciente);
        } catch (e) {
            notify("Error al crear la OP: " + e.message);
        } finally {
            setSaving(false);
        }
    };

    const guardarTodo = async () => {
        if (esNuevaOP && !formOP.diagnostico) return notify("Completá el diagnóstico de la OP.");
        if (opObligatoria && !opVinculada) return notify("Vinculá una OP existente para continuar.");
        if (tipo === "cirugia" && !opVinculada && !confirm("La cirugía se va a cargar sin OP vinculada. ¿Continuar?")) return;

        setSaving(true);
        try {
            const usuario = usuarioActual();
            let opFinal = null;

            if (esNuevaOP) {
                opFinal = await crearOP(
                    paciente.dni,
                    { dni: paciente.dni, oncoplanPaciente: !!paciente.oncoplan },
                    {
                        nroOP: formOP.nroOP,
                        tipo: tipo,
                        diagnostico: formOP.diagnostico,
                        codigosSolicitados: codigosAgregados,
                    },
                    { usuario }
                );
            } else {
                opFinal = opVinculada ? opsPaciente.find(o => o.id === opVinculada) || null : null;
            }

            if (carrito.length > 0) {
                const total = carrito.reduce((s, c) => s + c.precio * (Number(c.cantidad) || 0), 0);
                await guardarPresupuestoPami(
                    paciente.dni,
                    { items: carrito, codigos: [], total, oncoplan: !!paciente.oncoplan, opId: opFinal?.id || null },
                    { usuario }
                );
            }

            actualizar({ op: opFinal, borradorCreado: carrito.length > 0 });
            avanzar();
        } catch (e) {
            console.error(e);
            notify("Error al guardar: " + e.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div>
            <h2 className={styles.titulo}>Paso 2 · Registrar Evento</h2>
            <p className={styles.hint}>Elegí el tipo de registro y completá los datos necesarios.</p>

            <div className={styles.opcionesGrid} style={{ marginBottom: "2rem" }}>
                {OPCIONES.map((op) => (
                    <button
                        key={op.id}
                        type="button"
                        className={`${styles.opcionCard} ${tipo === op.id ? styles.opcionCardActive : ""}`}
                        onClick={() => cambiarTipo(op.id)}
                    >
                        <span className={styles.opcionIcon}>{op.icon}</span>
                        <span className={styles.opcionLabel}>{op.label}</span>
                        <span className={styles.opcionDesc}>{op.desc}</span>
                    </button>
                ))}
            </div>

            {requiereOPExistente && (
                <div style={{ marginBottom: "2rem", padding: "1.25rem", background: "var(--surface-2)", borderRadius: "12px", border: "1px solid var(--border)" }}>
                    <label className={styles.campo}>
                        <span style={{ color: "var(--accent)", fontWeight: "bold", fontSize: "0.9rem" }}>Vincular Orden de Prestación{opObligatoria ? "" : " (opcional)"}</span>
                        <select className={styles.input} value={opVinculada} onChange={seleccionarOP}>
                            <option value="">— Elegí una OP de la lista —</option>
                            {opsPaciente.map((o) => (
                                <option key={o.id} value={o.id}>
                                    OP {o.nroOP || "(Sin N°)"} · {o.diagnostico} · {ESTADOS_OP.find(e => e.id === o.estado)?.label}
                                </option>
                            ))}
                        </select>
                    </label>

                    <div style={{ marginTop: "1rem", paddingTop: "1rem", borderTop: "1px dashed var(--border)" }}>
                        <label className={styles.campo}>
                            <span>¿Ya tenés una OP de este paciente? Ingresala:</span>
                            <div style={{ display: "flex", gap: "0.5rem" }}>
                                <input className={styles.input} value={manualOP} onChange={e => setManualOP(e.target.value)} placeholder="Ej: 12345678" />
                                <button type="button" className={styles.btnPrimario} onClick={vincularManual} disabled={saving || !manualOP.trim()} style={{ whiteSpace: "nowrap", flex: "none" }}>
                                    Vincular
                                </button>
                            </div>
                        </label>
                    </div>
                </div>
            )}

            {esNuevaOP && (
                <div style={{ marginBottom: "2rem", padding: "1.25rem", background: "var(--surface-2)", borderRadius: "12px", border: "1px solid var(--border)" }}>
                    <h3 style={{ fontSize: "1.05rem", marginBottom: "1rem", color: "var(--accent)" }}>Datos del Pedido (OP)</h3>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "1rem" }}>
                        <label className={styles.campo}>
                            <span>N° de OP (Opcional)</span>
                            <input className={styles.input} value={formOP.nroOP} onChange={e => setFormOP({ ...formOP, nroOP: e.target.value })} placeholder="Dejar vacío si no lo tenés" />
                        </label>
                        <label className={styles.campo}>
                            <span>Diagnóstico *</span>
                            <input className={styles.input} value={formOP.diagnostico} onChange={e => setFormOP({ ...formOP, diagnostico: e.target.value.toUpperCase() })} placeholder="Ej: NEUMONÍA" />
                        </label>
                    </div>

                    <label className={styles.campo} style={{ position: "relative" }}>
                        <span>Buscar código en Nomenclador</span>
                        <input className={styles.input} value={busquedaCodigo} onChange={e => setBusquedaCodigo(e.target.value)} placeholder="Ej: 65.00.01..." />
                        {busquedaCodigo.trim().length >= 2 && sugerenciasCodigos.length > 0 && (
                            <ul style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 50, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px", listStyle: "none", padding: ".4rem", margin: ".2rem 0 0 0", boxShadow: "0 8px 24px rgba(0,0,0,0.5)" }}>
                                {sugerenciasCodigos.map((c, i) => (
                                    <li key={i}>
                                        <div onMouseDown={(e) => { e.preventDefault(); seleccionarCodigo(c); }} style={{ padding: ".6rem", cursor: "pointer", borderBottom: "1px solid var(--border)" }}>
                                            <strong>{c.codigo}</strong> - {c.descripcion}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </label>

                    {codigosAgregados.length > 0 && (
                        <div style={{ marginTop: "1rem" }}>
                            {codigosAgregados.map((c, i) => (
                                <div key={i} style={{ display: "flex", justifyContent: "space-between", background: "var(--surface)", padding: "0.6rem 0.8rem", borderRadius: "6px", marginBottom: "0.5rem", fontSize: "0.85rem", border: "1px solid var(--border)" }}>
                                    <span>{c.codigo} - {c.descripcion}</span>
                                    <button onClick={() => setCodigosAgregados(codigosAgregados.filter((_, idx) => idx !== i))} style={{ color: "var(--danger)", background: "none", border: "none", cursor: "pointer", fontWeight: "bold" }}>✕</button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            <div className={styles.navBar} style={{ marginTop: "2rem" }}>
                <button type="button" className={styles.btnSecundario} onClick={volver}>← Atrás</button>
                <button type="button" className={styles.btnPrimario} onClick={guardarTodo} disabled={saving || (opObligatoria && !opVinculada)}>
                    {saving ? "Guardando…" : "Guardar y Continuar →"}
                </button>
            </div>
        </div>
    );
}

Paso3TipoEvento.hideShellNav = true;