"use client";
// Croquis de habitaciones y camas (Admisión).
// Datos en `habitaciones/` (ver permissions.js): MESA_ENTRADA y RECEPCION editan el croquis;
// ENFERMERO ocupa, traslada y da egreso (no edita el croquis); ART (y PAMI), Obras sociales y UTI solo ven.
// Ocupar una cama abre el formulario único (IngresoForm): guarda paciente + ingreso.
//   sectores/{id}:  { nombre, tipo: "PISO" | "UTI", orden }
//   habs/{id}:      { sectorId, nombre, orden, oxigeno }
//   camas/{id}:     { habId, nombre, orden, estado, nota, oxigeno?, respirador?, paciente?: {...}, updatedAt, updatedBy }
//   (oxigeno/respirador por cama: en UTI no todas las camas tienen; el O₂ de la habitación vale para todas sus camas)
//   historial/{camaId}/{id}: { paciente, desde, hasta, egresoPor }
// paciente.desde = ingreso a ESA cama; paciente.ingresoDesde = inicio de la internación (se conserva en los
// traslados). En las camas se muestran días corridos (cambios de fecha, mínimo 1) con hora de entrada
// y salida; en una internación con traslados se separan días de piso y de UTI (lib/diasInternacion).
// Cada ingreso, egreso, traslado, cambio de estado o de HC deja además un registro en
// `movimientos-camas` (nodo aparte, ver Movimientos.jsx), en la misma escritura.
// paciente.germenes = true: aislamiento (gérmenes resistentes). Va en el paciente (no en la cama): lo acompaña en los
// traslados, queda en el historial y se va con el egreso. Se marca al ingresar o en la cama ocupada.
// El paciente se guarda copiado en la cama (nombre, DNI, cobertura) para que
// quien solo ve el croquis no necesite leer los nodos de pacientes.
import { useEffect, useMemo, useState } from "react";
import { ref, push, update } from "firebase/database";
import { ChevronDown, ChevronUp, X, BedSingle, Wind, Minimize2, Maximize2, LayoutGrid, ArrowLeftRight, BarChart3, Pencil, Check, UserPlus, Search } from "lucide-react";
import { db } from "@/lib/firebase";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { canUse } from "@/lib/roles";
import { puedeVerPaciente, coberturasPermitidas } from "@/lib/coberturaRol";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { cerrarIngreso, moverIngreso, siglaCobertura, pacienteMov, movimientoCambios, asignarHC } from "@/lib/ingresoUnico";
import IngresoForm from "./IngresoForm";
import EditarPacienteCama from "./EditarPacienteCama";
import { HcCama, TrasladoCama, EgresoCama } from "./CamaAcciones";
import Movimientos from "./Movimientos";
import EstadisticasCamas from "./EstadisticasCamas";
import { diasCorridos, diasPorTipo, textoDias, clavePaciente, UNION_MS } from "@/lib/diasInternacion";
import s from "./admision.module.css";

const ROOT = "habitaciones";

export const ESTADOS = [
  { id: "libre", label: "Libre", color: "#22c55e" },
  { id: "ocupada", label: "Ocupada", color: "#ef4444" },
  { id: "reservada", label: "Reservada", color: "#3b82f6" },
  { id: "limpieza", label: "En limpieza", color: "#f59e0b" },
  { id: "bloqueada", label: "Bloqueada", color: "#64748b" },
];
const estadoDe = (id) => ESTADOS.find((e) => e.id === id) || ESTADOS[0];

// Aislamiento (gérmenes resistentes; el campo se llama `germenes`): la cama sigue "Ocupada" y suma esta marca
const GERMENES = "Aislamiento";
/**
 * Resumen de un tipo de cama (pedido 2026-12-18: que se entienda de un vistazo cuántas hay libres,
 * ocupadas y en total): números grandes con su nombre, barra repartida por estado y extras abajo.
 */
// Singular / plural de cada estado para el resumen
const ESTADO_TXT = { libre: ["libre", "libres"], ocupada: ["ocupada", "ocupadas"], reservada: ["reservada", "reservadas"], limpieza: ["en limpieza", "en limpieza"], bloqueada: ["bloqueada", "bloqueadas"] };
const txtEstado = (id, n) => ESTADO_TXT[id]?.[n === 1 ? 0 : 1] || id;

/**
 * Resumen de un tipo de cama (2026-12-18): tres casillas iguales en todas las tarjetas
 * (libres, ocupadas, no disponibles), barra repartida por estado y extras al pie.
 */
function ResumenCamas({ titulo, r }) {
  const otras = ESTADOS.filter((x) => !["libre", "ocupada"].includes(x.id) && r.porEstado[x.id] > 0);
  const noDisp = otras.reduce((a, x) => a + r.porEstado[x.id], 0);
  const total = Math.max(1, r.total);
  const casillas = [
    { id: "libre", n: r.libres, label: txtEstado("libre", r.libres), color: estadoDe("libre").color },
    { id: "ocupada", n: r.ocupadas, label: txtEstado("ocupada", r.ocupadas), color: estadoDe("ocupada").color },
    { id: "otras", n: noDisp, label: noDisp === 1 ? "otra" : "otras", color: "#94a3b8",
      detalle: otras.map((x) => `${r.porEstado[x.id]} ${txtEstado(x.id, r.porEstado[x.id])}`).join(" · ") },
  ];
  return (
    <section className={s.stat} aria-label={`${titulo}: ${r.libres} libres, ${r.ocupadas} ocupadas y ${noDisp} no disponibles de ${r.total}`}>
      <div className={s.resumenHead}>
        <span className={s.statLabel}>{titulo}</span>
        <span className={s.resumenTotal}><b>{r.total}</b> en total</span>
      </div>
      <div className={s.resumenCasillas}>
        {casillas.map((c) => (
          <div key={c.id} className={`${s.resumenCasilla} ${c.n ? "" : s.resumenCero}`} style={{ "--estado": c.color }}>
            <b>{c.n}</b>
            <span>{c.label}</span>
            {c.detalle !== undefined && <small>{c.detalle || "\u00a0"}</small>}
          </div>
        ))}
      </div>
      <div className={s.resumenBarra} aria-hidden>
        {ESTADOS.filter((x) => r.porEstado[x.id] > 0).map((x) => (
          <span key={x.id} style={{ flexGrow: r.porEstado[x.id], flexBasis: `${(r.porEstado[x.id] / total) * 100}%`, background: x.color }} title={`${x.label}: ${r.porEstado[x.id]}`} />
        ))}
      </div>
      <div className={s.resumenExtra}>
        <span><span className={s.o2}>O₂</span> {r.libresO2} {r.libresO2 === 1 ? "libre" : "libres"} con oxígeno</span>
        <span><span className={s.resp}><Wind size={11} aria-hidden /> Resp.</span> {r.respiradores ? `${r.libresResp} de ${r.respiradores} ${r.libresResp === 1 ? "libre" : "libres"}` : "sin respiradores"}</span>
        {r.germenes > 0 && <MarcaGermen texto={`${r.germenes} en aislamiento`} />}
      </div>
    </section>
  );
}

