"use client";
// Presupuestos PAMI (misma pantalla en /admin y /administrador).
import { onSharedValue } from "@/lib/dbCache";

import { useEffect, useMemo, useRef, useState } from "react";
import { useReactToPrint } from "react-to-print";
import { useRouter } from "next/navigation";
import { db } from "@/lib/firebase";
import { ref, onValue } from "firebase/database";
import { matchesAllTerms } from "@/app/farmacia/utils/farmacia";
import { obtenerPacientePami } from "@/lib/pami";
import { listarBorradoresGlobales, eliminarPresupuestoPami } from "@/lib/pami/presupuestos";
import PresupuestoTab from "@/components/pami/presupuesto/PresupuestoTab";
import BorradoresList from "@/components/pami/presupuesto/BorradoresList";
import PresupuestosCompactos, { PAGE_STYLE_COMPACTO } from "@/components/pami/presupuesto/PresupuestoCompacto";
import EstadisticasPanel from "@/components/pami/presupuesto/EstadisticasPanel";
import styles from "@/components/pami/presupuesto/presupuesto.module.css";

const p = styles;

export default function PresupuestosPami({ basePath = "/admin" }) {
    const router = useRouter();

    const [solapa, setSolapa] = useState("presupuesto");
    const [items, setItems] = useState([]);
    const [pacientesDb, setPacientesDb] = useState([]);
    const [busquedaBorrador, setBusquedaBorrador] = useState("");
    const [filtroVinculo, setFiltroVinculo] = useState("todos");
    const [pendingOpen, setPendingOpen] = useState(null);
    const [resetKey, setResetKey] = useState(0);
    const [flash, setFlash] = useState("");

    // Selección para imprimir varios compactos (2 por hoja)
    const [seleccion, setSeleccion] = useState(() => new Set());
    const claveDe = (b) => `${b.pacienteDni}-${b.id}`;
    const toggleSel = (b) => setSeleccion((prev) => {
        const n = new Set(prev);
        const k = claveDe(b);
        if (n.has(k)) n.delete(k); else n.add(k);
        return n;
    });
    const printRef = useRef(null);
    const imprimirCompactos = useReactToPrint({
        contentRef: printRef,
        documentTitle: "Presupuestos-PAMI-compactos",
        pageStyle: PAGE_STYLE_COMPACTO,
    });

    const mostrarFlash = (m, ms = 3200) => { setFlash(m); setTimeout(() => setFlash(""), ms); };

    useEffect(() => {
        const unsubMed = onSharedValue("medydescartables", (snap) => {
            if (!snap.exists()) return setItems([]);
            const data = snap.val();
            const lista = [];
            for (const categoria of ["medicamentos", "descartables"]) {
                Object.entries(data[categoria] || {}).forEach(([key, d]) => {
                    lista.push({
                        key,
                        categoria,
                        nombre: d.nombre || key.replace(/_/g, " "),
                        precioFacturacion: d.precioFacturacion ?? 0,
                        presentacion: d.presentacion || "unidad",
                        tipo: categoria === "medicamentos" ? "medicamento" : "descartable",
                        activo: d.activo !== false,
                    });
                });
            }
            setItems(lista.sort((a, b) => a.nombre.localeCompare(b.nombre)));
        });

        const unsubPac = onValue(ref(db, "PAMI/pacientes"), (snap) => {
            const data = snap.val() || {};
            setPacientesDb(Object.entries(data).map(([dni, paciente]) => ({ dni, ...paciente })));
        });

        return () => { unsubMed(); unsubPac(); };
    }, []);

    const borradoresTodos = useMemo(() => listarBorradoresGlobales(pacientesDb), [pacientesDb]);
    const borradoresFiltrados = useMemo(() => {
        let lista = borradoresTodos;
        const q = busquedaBorrador.trim();
        if (q) lista = lista.filter((b) => matchesAllTerms(`${b.pacienteNombre} ${b.pacienteDni} ${b.pacienteAfiliado}`, q));
        if (filtroVinculo === "huerfanos") lista = lista.filter((b) => !b.opId && !b.internacionId && !b.cirugiaId);
        return lista;
    }, [borradoresTodos, busquedaBorrador, filtroVinculo]);

    // En el orden de la lista; solo los que siguen existiendo
    const seleccionados = useMemo(() => {
        const porDni = new Map(pacientesDb.map((pc) => [String(pc.dni), pc]));
        return borradoresTodos
            .filter((b) => seleccion.has(claveDe(b)))
            .map((b) => {
                const pac = porDni.get(String(b.pacienteDni)) || {};
                return {
                    key: claveDe(b),
                    nombre: [pac.apellido, pac.nombre].filter(Boolean).join(", ") || b.pacienteNombre,
                    dni: b.pacienteDni,
                    afiliado: b.pacienteAfiliado,
                    codigos: b.raw?.codigos,
                    items: b.raw?.items,
                    total: b.total,
                    oncoplan: b.oncoplan,
                    fechaMs: b.fechaMs,
                };
            });
    }, [borradoresTodos, seleccion, pacientesDb]);

    const todosMostradosSel = borradoresFiltrados.length > 0 && borradoresFiltrados.every((b) => seleccion.has(claveDe(b)));
    const seleccionarMostrados = () => setSeleccion((prev) => {
        const n = new Set(prev);
        borradoresFiltrados.forEach((b) => (todosMostradosSel ? n.delete(claveDe(b)) : n.add(claveDe(b))));
        return n;
    });

    const abrirBorradorGlobal = async (b) => {
        try {
            const data = await obtenerPacientePami(b.pacienteDni);
            if (!data) return mostrarFlash("No se encontró el paciente.");
            const { medicamentos = {}, ...datos } = data;

            const borradorConId = { ...b.raw, id: b.id };

            setPendingOpen({
                paciente: { dni: b.pacienteDni, ...datos },
                borrador: borradorConId,
            });
            setSolapa("presupuesto");
        } catch (e) { mostrarFlash("Error al abrir borrador."); }
    };

    const iniciarNuevo = () => {
        setPendingOpen(null);
        setResetKey((prev) => prev + 1);
        setSolapa("presupuesto");
    };

    const SOLAPAS = [
        ["presupuesto", "Armar presupuesto", "Paciente, códigos, medicación y total"],
        ["borradores", "Guardados", `${borradoresTodos.length} presupuestos`],
        ["estadisticas", "Estadísticas", "Montos y lo más pedido"],
    ];

    return (
        <div className={`${p.wrapper} ${p.dark}`}>
            <header className={p.headerBar}>
                <button type="button" className={p.btn} onClick={() => router.push(`${basePath}/pami`)}>← PAMI</button>
                <div className={p.headerTitulo}>
                    <h1 className={p.title}>Presupuestos PAMI</h1>
                    <p className={p.headerHint}>Medicación, descartables y prestaciones para pedir a PAMI.</p>
                </div>
                <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={iniciarNuevo}>+ Nuevo presupuesto</button>
            </header>

            <nav className={p.tabs} role="tablist">
                {SOLAPAS.map(([id, label, descripcion]) => (
                    <button key={id} type="button" role="tab" aria-selected={solapa === id}
                        className={`${p.tab} ${solapa === id ? p.tabActive : ""}`} onClick={() => setSolapa(id)}>
                        <span>{label}</span>
                        <small>{descripcion}</small>
                    </button>
                ))}
            </nav>

            {flash && <div className={p.toast}>{flash}</div>}

            {/*
              CLAVE: PresupuestoTab SIEMPRE montado.
              Solo se oculta con display:none cuando no es la solapa activa.
              Cambiar de pestaña NO desmonta ni pierde estado.
            */}
            <div style={{ display: solapa === "presupuesto" ? "block" : "none" }}>
                <PresupuestoTab
                    key={resetKey}
                    items={items}
                    pacientesDb={pacientesDb}
                    initialPaciente={pendingOpen?.paciente}
                    initialDraft={pendingOpen?.borrador}
                    onInitialLoaded={() => setPendingOpen(null)}
                />
            </div>

            {solapa === "borradores" && (
                <section className={p.card}>
                    <h3 className={p.cardTitle}>Presupuestos guardados</h3>
                    <div className={p.grid2}>
                        <input
                            className={p.input}
                            type="search"
                            placeholder="Buscar por paciente, DNI o afiliado…"
                            value={busquedaBorrador}
                            onChange={(e) => setBusquedaBorrador(e.target.value)}
                        />
                        <select className={p.input} value={filtroVinculo} onChange={(e) => setFiltroVinculo(e.target.value)}>
                            <option value="todos">Todos</option>
                            <option value="huerfanos">Sin OP, cirugía ni internación</option>
                        </select>
                    </div>
                    <p className={p.hint}>{borradoresFiltrados.length} {borradoresFiltrados.length === 1 ? "presupuesto" : "presupuestos"}.</p>

                    <div className={p.selBarra}>
                        <button type="button" className={`${p.btn} ${p.btnSm}`} onClick={seleccionarMostrados} disabled={!borradoresFiltrados.length}>
                            {todosMostradosSel ? "Quitar los mostrados" : "Seleccionar los mostrados"}
                        </button>
                        {seleccion.size > 0 && (
                            <button type="button" className={`${p.btn} ${p.btnSm}`} onClick={() => setSeleccion(new Set())}>Limpiar selección</button>
                        )}
                        <span className={p.selCuenta}>
                            {seleccionados.length
                                ? `${seleccionados.length} seleccionado${seleccionados.length === 1 ? "" : "s"} · ${Math.ceil(seleccionados.length / 2)} hoja${Math.ceil(seleccionados.length / 2) === 1 ? "" : "s"}`
                                : "Tildá los presupuestos para imprimirlos compactos, 2 por hoja."}
                        </span>
                        <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={imprimirCompactos} disabled={!seleccionados.length}>
                            🖨️ Imprimir compactos
                        </button>
                    </div>

                    <BorradoresList
                        seleccion={seleccion}
                        onToggle={toggleSel}
                        borradores={borradoresFiltrados}
                        onAbrir={abrirBorradorGlobal}
                        onEliminar={async (b) => {
                            if (confirm(`¿Eliminar el presupuesto de ${b.pacienteNombre || b.pacienteDni}? No se puede deshacer.`)) {
                                await eliminarPresupuestoPami(b.pacienteDni, b.id);
                                mostrarFlash("Eliminado");
                            }
                        }}
                        showPaciente
                    />
                </section>
            )}

            {solapa === "estadisticas" && <EstadisticasPanel pacientesDb={pacientesDb} />}

            <div style={{ display: "none" }}>
                <PresupuestosCompactos ref={printRef} presupuestos={seleccionados} />
            </div>
        </div>
    );
}