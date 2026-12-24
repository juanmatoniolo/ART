"use client";
import { notify } from "@/lib/notify";
import { useEffect, useState, useRef, useMemo } from "react";
import Fuse from 'fuse.js';
import { db } from "@/lib/firebase"; // Asegúrate de tener la importación de db
import { ref, update } from "firebase/database"; // Importamos update y ref
import { dniKey, obtenerPacientePami, asegurarPacientePami } from "@/lib/pami";
import { guardarPresupuestoPami, itemsDe, codigosDe } from "@/lib/pami/presupuestos";
import { getSession } from "@/utils/session";
import { formatCurrency } from "@/app/farmacia/utils/farmacia";
import PacienteFormBasico from "./PacienteFormBasico";
import CatalogoProductos from "./CatalogoProductos";
import BorradoresList from "./BorradoresList";
import PresupuestosCompactos, { PAGE_STYLE_COMPACTO } from "./PresupuestoCompacto";
import PresupuestoImprimible from "./PresupuestoImprimible";
import { useReactToPrint } from "react-to-print";
import { CerrarDialogo } from "@/components/pami/circuito/Dialogos";
import { circuitoCerrado, materialesEnEspera, opsPendientes, opsPreactivadas } from "@/lib/pami/circuito";
import styles from "./presupuesto.module.css";

const PACIENTE_VACIO = { dni: "", afiliado: "", nombreCompleto: "", hcPiso: "", hcUti: "", sexo: "", fechaNacimiento: "", telefono: "", domicilio: "", localidad: "", provincia: "", famNombre: "", famParentezco: "", famTelefono: "" };

const desdeDb = (d) => ({
    dni: d.dni || "", afiliado: d.afiliado || "", hcPiso: d.historiaClinicaPiso || d.historiaClinica || "", hcUti: d.historiaClinicaUti || "", sexo: d.sexo || "",
    fechaNacimiento: d.fechaNacimiento || "", telefono: d.telefono || "", domicilio: d.domicilio || "",
    localidad: d.localidad || "", provincia: d.provincia || "",
    nombreCompleto: [d.apellido, d.nombre].filter(Boolean).join(" ").trim(),
    famNombre: d.familiar?.nombre || "", famParentezco: d.familiar?.parentezco || "", famTelefono: d.familiar?.telefono || "",
});

const aDb = (f) => {
    const { famNombre, famParentezco, famTelefono, nombreCompleto, ...resto } = f;
    const partes = String(nombreCompleto || "").trim().split(/\s+/).filter(Boolean);
    return {
        ...resto,
        apellido: (partes[0] || "").toUpperCase(),
        nombre: partes.slice(1).join(" ").toUpperCase(),
        historiaClinicaPiso: (f.hcPiso || "").trim(),
        historiaClinicaUti: (f.hcUti || "").trim(),
        familiar: {
            nombre: (famNombre || "").trim().toUpperCase(),
            parentezco: (famParentezco || "").trim().toUpperCase(),
            telefono: (famTelefono || "").trim()
        }
    };
};

const usuarioActual = () => {
    const s = (typeof getSession === "function" && getSession()) || {};
    return s.user || s.usuario || s.nombre || "sistema";
};

const LOCAL_STORAGE_KEY = "pami:presupuesto:wizard";

const parseNum = (val) => {
    if (val === undefined || val === null || val === "") return 0;
    const num = parseFloat(String(val).replace(",", "."));
    return isNaN(num) ? 0 : num;
};

const parseUnimedical = (data) => {
    let flat = [];
    if (!data || !data.nomencladores) return flat;
    data.nomencladores.forEach(nom => {
        nom.secciones?.forEach(sec => {
            sec.practicas?.forEach(prac => {
                flat.push({
                    codigo: prac.codigo || "",
                    descripcion: prac.descripcion || "",
                    origen: 'UNIMEDICAL',
                    especialidad: nom.nombre,
                    nivel: prac.nivel,
                    esCX: true
                });
            });
        });
    });
    return flat;
};