const conGermenes = (c) => c?.estado === "ocupada" && c.paciente?.germenes === true;
const MarcaGermen = ({ texto }) => (
  <span className={s.germen} title={`${GERMENES}: extremar cuidados`}>
    <span role="img" aria-label={GERMENES}>🦠</span>{texto ? ` ${texto}` : ""}
  </span>
);

const byOrden = (a, b) => (a.orden ?? 0) - (b.orden ?? 0) || String(a.nombre).localeCompare(String(b.nombre), "es", { numeric: true });
const lista = (obj) => Object.entries(obj || {}).map(([id, v]) => ({ id, ...v }));
const fecha = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : "-");
// Corta para las tarjetas: "14/12 13:44"
const fechaCorta = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "") : "-");
// Habitaciones de piso minimizadas (por navegador)
const MIN_KEY = "habitaciones-minimizadas";
const leerMinimizadas = () => {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(MIN_KEY) || "[]"));
  } catch {
    return new Set();
  }
};
const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Hora actual (fuera del componente: solo se llama desde manejadores de eventos)
const ahora = () => Date.now();
const nuevoId = (path) => push(ref(db, `${ROOT}/${path}`)).key;

// Distribución real de la clínica (datos de Gladis Denis, 2026-12-09; no existe la 13).
// Se carga con un botón cuando el croquis está vacío. [número, camas, oxígeno]
const DISTRIBUCION = [
  {
    nombre: "Planta Baja", tipo: "PISO",
    habs: [[1, 2, false], [2, 2, false], [3, 2, false], [4, 2, false], [5, 2, false], [6, 2, false]],
  },
  {
    nombre: "Planta Alta", tipo: "PISO",
    habs: [
      [7, 1, false], [8, 1, false], [9, 1, false], [10, 1, false],
      [11, 2, false], [12, 2, false], [14, 2, true], [15, 1, true], [16, 1, true],
      [17, 2, true], [18, 2, true], [19, 2, true], [20, 2, true],
    ],
  },
  { nombre: "Terapia intensiva", tipo: "UTI", habs: [["UTI", 5, true]] },
];

/** Cambios (multi-path) para crear la distribución completa. */
function cambiosDistribucion() {
  const cambios = {};
  DISTRIBUCION.forEach((sec, i) => {
    const sid = nuevoId("sectores");
    cambios[`sectores/${sid}`] = { nombre: sec.nombre, tipo: sec.tipo, orden: i };
    sec.habs.forEach(([num, nCamas, oxigeno], j) => {
      const hid = nuevoId("habs");
      cambios[`habs/${hid}`] = { sectorId: sid, nombre: typeof num === "number" ? `Hab. ${num}` : num, orden: j, oxigeno };
      for (let k = 0; k < nCamas; k++) {
        // UTI: Cama 1..5; habitaciones dobles: A y B; individuales: una sola cama
        const nombre = sec.tipo === "UTI" ? `Cama ${k + 1}` : nCamas === 1 ? "Individual" : `Cama ${"AB"[k] || k + 1}`;
        cambios[`camas/${nuevoId("camas")}`] = { habId: hid, nombre, orden: k, estado: "libre" };
      }
    });
  });
  return cambios;
}

/** Copia de un paciente sin datos personales (para roles que no ven su cobertura). */
// Filtro por cobertura del croquis: sigla de la cama (siglaCobertura) -> texto
const COBERTURAS = [
  { id: "PAMI", label: "PAMI", sigla: "PAMI" },
  { id: "OS", label: "Obra social", sigla: "OS" },
  { id: "ART", label: "ART", sigla: "ART" },
  { id: "PRIVADO", label: "Particular", sigla: "P" },
];
const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** ¿El paciente de la cama coincide con la búsqueda (nombre, DNI o HC) y la cobertura elegida? */
function coincideCama(c, texto, cobertura) {
  const p = c.paciente;
  if (!p || p.oculto || !p.nombre) return false;
  if (cobertura && siglaCobertura(p) !== cobertura) return false;
  const q = sinTildes(texto).trim();
  if (!q) return true;
  const digitos = q.replace(/\D/g, "");
  if (digitos && /^[\d.\s-]+$/.test(q)) {
    return [p.dni, p.documento, p.hc].some((v) => String(v || "").replace(/\D/g, "").includes(digitos));
  }
  const nombre = sinTildes(p.nombre);
  return q.split(/\s+/).every((w) => nombre.includes(w));
}

function ocultarPaciente(p) {
  return { oculto: true, nombre: "", desde: p.desde || null, ingresoDesde: p.ingresoDesde || null, tipoIngreso: p.tipoIngreso || null };
}