export default function PresupuestoTab({ items, pacientesDb = [], initialPaciente = null, initialDraft = null, onInitialLoaded }) {
    const [hasMounted, setHasMounted] = useState(false);
    const [paso, setPaso] = useState(1);
    const [paciente, setPaciente] = useState(PACIENTE_VACIO);
    const [oncoplan, setOncoplan] = useState(false);
    const [estado, setEstado] = useState(null);
    const [borradores, setBorradores] = useState([]);
    const [draftActivo, setDraftActivo] = useState(null);
    const [formKey, setFormKey] = useState(0);
    const [carrito, setCarrito] = useState([]);
    const [codigos, setCodigos] = useState([]);
    const [flash, setFlash] = useState("");
    const [saving, setSaving] = useState(false);

    const [formCodigo, setFormCodigo] = useState({
        codigo: "", descripcion: "", monto: "", cantidad: "1", medico: "",
        esCX: false, cirujano: "", ayudante1: "", ayudante2: "", anestesista: ""
    });
    const [nomenclador, setNomenclador] = useState([]);
    const [unimedicalNomenclador, setUnimedicalNomenclador] = useState([]);
    const [busquedaCodigo, setBusquedaCodigo] = useState("");

    const printRef = useRef(null);
    const imprimir = useReactToPrint({
        contentRef: printRef,
        documentTitle: `Presupuesto-${paciente.nombreCompleto || "PAMI"}`,
        pageStyle: `@page { size: A4 portrait; margin: 10mm; } @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }`,
    });

    // Impresión compacta: la medicación va en un solo renglón con su total
    const printCompactoRef = useRef(null);
    const imprimirCompacto = useReactToPrint({
        contentRef: printCompactoRef,
        documentTitle: `Presupuesto-${paciente.nombreCompleto || "PAMI"}`,
        pageStyle: PAGE_STYLE_COMPACTO,
    });

    const mostrarFlash = (m, ms = 3500) => { setFlash(m); setTimeout(() => setFlash(""), ms); };

    useEffect(() => {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (saved) {
            try {
                const data = JSON.parse(saved);
                if (data.paciente) setPaciente(data.paciente);
                setOncoplan(data.oncoplan || false);
                setCarrito(data.carrito || []);
                setCodigos(data.codigos || []);
                setDraftActivo(data.draftActivo || null);
                setPaso(data.paso || 1);
            } catch (e) {
                console.error("Error al recuperar de memoria", e);
            }
        }
        setHasMounted(true);
    }, []);

    useEffect(() => {
        if (!hasMounted) return;
        const timer = setTimeout(() => {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({
                paciente, oncoplan, carrito, codigos, draftActivo, paso
            }));
        }, 500);
        return () => clearTimeout(timer);
    }, [paciente, oncoplan, carrito, codigos, draftActivo, paso, hasMounted]);

    useEffect(() => {
        const URL_NACIONAL = '/archivos/nacional-nomenclador.json';
        const URL_PAMI = '/archivos/pami-nomenclador.json';
        const URL_UNIMEDICAL = '/archivos/NomecladorUnimedical.json';

        Promise.all([
            fetch(URL_PAMI).then(r => r.json()).catch(() => ({ items: [] })),
            fetch(URL_NACIONAL).then(r => r.json()).catch(() => ([])),
            fetch(URL_UNIMEDICAL).then(r => r.json()).catch(() => ({}))
        ]).then(([dataPami, dataNacional, dataUnimedical]) => {
            const itemsPami = (dataPami.items || []).map(i => ({ ...i, origen: 'PAMI' }));
            const arrayNacional = Array.isArray(dataNacional) ? dataNacional : (dataNacional.items || []);
            const itemsNacional = arrayNacional.map(i => ({ ...i, origen: 'NACIONAL', monto: null }));
            setNomenclador([...itemsPami, ...itemsNacional]);
            setUnimedicalNomenclador(parseUnimedical(dataUnimedical));
        });
    }, []);

    const fuse = useMemo(() => {
        if (!nomenclador.length) return null;
        return new Fuse(nomenclador, { keys: [{ name: 'codigo', weight: 3 }, { name: 'descripcion', weight: 1 }, { name: 'origen', weight: 0.5 }], threshold: 0.3, ignoreLocation: true });
    }, [nomenclador]);

    const fuseUnimedical = useMemo(() => {
        if (!unimedicalNomenclador.length) return null;
        return new Fuse(unimedicalNomenclador, { keys: [{ name: 'codigo', weight: 3 }, { name: 'descripcion', weight: 1 }, { name: 'especialidad', weight: 0.5 }], threshold: 0.3, ignoreLocation: true });
    }, [unimedicalNomenclador]);

    useEffect(() => {
        if (!initialPaciente) return;
        const { medicamentos = {}, ...datos } = initialPaciente;
        setPaciente(desdeDb(datos));
        setOncoplan(!!initialPaciente.oncoplan);
        setBorradores(Object.entries(medicamentos).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
        setEstado("existente");

        if (initialDraft) {
            cargarBorrador(initialDraft);
        }
        onInitialLoaded?.();
    }, [initialPaciente, initialDraft]);

    const buscarPaciente = async (rawDni = paciente.dni) => {
        const key = dniKey(rawDni);
        if (key.length < 7) return;
        setEstado("buscando");
        try {
            const data = await obtenerPacientePami(key);
            if (!data) { setBorradores([]); return setEstado("nuevo"); }
            const { medicamentos = {}, ...datos } = data;
            setPaciente(desdeDb(datos));
            setOncoplan(!!data.oncoplan);
            setBorradores(Object.entries(medicamentos).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
            setEstado("existente");
        } catch (e) { setEstado(null); mostrarFlash("Error al buscar paciente."); }
    };

    // 👇 NUEVA FUNCIÓN: ACTUALIZA ONCOPLAN EN FIREBASE AL INSTANTE 👇
    const handleToggleOncoplanDB = async (nuevoValor) => {
        if (!paciente.dni) {
            // Si es un paciente nuevo que aún no se guardó, solo actualizamos el estado local
            setOncoplan(nuevoValor);
            return;
        }

        try {
            const pacienteRef = ref(db, `PAMI/pacientes/${dniKey(paciente.dni)}`);
            await update(pacienteRef, {
                oncoplan: nuevoValor,
                oncoplanEstado: nuevoValor ? "pendiente" : null,
                updatedAt: Date.now()
            });
            setOncoplan(nuevoValor);
            setPaciente(prev => ({ ...prev, oncoplan: nuevoValor, oncoplanEstado: nuevoValor ? "pendiente" : null }));
            mostrarFlash(nuevoValor ? "✅ Paciente guardado como ONCOPLAN." : "ONCOPLAN removido del paciente.");
        } catch (error) {
            console.error("Error al actualizar oncoplan en Firebase:", error);
            mostrarFlash("❌ Error al actualizar ONCOPLAN.");
        }
    };

    const cargarBorrador = (b) => {
        setCarrito(itemsDe(b).map((i) => ({ ...i, id: i.id || `${i.categoria}:${i.key}` })));
        setCodigos(codigosDe(b).map((c) => ({ ...c })));
        setDraftActivo(b);
        mostrarFlash(b.id ? "Borrador cargado. Podés editarlo." : "Borrador cargado.");
    };

    const iniciarNuevoBorrador = () => { setCarrito([]); setCodigos([]); setDraftActivo(null); mostrarFlash("Presupuesto limpio. Podés empezar de cero."); };

    const limpiarTodo = () => {
        if (!confirm("⚠️ ATENCIÓN: ¿Estás seguro de que querés borrar TODO el presupuesto actual?\n\nSe borrarán los datos del paciente, los códigos de prestaciones, los medicamentos del carrito y las notas.\n\nEsta acción no se puede deshacer.")) return;

        setFormKey(prev => prev + 1);
        setPaciente({ ...PACIENTE_VACIO });
        setOncoplan(false);
        setEstado(null);
        setBorradores([]);
        setDraftActivo(null);
        setCarrito([]);
        setCodigos([]);
        setFormCodigo({ codigo: "", descripcion: "", monto: "", cantidad: "1", medico: "", esCX: false, cirujano: "", ayudante1: "", ayudante2: "", anestesista: "" });
        setBusquedaCodigo("");
        setPaso(1);
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        if (onInitialLoaded) onInitialLoaded();
        mostrarFlash("🗑️ Presupuesto borrado por completo. Podés empezar de nuevo.");
    };

    const limpiarCodigos = () => { if (!confirm("¿Vaciar la lista de prestaciones/códigos?")) return; setCodigos([]); };

    const guardarPaciente = async () => {
        if (!paciente.nombreCompleto.trim()) throw new Error("Completá apellido y nombre.");
        const key = dniKey(paciente.dni);
        if (key.length < 7) throw new Error("DNI inválido.");
        if (!paciente.afiliado.trim()) throw new Error("Ingresá el N° de afiliado PAMI.");

        const pacienteAGuardar = { ...paciente };
        Object.keys(pacienteAGuardar).forEach(k => {
            if (typeof pacienteAGuardar[k] === 'string') pacienteAGuardar[k] = pacienteAGuardar[k].toUpperCase();
        });

        // Nos aseguramos de guardar el estado actual de oncoplan
        pacienteAGuardar.oncoplan = oncoplan;
        pacienteAGuardar.oncoplanEstado = oncoplan ? "pendiente" : null;

        await asegurarPacientePami(aDb(pacienteAGuardar), { usuario: usuarioActual() });
        return key;
    };

    // "Guardar y cerrar circuito": a veces el paciente se va sin OP de por medio (pedido 2026-12-24)
    const [cierre, setCierre] = useState(null); // { dni, p }
    const guardarTodo = async (forceNew = false, { cerrar = false } = {}) => {
        try {
            setSaving(true);
            const key = await guardarPaciente();
            const carritoAGuardar = carrito.map(c => ({ ...c, cantidad: parseNum(c.cantidad), nombre: c.nombre.toUpperCase() }));
            const codigosAGuardar = codigos.map(c => ({
                ...c, cantidad: parseNum(c.cantidad), codigo: (c.codigo || "").toUpperCase(), descripcion: (c.descripcion || "").toUpperCase(),
                medico: (c.medico || "").toUpperCase(), cirujano: (c.cirujano || "").toUpperCase(), ayudante1: (c.ayudante1 || "").toUpperCase(), ayudante2: (c.ayudante2 || "").toUpperCase(), anestesista: (c.anestesista || "").toUpperCase()
            }));
            const total = carritoAGuardar.reduce((s, c) => s + c.precio * c.cantidad, 0) + codigosAGuardar.reduce((s, c) => s + ((Number(c.monto) || 0) * c.cantidad), 0);
            const idAGuardar = forceNew ? null : draftActivo?.id;

            const res = await guardarPresupuestoPami(key, { items: carritoAGuardar, codigos: codigosAGuardar, total, oncoplan, opId: draftActivo?.opId || null }, { usuario: usuarioActual(), id: idAGuardar });
            setDraftActivo({ ...draftActivo, id: res.id, items: carritoAGuardar, codigos: codigosAGuardar, total, oncoplan });
            mostrarFlash(forceNew ? "¡Nuevo presupuesto guardado!" : (idAGuardar ? "¡Borrador actualizado!" : "¡Presupuesto guardado!"));
            localStorage.removeItem(LOCAL_STORAGE_KEY); setPaso(1);
            if (cerrar) {
                const p = await obtenerPacientePami(key);
                if (circuitoCerrado(p)) notify.info("El presupuesto se guardó. El circuito de este paciente ya estaba cerrado.");
                else setCierre({ dni: key, p: p || {} });
            }
        } catch (e) { notify(e.message); } finally { setSaving(false); }
    };

    const agregarCodigo = () => {
        if (!formCodigo.codigo && !formCodigo.descripcion) return;
        setCodigos([...codigos, { id: `cod-${Date.now()}`, ...formCodigo, codigo: formCodigo.codigo.toUpperCase(), descripcion: formCodigo.descripcion.toUpperCase(), medico: formCodigo.medico.toUpperCase(), cirujano: formCodigo.cirujano.toUpperCase(), ayudante1: formCodigo.ayudante1.toUpperCase(), ayudante2: formCodigo.ayudante2.toUpperCase(), anestesista: formCodigo.anestesista.toUpperCase(), monto: parseNum(formCodigo.monto), cantidad: String(formCodigo.cantidad).replace(".", ",") }]);
        setFormCodigo({ codigo: "", descripcion: "", monto: "", cantidad: "1", medico: "", esCX: formCodigo.esCX, cirujano: "", ayudante1: "", ayudante2: "", anestesista: "" });
        setBusquedaCodigo("");
    };

    const sugerenciasCodigos = useMemo(() => {
        const q = busquedaCodigo.trim(); if (q.length < 2) return [];
        if (formCodigo.esCX) {
            if (!fuseUnimedical) return [];
            if (/^[\d.\s]+$/.test(q)) return unimedicalNomenclador.filter(n => n.codigo && n.codigo.replace(/\D/g, '').includes(q.replace(/\D/g, ''))).slice(0, 15);
            return fuseUnimedical.search(q, { limit: 15 }).map(r => r.item);
        } else {
            if (!fuse) return [];
            if (/^[\d.\s]+$/.test(q)) return nomenclador.filter(n => n.codigo && n.codigo.replace(/\D/g, '').includes(q.replace(/\D/g, ''))).slice(0, 15);
            return fuse.search(q, { limit: 15 }).map(r => r.item);
        }
    }, [busquedaCodigo, nomenclador, unimedicalNomenclador, fuse, fuseUnimedical, formCodigo.esCX]);

    const seleccionarCodigoNomenclador = (c) => {
        const descCorta = c.descripcion && c.descripcion.length > 100 ? c.descripcion.substring(0, 100).toUpperCase() + "..." : c.descripcion.toUpperCase();
        setFormCodigo({ ...formCodigo, codigo: c.codigo.toUpperCase(), descripcion: descCorta, monto: c.origen === 'PAMI' ? (c.monto || "") : "" });
        setBusquedaCodigo("");
    };

    const total = carrito.reduce((s, c) => s + c.precio * parseNum(c.cantidad), 0) + codigos.reduce((s, c) => s + ((Number(c.monto) || 0) * parseNum(c.cantidad)), 0);

    const cambiarCant = (lista, setLista, id, delta) => setLista(lista.map((x) => (x.id === id ? { ...x, cantidad: String(Math.max(0, parseNum(x.cantidad) + delta)).replace(".", ",") } : x)));
    const escribirCant = (lista, setLista, id, valor) => setLista(lista.map((x) => (x.id === id ? { ...x, cantidad: valor } : x)));
    const totalCodigos = codigos.reduce((s, c) => s + ((Number(c.monto) || 0) * parseNum(c.cantidad)), 0);
    const totalCarrito = carrito.reduce((s, c) => s + c.precio * parseNum(c.cantidad), 0);
    const hecho = { 1: (paciente.dni || "").length >= 7, 2: codigos.length > 0, 3: carrito.length > 0, 4: false };
    const PASOS = [
        [1, "Paciente", paciente.nombreCompleto || (paciente.dni ? `DNI ${paciente.dni}` : "Sin cargar")],
        [2, "Prestaciones", `${codigos.length} ${codigos.length === 1 ? "código" : "códigos"}`],
        [3, "Medicación", `${carrito.length} ${carrito.length === 1 ? "ítem" : "ítems"} (med. y descartables)`],
        [4, "Total", formatCurrency(total)],
    ];

    const cantidad = (item, lista, setLista) => (
        <div className={styles.qtyGroup}>
            <button type="button" className={styles.qtyBtn} aria-label="Restar uno" onClick={() => cambiarCant(lista, setLista, item.id, -1)}>−</button>
            <input className={styles.qtyInput} type="text" inputMode="decimal" aria-label="Cantidad" value={item.cantidad} onChange={(e) => escribirCant(lista, setLista, item.id, e.target.value)} />
            <button type="button" className={styles.qtyBtn} aria-label="Sumar uno" onClick={() => cambiarCant(lista, setLista, item.id, 1)}>+</button>
        </div>
    );

    const navegar = ({ atras, adelante, textoAdelante, onAdelante }) => (
        <div className={styles.pasoNav}>
            {atras ? <button type="button" className={styles.btn} onClick={() => setPaso(atras)}>← Volver</button> : <span />}
            {adelante && <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={onAdelante || (() => setPaso(adelante))}>{textoAdelante} →</button>}
        </div>
    );

    const renderPaso1 = () => (
        <section className={styles.card}>
            <h3 className={styles.cardTitle}><span className={styles.pasoNum}>1</span> Datos del paciente</h3>
            <PacienteFormBasico
                key={formKey}
                paciente={paciente}
                onChange={(p) => setPaciente({ ...paciente, ...p })}
                onDniBlur={() => buscarPaciente()}
                oncoplan={oncoplan}
                onOncoplanChange={handleToggleOncoplanDB}
                statusText={estado === "buscando" ? "Buscando..." : estado === "existente" ? "Paciente encontrado" : ""}
                pacientesDb={pacientesDb}
            />

            {borradores.length > 0 && (
                <div className={styles.bloque}>
                    <div className={styles.bloqueCabeza}>
                        <h4 className={styles.sub}>Presupuestos guardados de este paciente ({borradores.length})</h4>
                        <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={iniciarNuevoBorrador}>+ Empezar uno nuevo</button>
                    </div>
                    <BorradoresList borradores={borradores.map((b) => ({ ...b, pacienteDni: paciente.dni, raw: b }))} onAbrir={cargarBorrador} onEliminar={() => { }} showPaciente={false} />
                </div>
            )}
            {navegar({ adelante: 2, textoAdelante: "Seguir con prestaciones", onAdelante: () => { if (!paciente.dni || paciente.dni.length < 7) return notify("Ingresá un DNI válido."); setPaso(2); } })}
        </section>
    );

    const renderPaso2 = () => (
        <section className={styles.card}>
            <h3 className={styles.cardTitle}><span className={styles.pasoNum}>2</span> Prestaciones (códigos)</h3>

            <div className={styles.seg} role="group" aria-label="Dónde buscar el código">
                <button type="button" aria-pressed={!formCodigo.esCX} onClick={() => setFormCodigo({ ...formCodigo, esCX: false })}>Práctica (Nacional / PAMI)</button>
                <button type="button" aria-pressed={!!formCodigo.esCX} onClick={() => setFormCodigo({ ...formCodigo, esCX: true })}>Cirugía (Unimedical)</button>
            </div>

            <div className={styles.codigoGrid}>
                <label className={`${styles.field} ${styles.buscadorCodigo}`}>
                    <span>Buscar en el nomenclador (código o palabra)</span>
                    <input className={styles.input} value={busquedaCodigo} onChange={e => setBusquedaCodigo(e.target.value)} placeholder={formCodigo.esCX ? "Ej: 10.91.01 o rodilla" : "Ej: 42.01.01 o consulta"} />
                    {busquedaCodigo.trim().length >= 2 && (
                        <ul className={styles.sugerencias}>
                            {sugerenciasCodigos.length > 0 ? sugerenciasCodigos.map((c, idx) => (
                                <li key={`${c.origen}-${c.codigo}-${idx}`}>
                                    <button type="button" className={styles.sugerencia} onMouseDown={(e) => { e.preventDefault(); seleccionarCodigoNomenclador(c); }}>
                                        <span className={`${styles.origen} ${styles[`origen${c.origen}`] || ""}`}>{c.origen}{c.especialidad ? ` · ${c.especialidad}` : ""}</span>
                                        <strong>{c.codigo}</strong>
                                        <span className={styles.sugerenciaDesc}>{c.descripcion}</span>
                                    </button>
                                </li>
                            )) : <li className={styles.sinResultados}>No se encontraron resultados.</li>}
                        </ul>
                    )}
                </label>

                <label className={styles.field}><span>Código</span><input className={styles.input} value={formCodigo.codigo} onChange={e => setFormCodigo({ ...formCodigo, codigo: e.target.value.toUpperCase() })} /></label>
                <label className={`${styles.field} ${styles.ancho2}`}><span>Descripción</span><input className={styles.input} value={formCodigo.descripcion} onChange={e => setFormCodigo({ ...formCodigo, descripcion: e.target.value.toUpperCase() })} maxLength={100} /></label>
                <label className={styles.field}><span>Monto unitario</span><input className={styles.input} type="number" value={formCodigo.monto} onChange={e => setFormCodigo({ ...formCodigo, monto: e.target.value })} placeholder="0.00" /></label>
                <label className={styles.field}><span>Cantidad</span><input className={styles.input} type="text" inputMode="decimal" value={formCodigo.cantidad} onChange={e => setFormCodigo({ ...formCodigo, cantidad: e.target.value })} /></label>

                {formCodigo.esCX && (
                    <>
                        <label className={styles.field}><span>Cirujano</span><input className={styles.input} value={formCodigo.cirujano} onChange={e => setFormCodigo({ ...formCodigo, cirujano: e.target.value.toUpperCase() })} placeholder="DR. APELLIDO" /></label>
                        <label className={styles.field}><span>Ayudante 1</span><input className={styles.input} value={formCodigo.ayudante1} onChange={e => setFormCodigo({ ...formCodigo, ayudante1: e.target.value.toUpperCase() })} placeholder="DR. APELLIDO" /></label>
                        <label className={styles.field}><span>Ayudante 2</span><input className={styles.input} value={formCodigo.ayudante2} onChange={e => setFormCodigo({ ...formCodigo, ayudante2: e.target.value.toUpperCase() })} placeholder="DR. APELLIDO" /></label>
                        <label className={styles.field}><span>Anestesista</span><input className={styles.input} value={formCodigo.anestesista} onChange={e => setFormCodigo({ ...formCodigo, anestesista: e.target.value.toUpperCase() })} placeholder="DR. APELLIDO" /></label>
                    </>
                )}
                <button type="button" className={`${styles.btn} ${styles.btnPrimary} ${styles.agregar}`} onClick={agregarCodigo}>+ Agregar código</button>
            </div>

            <div className={styles.bloqueCabeza}>
                <h4 className={styles.sub}>Códigos agregados ({codigos.length})</h4>
                {codigos.length > 0 && <button type="button" className={`${styles.btn} ${styles.btnSm} ${styles.btnQuitar}`} onClick={limpiarCodigos}>Quitar todos</button>}
            </div>
            {codigos.length === 0 ? <div className={styles.empty}>Todavía no agregaste códigos.</div> : (
                <ul className={styles.items}>
                    {codigos.map((c) => (
                        <li key={c.id} className={styles.item}>
                            <div className={styles.itemTexto}>
                                <span className={styles.itemNombre}><span className={styles.codigoChip}>{c.codigo || "PRÁCTICA"}</span> {c.descripcion}</span>
                                {c.esCX && <span className={styles.itemMeta}>Cirujano: {c.cirujano || "-"} · Ayudantes: {[c.ayudante1, c.ayudante2].filter(Boolean).join(", ") || "-"} · Anestesista: {c.anestesista || "-"}</span>}
                            </div>
                            <div className={styles.itemEdicion}>
                                {!c.esCX && <label className={styles.mini}><span>Médico</span><input className={styles.input} placeholder="APELLIDO" value={c.medico || ""} onChange={(e) => setCodigos(codigos.map(x => x.id === c.id ? { ...x, medico: e.target.value.toUpperCase() } : x))} /></label>}
                                <label className={styles.mini}><span>Cant.</span><input className={styles.input} type="text" inputMode="decimal" value={c.cantidad} onChange={(e) => escribirCant(codigos, setCodigos, c.id, e.target.value)} /></label>
                                <label className={styles.mini}><span>Monto</span><input className={styles.input} type="number" value={c.monto || ""} placeholder="0" onChange={(e) => { const val = Number(e.target.value) || 0; setCodigos(codigos.map(x => x.id === c.id ? { ...x, monto: val } : x)); }} /></label>
                                <strong className={styles.itemSubtotal}>{formatCurrency((c.monto || 0) * parseNum(c.cantidad))}</strong>
                                <button type="button" className={styles.btnQuitarIcono} aria-label={`Quitar ${c.codigo}`} title="Quitar" onClick={() => setCodigos(codigos.filter(x => x.id !== c.id))}>✕</button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {navegar({ atras: 1, adelante: 3, textoAdelante: "Seguir con medicación" })}
        </section>
    );

    const renderPaso3 = () => (
        <section className={styles.card}>
            <h3 className={styles.cardTitle}><span className={styles.pasoNum}>3</span> Medicación y descartables</h3>
            <CatalogoProductos items={items} onAgregar={(item, qty) => {
                setCarrito(prev => {
                    const existing = prev.find(x => x.id === `${item.categoria}:${item.key}`);
                    if (existing) {
                        const currentQty = parseNum(existing.cantidad);
                        return prev.map(x => x.id === existing.id ? { ...x, cantidad: String(currentQty + qty).replace(".", ",") } : x);
                    }
                    return [...prev, { id: `${item.categoria}:${item.key}`, nombre: item.nombre.toUpperCase(), precio: item.precioFacturacion, cantidad: String(qty).replace(".", ",") }];
                });
            }} />
            {navegar({ atras: 2, adelante: 4, textoAdelante: "Ver el total" })}
        </section>
    );

    const renderPaso4 = () => (
        <section className={styles.card}>
            <h3 className={styles.cardTitle}><span className={styles.pasoNum}>4</span> Total y resumen</h3>

            {carrito.length === 0 && codigos.length === 0 && <div className={styles.empty}>No hay ítems cargados.</div>}

            {codigos.length > 0 && (
                <div className={styles.bloque}>
                    <div className={styles.bloqueCabeza}><h4 className={styles.sub}>Prestaciones</h4><span className={styles.subtotal}>{formatCurrency(totalCodigos)}</span></div>
                    <ul className={styles.items}>
                        {codigos.map(c => (
                            <li key={c.id} className={styles.item}>
                                <div className={styles.itemTexto}>
                                    <span className={styles.itemNombre}><span className={styles.codigoChip}>{c.codigo || "PRÁCTICA"}</span> {c.descripcion}</span>
                                    {c.esCX
                                        ? <span className={styles.itemMeta}>Cirujano: {c.cirujano || "-"} · Ayudantes: {[c.ayudante1, c.ayudante2].filter(Boolean).join(", ") || "-"} · Anestesista: {c.anestesista || "-"}</span>
                                        : c.medico && <span className={styles.itemMeta}>DR. {c.medico}</span>}
                                </div>
                                <div className={styles.itemEdicion}>
                                    {cantidad(c, codigos, setCodigos)}
                                    <strong className={styles.itemSubtotal}>{formatCurrency((c.monto || 0) * parseNum(c.cantidad))}</strong>
                                    <button type="button" className={styles.btnQuitarIcono} aria-label={`Quitar ${c.codigo}`} title="Quitar" onClick={() => setCodigos(codigos.filter(x => x.id !== c.id))}>✕</button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {carrito.length > 0 && (
                <div className={styles.bloque}>
                    <div className={styles.bloqueCabeza}><h4 className={styles.sub}>Medicación y descartables</h4><span className={styles.subtotal}>{formatCurrency(totalCarrito)}</span></div>
                    <ul className={styles.items}>
                        {carrito.map(c => (
                            <li key={c.id} className={styles.item}>
                                <div className={styles.itemTexto}>
                                    <span className={styles.itemNombre}>{c.nombre}</span>
                                    <span className={styles.itemMeta}>{formatCurrency(c.precio)} c/u</span>
                                </div>
                                <div className={styles.itemEdicion}>
                                    {cantidad(c, carrito, setCarrito)}
                                    <strong className={styles.itemSubtotal}>{formatCurrency(c.precio * parseNum(c.cantidad))}</strong>
                                    <button type="button" className={styles.btnQuitarIcono} aria-label={`Quitar ${c.nombre}`} title="Quitar" onClick={() => setCarrito(carrito.filter(x => x.id !== c.id))}>✕</button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <div className={styles.cartTotalBox}>
                <span>Total del presupuesto</span>
                <span className={styles.totalValor}>{formatCurrency(total)}</span>
            </div>

            <div className={styles.pasoNav}>
                <button type="button" className={styles.btn} onClick={() => setPaso(3)}>← Volver</button>
                <div className={styles.accionesFinal}>
                    <button type="button" className={styles.btn} onClick={imprimir} disabled={total === 0} title="Con el detalle de cada medicamento y descartable">🖨️ Imprimir</button>
                    <button type="button" className={styles.btn} onClick={imprimirCompacto} disabled={total === 0} title="La medicación y los descartables van en un solo renglón con el total">🖨️ Imprimir compacto</button>
                    {draftActivo?.id ? (
                        <>
                            <button type="button" className={styles.btn} onClick={() => guardarTodo(true)} disabled={saving || total === 0}>{saving ? "Guardando..." : "Guardar como nuevo"}</button>
                            <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => guardarTodo(false)} disabled={saving || total === 0}>{saving ? "Guardando..." : "Actualizar presupuesto"}</button>
                        </>
                    ) : (
                        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => guardarTodo(false)} disabled={saving || total === 0}>{saving ? "Guardando..." : "Guardar presupuesto"}</button>
                    )}
                    <button type="button" className={styles.btn} onClick={() => guardarTodo(false, { cerrar: true })} disabled={saving || total === 0} title="Guarda el presupuesto y cierra el circuito del paciente (egreso, derivación u óbito), aunque no tenga OP">{saving ? "Guardando..." : "Guardar y cerrar circuito"}</button>
                </div>
            </div>

            <div style={{ display: "none" }}>
                <PresupuestoImprimible ref={printRef} paciente={paciente} items={carrito} codigos={codigos} total={total} oncoplan={oncoplan} nro={draftActivo?.id ? draftActivo.id.slice(-6).toUpperCase() : "NUEVO"} />
                <PresupuestosCompactos ref={printCompactoRef} presupuestos={[{
                    key: "actual",
                    nombre: paciente.nombreCompleto || [paciente.apellido, paciente.nombre].filter(Boolean).join(" "),
                    dni: paciente.dni, afiliado: paciente.afiliado, codigos, items: carrito, total, oncoplan,
                }]} />
            </div>
        </section>
    );

    if (!hasMounted) return null;

    return (
        <>
            {flash && <div className={styles.toast}>{flash}</div>}

            <div className={styles.resumenBar}>
                <div className={styles.resumenPaciente}>
                    <strong>{paciente.nombreCompleto || "Paciente sin cargar"}</strong>
                    <span>{paciente.dni ? `DNI ${paciente.dni}` : "Cargá el DNI en el paso 1"}{oncoplan ? " · ONCOPLAN" : ""}{draftActivo?.id ? ` · Presupuesto N° ${draftActivo.id.slice(-6).toUpperCase()}` : " · Nuevo"}</span>
                </div>
                <div className={styles.resumenTotal}>
                    <span>Total</span>
                    <strong>{formatCurrency(total)}</strong>
                </div>
            </div>

            <ol className={styles.wizardNav} aria-label="Pasos del presupuesto">
                {PASOS.map(([n, label, detalle]) => (
                    <li key={n}>
                        <button type="button" aria-current={paso === n ? "step" : undefined}
                            className={`${styles.wizardStep} ${paso === n ? styles.wizardStepActive : hecho[n] ? styles.wizardStepDone : ""}`}
                            onClick={() => setPaso(n)}>
                            <span className={styles.wizardNum}>{paso !== n && hecho[n] ? "✓" : n}</span>
                            <span className={styles.wizardTexto}><b>{label}</b><small>{detalle}</small></span>
                        </button>
                    </li>
                ))}
            </ol>

            <div className={styles.wizardContent}>
                {paso === 1 && renderPaso1()}
                {paso === 2 && renderPaso2()}
                {paso === 3 && renderPaso3()}
                {paso === 4 && renderPaso4()}
            </div>

            {cierre && (
                <CerrarDialogo dni={cierre.dni} motivoInicial="alta" usuario={usuarioActual()}
                    pendientes={opsPendientes(cierre.p).length + opsPreactivadas(cierre.p).length} materiales={materialesEnEspera(cierre.p).length}
                    internado={Object.values(cierre.p.internaciones || {}).some((i) => i.estado === "activa")}
                    onCerrar={() => setCierre(null)} />
            )}
            <div className={styles.borrarTodo}>
                <button type="button" className={`${styles.btn} ${styles.btnSm} ${styles.btnQuitar}`} onClick={limpiarTodo}>Borrar todo y empezar de cero</button>
            </div>
        </>
    );
}