export default function Habitaciones() {
  const { usuario } = useSession();
  const roles = usuario?.roles || [];
  const puedeEditar = canUse(roles, ["MESA_ENTRADA", "RECEPCION"]); // estructura del croquis
  const puedeOcupar = canUse(roles, ["MESA_ENTRADA", "RECEPCION", "ENFERMERO"]); // pacientes en camas
  // ROOT y SUPERROOT pasan canUse() siempre: editan, ocupan y borran movimientos. ART, OS y UTI solo ven.
  const puedeEstadisticas = canUse(roles, ["MESA_ENTRADA", "RECEPCION"]); // Admisión, ROOT y SUPERROOT
  // Movimientos trae pacientes de todas las coberturas: ART, PAMI y OS no lo ven (ver lib/permissions.js)
  const verMovimientos = canUse(roles, ["MESA_ENTRADA", "RECEPCION", "ENFERMERO", "UTI"]);
  const [nuevoAmbulatorio, setNuevoAmbulatorio] = useState(false);
  const quien = usuario?.nombre || usuario?.email || "sistema";

  const { data, loaded, error } = useLiveNode(ROOT);
  const [filtro, setFiltro] = useState("TODOS");
  const [busca, setBusca] = useState("");
  const [filtroCob, setFiltroCob] = useState(""); // sigla de cobertura o ""
  const [editando, setEditando] = useState(false);
  const [camaAbierta, setCamaAbierta] = useState(null);
  const [nuevoSector, setNuevoSector] = useState({ nombre: "", tipo: "PISO" });
  const [vista, setVista] = useState("croquis"); // croquis | movimientos | estadisticas
  // Hora actual para contar los días de internación (se actualiza cada minuto)
  const [ahoraMs, setAhoraMs] = useState(ahora);
  useEffect(() => {
    const t = setInterval(() => setAhoraMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // ART, PAMI y OS solo ven los pacientes de su cobertura: los demás quedan como "Ocupada"
  // sin datos (lib/coberturaRol.js). Admisión, Enfermería, UTI, ROOT y SUPERROOT ven todo.
  const rolesClave = roles.join(",");
  const { sectores, habsPor, camasPor, camas, historial } = useMemo(() => {
    const rs = rolesClave ? rolesClave.split(",") : [];
    const visible = (p) => (!p || puedeVerPaciente(rs, p) ? p : ocultarPaciente(p));
    const sectores = lista(data?.sectores).sort(byOrden);
    const habs = lista(data?.habs).sort(byOrden);
    const camas = lista(data?.camas).map((c) => (c.paciente ? { ...c, paciente: visible(c.paciente) } : c)).sort(byOrden);
    const historial = {};
    for (const [camaId, regs] of Object.entries(data?.historial || {})) {
      historial[camaId] = Object.fromEntries(Object.entries(regs || {}).map(([k, h]) => [k, { ...h, paciente: visible(h?.paciente) }]));
    }
    const habsPor = {};
    for (const h of habs) (habsPor[h.sectorId] ||= []).push(h);
    const camasPor = {};
    for (const c of camas) (camasPor[c.habId] ||= []).push(c);
    return { sectores, habsPor, camasPor, camas, historial };
  }, [data, rolesClave]);

  // Tipo (PISO/UTI) de cada cama, para el resumen
  const tipoCama = useMemo(() => {
    const sec = Object.fromEntries(sectores.map((x) => [x.id, x.tipo]));
    const hab = Object.fromEntries(lista(data?.habs).map((h) => [h.id, sec[h.sectorId]]));
    return (c) => hab[c.habId] || "PISO";
  }, [sectores, data]);

  // O₂: por habitación (todas sus camas) o por cama
  const habOxigeno = useMemo(() => {
    const ox = Object.fromEntries(lista(data?.habs).map((h) => [h.id, h.oxigeno === true]));
    return (c) => ox[c.habId] === true || c.oxigeno === true;
  }, [data]);

  const resumen = useMemo(() => {
    const r = {};
    for (const tipo of ["PISO", "UTI"]) {
      const cs = camas.filter((c) => tipoCama(c) === tipo);
      r[tipo] = {
        total: cs.length,
        libres: cs.filter((c) => (c.estado || "libre") === "libre").length,
        ocupadas: cs.filter((c) => c.estado === "ocupada").length,
        libresO2: cs.filter((c) => (c.estado || "libre") === "libre" && habOxigeno(c)).length,
        respiradores: cs.filter((c) => c.respirador === true).length,
        germenes: cs.filter(conGermenes).length,
        libresResp: cs.filter((c) => (c.estado || "libre") === "libre" && c.respirador === true).length,
        porEstado: Object.fromEntries(ESTADOS.map((x) => [x.id, cs.filter((c) => (c.estado || "libre") === x.id).length])),
      };
    }
    return r;
  }, [camas, tipoCama, habOxigeno]);

  // cambios: rutas relativas a `habitaciones/`; mov: movimiento a registrar en la misma escritura
  const escribir = async (cambios, ok, mov) => {
    try {
      const todo = Object.fromEntries(Object.entries(cambios).map(([k, v]) => [`${ROOT}/${k}`, v]));
      if (mov) Object.assign(todo, movimientoCambios({ por: quien, ...mov }));
      await update(ref(db), todo);
      if (ok) notify.success(ok);
      return true;
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar: " + (e.message || e));
      return false;
    }
  };

  // Cama recién ocupada: se marca unos segundos en el croquis
  const [resaltada, setResaltada] = useState(null);
  // Se monta solo en el navegador (detrás de RoleGate), así que puede leer localStorage al iniciar
  const [minimizadas, setMinimizadas] = useState(() => (typeof window === "undefined" ? new Set() : leerMinimizadas()));
  const guardarMin = (set) => {
    setMinimizadas(set);
    try { window.localStorage.setItem(MIN_KEY, JSON.stringify([...set])); } catch { /* sin almacenamiento */ }
  };
  const alternarMin = (id) => {
    const n = new Set(minimizadas);
    if (n.has(id)) n.delete(id); else n.add(id);
    guardarMin(n);
  };
  const minimizarSector = (hs, min) => {
    const n = new Set(minimizadas);
    for (const h of hs) { if (min) n.add(h.id); else n.delete(h.id); }
    guardarMin(n);
  };
  const marcarCama = (id) => {
    setResaltada(id);
    requestAnimationFrame(() => document.querySelector(`[data-cama="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    setTimeout(() => setResaltada((r) => (r === id ? null : r)), 4000);
  };

  /* ---------- Edición del croquis ---------- */
  const agregarSector = singleFlight("hab-sector", async () => {
    const nombre = nuevoSector.nombre.trim();
    if (!nombre) return notify.warning("Escribí el nombre del sector (ej. Piso 1, UTI).");
    const id = nuevoId("sectores");
    await escribir({ [`sectores/${id}`]: { nombre, tipo: nuevoSector.tipo, orden: sectores.length } }, "Sector agregado.");
    setNuevoSector({ nombre: "", tipo: nuevoSector.tipo });
  });

  const cargarDistribucion = singleFlight("hab-distribucion", async () => {
    if (sectores.length) return notify.warning("El croquis ya tiene sectores: la distribución solo se carga con el croquis vacío.");
    if (!window.confirm("¿Cargar la distribución de la clínica? Planta Baja (1 a 6), Planta Alta (7 a 20, sin la 13) y Terapia intensiva (5 camas). Todas las camas quedan libres.")) return;
    await escribir(cambiosDistribucion(), "Distribución cargada.");
  });

  const renombrar = (path, actual) => {
    const nombre = window.prompt("Nuevo nombre:", actual || "");
    if (nombre && nombre.trim() && nombre.trim() !== actual) escribir({ [`${path}/nombre`]: nombre.trim() });
  };

  const agregarHab = (sector) => {
    const n = (habsPor[sector.id] || []).length + 1;
    const nombre = window.prompt("Nombre o número de la habitación:", `Hab. ${n}`);
    if (!nombre || !nombre.trim()) return;
    const hid = nuevoId("habs");
    const cid = nuevoId("camas");
    escribir({
      [`habs/${hid}`]: { sectorId: sector.id, nombre: nombre.trim(), orden: n },
      [`camas/${cid}`]: { habId: hid, nombre: "Cama 1", orden: 1, estado: "libre" },
    });
  };

  const agregarCama = (hab) => {
    const n = (camasPor[hab.id] || []).length + 1;
    escribir({ [`camas/${nuevoId("camas")}`]: { habId: hab.id, nombre: `Cama ${n}`, orden: n, estado: "libre" } });
  };

  const ocupadaEn = (camasLista) => camasLista.some((c) => c.estado === "ocupada");

  const borrarCama = (c) => {
    if (c.estado === "ocupada") return notify.warning("La cama está ocupada: primero dá el egreso.");
    if (!window.confirm(`¿Eliminar ${c.nombre}? Se borra también su historial.`)) return;
    escribir({ [`camas/${c.id}`]: null, [`historial/${c.id}`]: null });
  };

  const borrarHab = (h) => {
    const cs = camasPor[h.id] || [];
    if (ocupadaEn(cs)) return notify.warning("La habitación tiene camas ocupadas.");
    if (!window.confirm(`¿Eliminar ${h.nombre} y sus ${cs.length} cama(s)?`)) return;
    const cambios = { [`habs/${h.id}`]: null };
    for (const c of cs) Object.assign(cambios, { [`camas/${c.id}`]: null, [`historial/${c.id}`]: null });
    escribir(cambios);
  };

  const borrarSector = (sec) => {
    const hs = habsPor[sec.id] || [];
    const cs = hs.flatMap((h) => camasPor[h.id] || []);
    if (ocupadaEn(cs)) return notify.warning("El sector tiene camas ocupadas.");
    if (!window.confirm(`¿Eliminar ${sec.nombre} con ${hs.length} habitación(es) y ${cs.length} cama(s)?`)) return;
    const cambios = { [`sectores/${sec.id}`]: null };
    for (const h of hs) cambios[`habs/${h.id}`] = null;
    for (const c of cs) Object.assign(cambios, { [`camas/${c.id}`]: null, [`historial/${c.id}`]: null });
    escribir(cambios);
  };

  if (error) return <div className={s.wrap}><div className={s.card}>No se pudo leer el croquis: {String(error.message || error)}</div></div>;
  if (!loaded) return <div className={s.wrap}><div className={s.empty}>Cargando habitaciones...</div></div>;

  // Buscar paciente o filtrar por cobertura: solo quedan las camas que coinciden
  const filtrando = !editando && (busca.trim() !== "" || filtroCob !== "");
  const camasDe = (habId) => {
    const cs = camasPor[habId] || [];
    return filtrando ? cs.filter((c) => coincideCama(c, busca, filtroCob)) : cs;
  };
  const coincidencias = filtrando ? camas.filter((c) => coincideCama(c, busca, filtroCob) && (filtro === "TODOS" || tipoCama(c) === filtro)).length : 0;
  const coberturasRol = coberturasPermitidas(roles);
  const opcionesCob = COBERTURAS.filter((x) => coberturasRol.includes(x.id));
  const visibles = sectores
    .filter((x) => filtro === "TODOS" || x.tipo === filtro)
    .filter((x) => !filtrando || (habsPor[x.id] || []).some((h) => camasDe(h.id).length > 0));
  const cama = camaAbierta ? camas.find((c) => c.id === camaAbierta) : null;
  const habDe = (c) => lista(data?.habs).find((h) => h.id === c?.habId);
  // Camas a las que se puede trasladar (libres o reservadas)
  const secPorId = Object.fromEntries(sectores.map((x) => [x.id, x]));
  const ubicacion = (c) => {
    const h = habDe(c);
    return [secPorId[h?.sectorId]?.nombre, h?.nombre, c?.nombre].filter(Boolean).join(" · ");
  };
  const destinos = camas
    .filter((c) => ["libre", "reservada", undefined].includes(c.estado))
    .map((c) => {
      const h = habDe(c);
      const sec = secPorId[h?.sectorId];
      return { id: c.id, nombre: c.nombre, habNombre: h?.nombre || "", tipo: tipoCama(c), sector: sec?.nombre || "", sectorOrden: sec?.orden ?? 0,
        corto: `${h?.nombre || ""} · ${c.nombre}${c.estado === "reservada" ? " (reservada)" : ""}`, label: `${secPorId[h?.sectorId]?.nombre || ""} · ${h?.nombre || ""} · ${c.nombre}${c.estado === "reservada" ? " (reservada)" : ""}` };
    });

  return (
    <div className={s.wrap}>
      <div className={s.head}>
        <div>
          <h1 className={s.title}>Habitaciones</h1>
          <p className={s.sub}>
            Croquis y disponibilidad de camas de piso y UTI.{!puedeOcupar && " Solo lectura."}
          </p>
        </div>
      </div>

      <div className={s.toolbar}>
        <div className={s.seg} role="group" aria-label="Vista">
          <button type="button" aria-pressed={vista === "croquis"} onClick={() => setVista("croquis")}><LayoutGrid size={15} aria-hidden /> Croquis</button>
          {verMovimientos && (
            <button type="button" aria-pressed={vista === "movimientos"} onClick={() => { setVista("movimientos"); setEditando(false); }}><ArrowLeftRight size={15} aria-hidden /> Movimientos</button>
          )}
          {puedeEstadisticas && (
            <button type="button" aria-pressed={vista === "estadisticas"} onClick={() => { setVista("estadisticas"); setEditando(false); }}><BarChart3 size={15} aria-hidden /> Estadísticas</button>
          )}
        </div>
        <div className={s.toolbarAcciones}>
          {puedeEditar && vista === "croquis" && (
            <button type="button" className={`${s.btn} ${editando ? s.btnActive : ""}`} aria-pressed={editando} onClick={() => setEditando((v) => !v)}>
              {editando ? <><Check size={15} aria-hidden /> Terminar edición</> : <><Pencil size={15} aria-hidden /> Editar croquis</>}
            </button>
          )}
          {puedeOcupar && (
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={() => setNuevoAmbulatorio(true)}><UserPlus size={15} aria-hidden /> Paciente sin cama</button>
          )}
        </div>
      </div>

      {vista === "movimientos" && verMovimientos && <Movimientos camas={camas} puedeOcupar={puedeOcupar} puedeBorrar={canUse(roles, [])} quien={quien} />}

      {vista === "estadisticas" && puedeEstadisticas && (
        <EstadisticasCamas
          data={data}
          camas={camas}
          tipoCama={tipoCama}
          ahora={ahoraMs}
          ubicacionDe={(id) => { const c = camas.find((x) => x.id === id); return c ? ubicacion(c) : ""; }}
          habNombreDe={(id) => lista(data?.habs).find((h) => h.id === id)?.nombre || ""}
          puedeEditar={puedeEditar}
          puedeBorrar={canUse(roles, [])}
          escribir={escribir}
        />
      )}

      {vista === "croquis" && (<>
      <div className={s.stats}>
        {["PISO", "UTI"].map((t) => (
          <ResumenCamas key={t} titulo={t === "PISO" ? "Camas de piso" : "Camas UTI"} r={resumen[t]} />
        ))}
      </div>

      <div className={s.legend}>
        {ESTADOS.map((e) => (
          <span key={e.id} className={s.legendItem}><span className={s.dot} style={{ background: e.color }} />{e.label}</span>
        ))}
        <span className={s.legendItem}><span className={s.o2}>O₂</span> Oxígeno (habitación o cama)</span>
        <span className={s.legendItem}><span className={s.resp}><Wind size={11} aria-hidden /> Resp.</span> Respirador</span>
        <span className={s.legendItem}><MarcaGermen /> {GERMENES}</span>
      </div>

      <div className={s.filtros} role="search">
        <label className={s.buscaCama}>
          <Search size={15} aria-hidden />
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar paciente por nombre, DNI o HC" aria-label="Buscar paciente en las camas" autoComplete="off" />
        </label>
        <div className={`${s.seg} ${s.segSutil}`} role="group" aria-label="Tipo de cama">
          {["TODOS", "PISO", "UTI"].map((f) => (
            <button key={f} type="button" aria-pressed={filtro === f} onClick={() => setFiltro(f)}>
              {f === "TODOS" ? "Todas" : f === "PISO" ? "Piso" : "UTI"}
            </button>
          ))}
        </div>
        {opcionesCob.length > 1 && (
          <div className={`${s.seg} ${s.segSutil}`} role="group" aria-label="Cobertura">
            <button type="button" aria-pressed={filtroCob === ""} onClick={() => setFiltroCob("")}>Todas las coberturas</button>
            {opcionesCob.map((x) => (
              <button key={x.id} type="button" aria-pressed={filtroCob === x.sigla} onClick={() => setFiltroCob(filtroCob === x.sigla ? "" : x.sigla)}>
                <span className={s.cobTag} data-cob={x.sigla}>{x.sigla}</span> {x.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {filtrando && (
        <p className={s.filtroAviso} aria-live="polite">
          {coincidencias === 0 ? "Ningún paciente internado coincide." : `${coincidencias} ${coincidencias === 1 ? "paciente coincide" : "pacientes coinciden"}. Se muestran solo sus camas.`}{" "}
          <button type="button" className={s.linkBtn} onClick={() => { setBusca(""); setFiltroCob(""); }}>Ver todas las camas</button>
        </p>
      )}

      {editando && (
        <div className={`${s.card} ${s.grid}`}>
          <label className={s.field}>
            Nuevo sector
            <input className={s.input} placeholder="Ej. Piso 1, Piso 2, UTI" value={nuevoSector.nombre}
              onChange={(e) => setNuevoSector((p) => ({ ...p, nombre: e.target.value }))}
              onKeyDown={(e) => e.key === "Enter" && agregarSector(e)} />
          </label>
          <label className={s.field}>
            Tipo de camas
            <select className={s.select} value={nuevoSector.tipo} onChange={(e) => setNuevoSector((p) => ({ ...p, tipo: e.target.value }))}>
              <option value="PISO">Piso</option>
              <option value="UTI">UTI</option>
            </select>
          </label>
          <div className={s.field}>
            &nbsp;
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={agregarSector}>+ Agregar sector</button>
          </div>
        </div>
      )}

      {visibles.length === 0 && !filtrando && (
        <div className={`${s.card} ${s.empty}`}>
          {sectores.length === 0
            ? puedeEditar
              ? (
                <div className={s.section} style={{ alignItems: "center" }}>
                  <span>Todavía no hay habitaciones. Cargá la distribución de la clínica o armala a mano con &quot;Editar croquis&quot;.</span>
                  <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={cargarDistribucion}>Cargar distribución de la clínica</button>
                </div>
              )
              : "Todavía no se cargaron habitaciones."
            : "No hay sectores de este tipo."}
        </div>
      )}

      {visibles.map((sec) => {
        const hs = (habsPor[sec.id] || []).filter((h) => !filtrando || camasDe(h.id).length > 0);
        const cs = hs.flatMap((h) => camasPor[h.id] || []);
        const libres = cs.filter((c) => (c.estado || "libre") === "libre").length;
        return (
          <details key={sec.id} className={s.sector} open>
            <summary>
              <span className={s.sectorName}>{sec.nombre}</span>
              <span className={`${s.badge} ${sec.tipo === "UTI" ? s.badgeUti : s.badgePiso}`}>{sec.tipo === "UTI" ? "UTI" : "Piso"}</span>
              <span className={s.muted}>{libres} libres de {cs.length}</span>
              <ChevronDown size={16} className={s.chev} aria-hidden />
            </summary>
            <div className={s.sectorBody}>
              {editando && (
                <div className={s.row}>
                  <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => agregarHab(sec)}>+ Habitación</button>
                  <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => renombrar(`sectores/${sec.id}`, sec.nombre)}>Renombrar</button>
                  <button type="button" className={`${s.btn} ${s.btnSm}`}
                    onClick={() => escribir({ [`sectores/${sec.id}/tipo`]: sec.tipo === "UTI" ? "PISO" : "UTI" })}>
                    Cambiar a {sec.tipo === "UTI" ? "Piso" : "UTI"}
                  </button>
                  <button type="button" className={`${s.btn} ${s.btnSm} ${s.btnDanger}`} onClick={() => borrarSector(sec)}>Eliminar sector</button>
                </div>
              )}
              {hs.length === 0 && <div className={s.muted}>Sin habitaciones.</div>}
              {sec.tipo !== "UTI" && hs.length > 0 && !editando && !filtrando && (
                <div className={s.row}>
                  {hs.every((h) => minimizadas.has(h.id)) ? (
                    <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => minimizarSector(hs, false)}><Maximize2 size={13} aria-hidden /> Expandir todas</button>
                  ) : (
                    <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => minimizarSector(hs, true)}><Minimize2 size={13} aria-hidden /> Minimizar todas</button>
                  )}
                </div>
              )}
              <div className={sec.tipo === "UTI" ? s.rooms : s.roomsPiso}>
                {hs.map((h) => {
                  const camasH = camasDe(h.id);
                  const germenesH = camasH.filter(conGermenes).length;
                  const min = sec.tipo !== "UTI" && !editando && !filtrando && minimizadas.has(h.id);
                  return (
                  <div key={h.id} className={`${s.room} ${min ? s.roomMin : ""} ${germenesH ? s.roomGermen : ""}`} style={{ "--n": Math.max(1, camasH.length) }}>
                    <div className={s.roomHead}>
                      <span className={s.roomName}>
                        {h.nombre}
                        {h.oxigeno && <span className={s.o2} title="Con oxígeno">O₂</span>}
                        {germenesH > 0 && <> <MarcaGermen texto={GERMENES} /></>}
                        <span className={s.muted}> · {(camasPor[h.id] || []).length === 1 ? "individual" : `${(camasPor[h.id] || []).length} camas`}</span>
                      </span>
                      {sec.tipo !== "UTI" && !editando && (
                        <button type="button" className={s.btnIcon} aria-expanded={!min} aria-label={min ? `Expandir ${h.nombre}` : `Minimizar ${h.nombre}`} onClick={() => alternarMin(h.id)}>
                          {min ? <ChevronDown size={16} aria-hidden /> : <ChevronUp size={16} aria-hidden />}
                        </button>
                      )}
                      {editando && (
                        <span className={s.row}>
                          <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => escribir({ [`habs/${h.id}/oxigeno`]: !h.oxigeno })}>
                            {h.oxigeno ? "Quitar O₂" : "Con O₂"}
                          </button>
                          <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => agregarCama(h)}>+ Cama</button>
                          <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => renombrar(`habs/${h.id}`, h.nombre)}>Renombrar</button>
                          <button type="button" className={`${s.btn} ${s.btnSm} ${s.btnDanger}`} onClick={() => borrarHab(h)} aria-label="Eliminar habitación">✕</button>
                        </span>
                      )}
                    </div>
                    {min && (
                      <div className={s.bedsMin}>
                        {camasH.map((c) => {
                          const e = estadoDe(c.estado);
                          return (
                            <button key={c.id} type="button" data-cama={c.id} className={`${s.bedChip} ${conGermenes(c) ? s.bedChipGermen : ""}`} style={{ "--estado": e.color }} onClick={() => setCamaAbierta(c.id)}
                              title={`${c.nombre}: ${e.label}${c.paciente?.nombre ? ` · ${c.paciente.nombre}` : ""}${conGermenes(c) ? ` · ${GERMENES}` : ""}`}>
                              <span className={s.dot} style={{ background: e.color }} aria-hidden />
                              {conGermenes(c) && <span role="img" aria-label={GERMENES}>🦠</span>}
                              <b>{c.nombre}</b>
                              <span className={s.bedChipPac}>{c.estado === "ocupada" && c.paciente?.nombre ? c.paciente.nombre : e.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {!min && (
                    <div className={s.beds}>
                      {camasH.map((c) => {
                        const e = estadoDe(c.estado);
                        return (
                          <button key={c.id} type="button" data-cama={c.id} className={`${s.bed} ${resaltada === c.id ? s.bedFlash : ""} ${conGermenes(c) ? s.bedGermen : ""}`} style={{ "--estado": e.color }} onClick={() => setCamaAbierta(c.id)}>
                            {conGermenes(c) && <span className={s.muesca} title={GERMENES}><span role="img" aria-label={GERMENES}>🦠</span></span>}
                            <span className={s.bedName}><BedSingle size={18} aria-hidden className={s.bedIcon} /> {c.nombre}</span>
                            <span className={s.bedEstado}>{e.label}</span>
                            {(c.oxigeno || c.respirador) && (
                              <span className={s.equipos}>
                                {c.oxigeno && !h.oxigeno && <span className={s.o2} title="Cama con oxígeno">O₂</span>}
                                {c.respirador && <span className={s.resp} title="Cama con respirador"><Wind size={11} aria-hidden /> Resp.</span>}
                              </span>
                            )}
                            {c.paciente?.nombre && (
                              <span className={s.bedPac}>
                                {siglaCobertura(c.paciente) && <span className={s.cobTag} data-cob={siglaCobertura(c.paciente)}>{siglaCobertura(c.paciente)}</span>} {c.paciente.nombre}
                              </span>
                            )}
                            {c.estado === "ocupada" && c.paciente?.desde && (
                              <span className={s.bedDias} title="Días corridos en esta cama y hora de entrada">
                                {textoDias(diasCorridos(c.paciente.desde, ahoraMs))} · desde {fechaCorta(c.paciente.desde)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {camasH.length === 0 && <span className={s.muted}>Sin camas.</span>}
                    </div>
                    )}
                  </div>
                  );
                })}
              </div>
            </div>
          </details>
        );
      })}
      </>)}

      {cama && (
        <CamaModal
          key={`${cama.id}-${cama.paciente?.ingresoId || ""}-${cama.paciente?.hc || ""}`}
          cama={cama}
          hab={habDe(cama)}
          ubicacion={ubicacion(cama)}
          tipo={tipoCama(cama)}
          tipoCamaDe={tipoCama}
          camas={camas}
          destinos={destinos.filter((d) => d.id !== cama.id)}
          germenEnHab={(camasPor[cama.habId] || []).some((c) => c.id !== cama.id && conGermenes(c))}
          historial={historial[cama.id]}
          historialTodo={historial}
          ahoraMs={ahoraMs}
          puedeOcupar={puedeOcupar}
          editando={editando}
          quien={quien}
          escribir={escribir}
          onRenombrar={() => renombrar(`camas/${cama.id}`, cama.nombre)}
          onBorrar={() => { borrarCama(cama); }}
          onClose={() => setCamaAbierta(null)}
          onOcupada={(id) => { setCamaAbierta(null); marcarCama(id); }}
        />
      )}

      {nuevoAmbulatorio && (
        <div className={s.overlay} role="dialog" aria-modal="true" aria-label="Nuevo paciente">
          <div className={`${s.modal} ${s.modalWide}`}>
            <div className={s.modalHead}>
              <h2 className={s.title}>Nuevo paciente (sin cama)</h2>
              <button type="button" className={s.btn} onClick={() => setNuevoAmbulatorio(false)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <IngresoForm
              camasOcupadas={camas.filter((c) => c.estado === "ocupada")}
              onGuardado={async (pac) => {
                await escribir({}, `${pac.nombre} guardado (${pac.cobertura}).`, { tipo: "ingreso", paciente: pacienteMov(pac), sectorTipo: pac.tipoIngreso, cama: "Sin cama" });
                setNuevoAmbulatorio(false);
              }}
              onCancelar={() => setNuevoAmbulatorio(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Detalle de una cama ---------- */

function CamaModal({ cama, hab, ubicacion, tipo, tipoCamaDe, camas, destinos, germenEnHab, historial, historialTodo, ahoraMs, puedeOcupar, editando, quien, escribir, onRenombrar, onBorrar, onClose, onOcupada }) {
  const e = estadoDe(cama.estado);
  const ocupada = cama.estado === "ocupada";
  const [nota, setNota] = useState(cama.nota || "");
  const [asignando, setAsignando] = useState(false);
  const [editandoDatos, setEditandoDatos] = useState(false);
  const abierto = asignando || editandoDatos; // formulario abierto: el modal se ensancha y no se cierra al tocar afuera
  const hist = lista(historial).sort((a, b) => (b.hasta || 0) - (a.hasta || 0));
  const p = cama.paciente;
  // Internación completa del paciente actual (camas anteriores si vino trasladado): días de piso y UTI
  const internacion = useMemo(() => {
    if (!p?.desde || !p.trasladoDesde) return null;
    const k = clavePaciente(p);
    const tipoDe = (id) => {
      const c = camas.find((x) => x.id === id);
      return c ? tipoCamaDe(c) : "PISO";
    };
    const previas = [];
    for (const [camaId, regs] of Object.entries(historialTodo || {})) {
      for (const h of lista(regs)) {
        if (h.desde && h.hasta && clavePaciente(h.paciente) === k && h.hasta <= p.desde + UNION_MS) previas.push({ tipo: tipoDe(camaId), desde: h.desde, hasta: h.hasta });
      }
    }
    // Se toman hacia atrás solo las estadías seguidas (sin cortes de más de 10 minutos)
    previas.sort((a, b) => b.hasta - a.hasta);
    const cadena = [{ tipo, desde: p.desde, hasta: ahoraMs }];
    for (const e of previas) {
      if (cadena[0].desde - e.hasta > UNION_MS) break;
      cadena.unshift(e);
    }
    return { estadias: cadena, dias: diasPorTipo(cadena) };
  }, [p, historialTodo, camas, tipoCamaDe, tipo, ahoraMs]);
  // Destinos del traslado: todas las camas de UTI juntas y después las de piso por sector
  // (si el paciente está en piso, UTI va primero; si está en UTI, piso primero)
  const gruposDestino = useMemo(() => {
    const grupos = new Map();
    for (const d of destinos) {
      const label = d.tipo === "UTI" ? "UTI (terapia intensiva)" : `Piso · ${d.sector || "Sin sector"}`;
      if (!grupos.has(label)) grupos.set(label, { label, tipo: d.tipo, orden: d.sectorOrden ?? 0, camas: [] });
      grupos.get(label).camas.push(d);
    }
    const primero = tipo === "UTI" ? "PISO" : "UTI";
    return [...grupos.values()].sort((a, b) => (a.tipo === primero ? 0 : 1) - (b.tipo === primero ? 0 : 1) || a.orden - b.orden);
  }, [destinos, tipo]);
  const base = { camaId: cama.id, cama: ubicacion, sectorTipo: tipo };

  const cambiarEstado = (estado) =>
    escribir(
      { [`camas/${cama.id}/estado`]: estado, [`camas/${cama.id}/updatedAt`]: ahora(), [`camas/${cama.id}/updatedBy`]: quien },
      null,
      { ...base, tipo: "estado", estado: estadoDe(estado).label }
    );

  const guardarHC = async ({ hc, anterior, motivo }) => {
    try {
      const n = await asignarHC({ paciente: p, hc, anterior, motivo, usuario: quien, camaId: cama.id, cama: ubicacion, tipoHC: tipo });
      notify.success(anterior ? `HC cambiada a ${n}.` : `HC ${n} asignada.`);
      return true;
    } catch (err) {
      notify.error("No se pudo guardar la HC: " + (err.message || err));
      return false;
    }
  };

  // Marcar o quitar aislamiento (queda en Movimientos). Quitar pide confirmación.
  const cambiarGermenes = singleFlight("hab-germenes", async () => {
    const marcar = !p?.germenes;
    if (!marcar && !window.confirm(`¿Quitar la marca de aislamiento a ${p?.nombre || "el paciente"}?`)) return;
    await escribir(
      { [`camas/${cama.id}/paciente/germenes`]: marcar ? true : null, [`camas/${cama.id}/updatedAt`]: ahora(), [`camas/${cama.id}/updatedBy`]: quien },
      marcar ? "Marcado en aislamiento." : "Marca de aislamiento quitada.",
      { ...base, tipo: "datos", paciente: pacienteMov(p), detalle: marcar ? "marcado en aislamiento" : "se quitó la marca de aislamiento" }
    );
  });

  // Lo llama el formulario único después de guardar paciente e ingreso
  const ocupar = async (pac) => {
    const paciente = Object.fromEntries(
      Object.entries({ ...pac, desde: ahora(), ingresoPor: quien }).filter(([, v]) => v !== undefined && v !== "")
    );
    const ok = await escribir(
      { [`camas/${cama.id}/estado`]: "ocupada", [`camas/${cama.id}/paciente`]: paciente, [`camas/${cama.id}/updatedAt`]: ahora(), [`camas/${cama.id}/updatedBy`]: quien },
      `${pac.nombre} ingresó a ${hab?.nombre || ""} ${cama.nombre}.`,
      { ...base, tipo: "ingreso", paciente: pacienteMov(paciente), detalle: paciente.germenes ? "en aislamiento" : undefined }
    );
    // Se cierra todo y queda a la vista la cama ocupada en el croquis
    if (ok) onOcupada?.(cama.id);
    else setAsignando(false);
  };

  const egreso = singleFlight("hab-egreso", async () => {
    if (!window.confirm(`¿Dar egreso a ${p?.nombre || "el paciente"}? La cama pasa a "En limpieza" y el ingreso queda cerrado.`)) return;
    const hid = push(ref(db, `${ROOT}/historial/${cama.id}`)).key;
    await escribir(
      {
        [`historial/${cama.id}/${hid}`]: { paciente: p || null, desde: p?.desde || null, hasta: ahora(), egresoPor: quien, motivo: "egreso" },
        [`camas/${cama.id}/paciente`]: null,
        [`camas/${cama.id}/estado`]: "limpieza",
        [`camas/${cama.id}/updatedAt`]: ahora(),
        [`camas/${cama.id}/updatedBy`]: quien,
      },
      "Egreso registrado.",
      { ...base, tipo: "egreso", paciente: pacienteMov(p), detalle: p?.desde ? `internado desde ${fecha(p.desde)}` : undefined }
    );
    try {
      await cerrarIngreso(p?.ingresoId, quien);
    } catch (err) {
      notify.warning("La cama quedó libre, pero no se pudo cerrar el ingreso: " + (err.message || err));
    }
    onClose();
  });

  // El paso de confirmación (desde -> hacia) está en TrasladoCama
  const trasladar = singleFlight("hab-traslado", async (d) => {
    if (!d) return notify.warning("Elegí la cama de destino.");
    const hid = push(ref(db, `${ROOT}/historial/${cama.id}`)).key;
    await escribir(
      {
        [`historial/${cama.id}/${hid}`]: { paciente: p, desde: p?.desde || null, hasta: ahora(), egresoPor: quien, motivo: "traslado", destino: d.label },
        [`camas/${d.id}/paciente`]: { ...p, ingresoDesde: p?.ingresoDesde || p?.desde || ahora(), desde: ahora(), ingresoPor: quien, trasladoDesde: `${hab?.nombre || ""} ${cama.nombre}`.trim(), tipoIngreso: d.tipo },
        [`camas/${d.id}/estado`]: "ocupada",
        [`camas/${d.id}/updatedAt`]: ahora(),
        [`camas/${d.id}/updatedBy`]: quien,
        [`camas/${cama.id}/paciente`]: null,
        [`camas/${cama.id}/estado`]: "limpieza",
        [`camas/${cama.id}/updatedAt`]: ahora(),
        [`camas/${cama.id}/updatedBy`]: quien,
      },
      `Traslado a ${d.label} registrado.`,
      { ...base, tipo: "traslado", paciente: pacienteMov(p), hacia: d.label.replace(" (reservada)", ""), haciaTipo: d.tipo, haciaCamaId: d.id }
    );
    try {
      await moverIngreso(p?.ingresoId, { id: d.id, nombre: d.nombre, habNombre: d.habNombre }, d.tipo);
    } catch (err) {
      notify.warning("El traslado se registró, pero no se pudo actualizar el ingreso: " + (err.message || err));
    }
    onClose();
  });

  return (
    <div className={s.overlay} onClick={(ev) => ev.target === ev.currentTarget && !abierto && onClose()} role="dialog" aria-modal="true" aria-label={`Cama ${cama.nombre}`}>
      <div className={`${s.modal} ${abierto ? s.modalWide : ""}`}>
        <div className={s.modalHead}>
          <div>
            <h2 className={s.title}>{hab?.nombre ? `${hab.nombre} · ` : ""}{cama.nombre}</h2>
            <span className={s.bedEstado} style={{ "--estado": e.color }}>{e.label}</span>
            {(hab?.oxigeno || cama.oxigeno) && <span className={s.o2}>O₂</span>}
            {cama.respirador && <span className={s.resp}><Wind size={11} aria-hidden /> Respirador</span>}
            {conGermenes(cama) && <> <MarcaGermen texto={GERMENES} /></>}
            {cama.updatedAt && <div className={s.muted}>Último cambio: {fecha(cama.updatedAt)} ({cama.updatedBy || "-"})</div>}
          </div>
          <button type="button" className={s.btn} onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>

        {germenEnHab && (
          <div className={s.avisoGermen}>🦠 En esta habitación hay otro paciente en aislamiento.</div>
        )}

        {ocupada && p && (
          <div className={`${s.card} ${s.section}`}>
            <h3 className={s.sectionTitle}>Paciente</h3>
            <div className={s.itemName}>{p.oculto ? "Paciente de otra cobertura" : p.nombre}</div>
            {!p.oculto && (
              <div className={s.muted}>
                {p.dni ? `DNI ${p.dni}` : p.documento || "Sin documento"} · {p.cobertura || p.origen}
                {p.hc ? ` · HC ${p.hc}` : ""}
              </div>
            )}
            {(p.medico || p.diagnostico) && (
              <div className={s.muted}>{[p.medico && `Médico: ${p.medico}`, p.diagnostico && `Dx: ${p.diagnostico}`].filter(Boolean).join(" · ")}</div>
            )}
            {p.desde && (
              <div className={s.diasBox}>
                <span className={s.diasNum}>{textoDias(diasCorridos(p.desde, ahoraMs))}</span>
                <span className={s.muted}>
                  en esta cama · Entrada {fecha(p.desde)} ({p.ingresoPor || "-"}) · Salida: sigue internado
                  {p.trasladoDesde ? ` · trasladado desde ${p.trasladoDesde}` : ""}
                </span>
              </div>
            )}
            {internacion && internacion.estadias.length > 1 && (
              <div className={s.muted}>
                Internación desde {fecha(internacion.estadias[0].desde)}: <b>{textoDias(internacion.dias.total)}</b> corridos
                {" "}({textoDias(internacion.dias.piso)} de piso · {textoDias(internacion.dias.uti)} de UTI)
              </div>
            )}
            {puedeOcupar && editandoDatos && (
              <EditarPacienteCama paciente={p} camaId={cama.id} ubicacion={ubicacion} tipo={tipo} quien={quien} escribir={escribir}
                onListo={() => setEditandoDatos(false)} onCancelar={() => setEditandoDatos(false)} />
            )}
            {puedeOcupar && !editandoDatos && (
              <div className={s.accionesPac}>
                <label className={`${s.checkGermen} ${p.germenes ? s.checkGermenOn : ""}`}>
                  <input type="checkbox" checked={p.germenes === true} onChange={cambiarGermenes} />
                  🦠 {GERMENES}
                </label>
                <button type="button" className={`${s.btn} ${s.chipEditar}`} onClick={() => setEditandoDatos(true)}>Editar datos / cobertura</button>
                <HcCama key={p.hc || ""} paciente={p} tipo={tipo} onGuardar={guardarHC} />
              </div>
            )}
          </div>
        )}

        {ocupada && p && !p.oculto && puedeOcupar && !editandoDatos && (
          <TrasladoCama grupos={gruposDestino} origen={`${hab?.nombre ? `${hab.nombre} · ` : ""}${cama.nombre}`} onTrasladar={trasladar} />
        )}

        {puedeOcupar && !ocupada && (
          <div className={s.section}>
            {!asignando && (
              <>
                <h3 className={s.sectionTitle}>Estado</h3>
                <div className={s.row}>
                  {ESTADOS.filter((x) => x.id !== "ocupada").map((x) => (
                    <button key={x.id} type="button" className={`${s.btn} ${cama.estado === x.id || (!cama.estado && x.id === "libre") ? s.btnActive : ""}`}
                      style={{ borderColor: x.color }} onClick={() => cambiarEstado(x.id)}>
                      {x.label}
                    </button>
                  ))}
                  <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={() => setAsignando(true)}>Ingresar paciente</button>
                </div>
              </>
            )}
            {asignando && (
              <IngresoForm
                cama={{ id: cama.id, nombre: cama.nombre, habNombre: hab?.nombre || "", tipo }}
                camasOcupadas={camas.filter((c) => c.estado === "ocupada")}
                onGuardado={ocupar}
                onCancelar={() => setAsignando(false)}
              />
            )}
          </div>
        )}

        {!abierto && (
          <>
            <div className={s.section}>
              <h3 className={s.sectionTitle}>Nota</h3>
              {puedeOcupar ? (
                <div className={s.row}>
                  <input className={s.input} style={{ flex: "1 1 200px" }} value={nota} placeholder="Ej. dieta, cuidados..." onChange={(ev) => setNota(ev.target.value)} />
                  <button type="button" className={s.btn} disabled={nota === (cama.nota || "")}
                    onClick={() => escribir({ [`camas/${cama.id}/nota`]: nota.trim() || null }, "Nota guardada.")}>Guardar</button>
                </div>
              ) : (
                <div className={s.muted}>{cama.nota || "Sin nota."}</div>
              )}
            </div>

            {editando && (
              <div className={s.row}>
                <button type="button" className={`${s.btn} ${cama.oxigeno ? s.btnActive : ""}`} disabled={hab?.oxigeno}
                  title={hab?.oxigeno ? "La habitación entera tiene O₂" : undefined}
                  onClick={() => escribir({ [`camas/${cama.id}/oxigeno`]: cama.oxigeno ? null : true }, cama.oxigeno ? "O₂ quitado." : "Cama con O₂.")}>
                  {cama.oxigeno ? "Quitar O₂" : "Con O₂"}
                </button>
                <button type="button" className={`${s.btn} ${cama.respirador ? s.btnActive : ""}`}
                  onClick={() => escribir({ [`camas/${cama.id}/respirador`]: cama.respirador ? null : true }, cama.respirador ? "Respirador quitado." : "Cama con respirador.")}>
                  {cama.respirador ? "Quitar respirador" : "Con respirador"}
                </button>
              </div>
            )}

            {editando && (
              <div className={s.row}>
                <button type="button" className={s.btn} onClick={onRenombrar}>Renombrar cama</button>
                <button type="button" className={`${s.btn} ${s.btnDanger}`} onClick={() => { onBorrar(); onClose(); }}>Eliminar cama</button>
              </div>
            )}

            <details className={s.plegable}>
              <summary><h3 className={s.sectionTitle}>Historial ({hist.length})</h3><ChevronDown size={16} aria-hidden className={s.plegableIcono} /></summary>
              {hist.length === 0 ? (
                <div className={s.muted}>Sin egresos registrados.</div>
              ) : (
                <ul className={s.hist}>
                  {hist.map((h) => (
                    <li key={h.id}>
                      {h.paciente?.oculto ? <b>Paciente de otra cobertura</b> : (
                        <><b>{h.paciente?.nombre || "-"}</b> · {h.paciente?.dni ? `DNI ${h.paciente.dni}` : h.paciente?.documento || "Sin documento"} · {h.paciente?.cobertura || h.paciente?.origen || ""}</>
                      )}
                      <div className={s.muted}>
                        Entrada {fecha(h.desde)} · Salida {fecha(h.hasta)} ({textoDias(diasCorridos(h.desde, h.hasta))}) · {h.motivo === "traslado" ? `traslado a ${h.destino}` : "egreso"}: {h.egresoPor || "-"}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </details>

            {ocupada && p && !p.oculto && puedeOcupar && <EgresoCama nombre={p.nombre} onEgreso={egreso} />}
          </>
        )}
      </div>
    </div>
  );
}
