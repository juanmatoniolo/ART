"use client";
// Inicio de PAMI (admin/pami y administrador/pami): una sola lista de pacientes con su situación.
// Lo que se usa poco (Excel de OP pendientes, claves, estadísticas, ONCOPLAN) está en el menú "Más".
// 2026-12-18: el nombre abre la línea de tiempo en un modal (la ficha sigue igual), alta de paciente en
// modal y reclamo de OP pendientes por mail. Los modales se cargan recién al abrirlos (next/dynamic) y
// la búsqueda usa un texto por paciente calculado una vez y useDeferredValue para no trabar el tipeo.
import { useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { matchesAllTerms } from "@/app/farmacia/utils/farmacia";
import { fechaTexto } from "@/lib/fechas";
import { circuitoCerrado, codigosOP, motivoCierre, MOTIVOS_CIERRE, diasOP, esperaActivacion, esperaFoja, fechaActivacion, materialesDe, materialesEnEspera, opsActivadas, opsDe, opsPendientes, opsPreactivadas, paraCerrar, textoOP, venceOP } from "@/lib/pami/circuito";
import { descargarPendientes } from "@/lib/pami/excelPendientes";
import EstadisticasPanel from "@/components/pami/presupuesto/EstadisticasPanel";
import ClavesPami from "@/components/pami/claves/ClavesPami";
import { guardarClave, eliminarClave } from "@/lib/pami/claves";
import presup from "@/components/pami/presupuesto/presupuesto.module.css";
import Copiar from "./Copiar";
import { ActivarDialogo, CerrarDialogo, PreactivarDialogo } from "./Dialogos";
import { Ventana } from "./Dialogo";
import { estadoOnco, fechaPedidoOnco } from "@/lib/pami/oncoplan";
import { MaterialDialogos } from "./Material";
import { MaterialTarjeta, materialAbierto, OpTarjeta } from "./Seguimiento";
import WhatsApp from "./WhatsApp";
import s from "./circuito.module.css";

const PacienteLinea = dynamic(() => import("./PacienteLinea"), { ssr: false });
const Anotaciones = dynamic(() => import("@/components/pami/anotaciones/Anotaciones"), { ssr: false, loading: () => <p className={s.tenue}>Cargando…</p> });
const ReclamoOp = dynamic(() => import("./ReclamoOp"), { ssr: false });
const NuevoPacienteForm = dynamic(() => import("./PamiNuevoPaciente").then((m) => m.NuevoPacienteForm), { ssr: false, loading: () => <p className={s.tenue}>Cargando…</p> });

const nombreDe = (p) => [p.apellido, p.nombre].filter(Boolean).join(" ") || `DNI ${p.dni}`;
const lista = (o) => Object.values(o || {});
const esperaMax = (p) => Math.max(...opsPendientes(p).map((o) => diasOP(o) ?? 0));
const conOncoplan = (p) => !circuitoCerrado(p) && !!p.oncoplan;
const primeroQueVence = (p) => opsPreactivadas(p)[0] ? venceOP(opsPreactivadas(p)[0]) : "9999";
const activadaHace = (p) => opsActivadas(p)[0] ? fechaActivacion(opsActivadas(p)[0]) : "9999";

const FILTROS = [
  ["activos", "Activos", (p) => !circuitoCerrado(p)],
  ["cerrados", "Cerrados", circuitoCerrado],
  ["total", "Total", () => true],
  // Circuito de la OP: solicitada -> preactivada ("Adjuntar FOJA", 30 días para operar) -> activada (foja subida) -> cerrar circuito
  ["pendientes", "OP solicitadas", esperaActivacion],
  ["preactivadas", "Preactivadas", esperaFoja],
  ["activadas", "Activadas, sin cerrar", paraCerrar],
  ["material", "Material QX", (p) => !circuitoCerrado(p) && materialesDe(p).some(materialAbierto)],
  ["onco", "ONCOPLAN", conOncoplan],
];
// Dentro del Banco de datos: por motivo de cierre ("cerrado" = circuitos terminados antes de que existieran los motivos)
const MOTIVOS_BANCO = [["", "Todos"], ...MOTIVOS_CIERRE.map((m) => [m.id, m.label]), ["cerrado", "Sin motivo"]];
// Dentro de ONCOPLAN (solo circuitos activos): por estado del alta
const ESTADOS_ONCO = [["", "Todos"], ["pendiente", "Sin habilitar"], ["habilitado", "Habilitados"]];
// Subfiltros: [opciones, prueba(p, id), texto de ayuda]
const SUBFILTROS = {
  cerrados: [MOTIVOS_BANCO, (p, id) => p.estado === id, "Pacientes con el circuito cerrado (Banco de datos). No aparecen en Activos ni en las OP pendientes; se reabren desde su ficha."],
  onco: [ESTADOS_ONCO, (p, id) => estadoOnco(p) === id, "Pacientes activos con ONCOPLAN. Los sin habilitar, primero los pedidos hace más tiempo."],
};

const AYUDA_FILTRO = {
  pendientes: "OP pedidas que PAMI todavía no autorizó. Cuando en el Listado de órdenes figura \"Adjuntar FOJA\", tocá Preactivar.",
  preactivadas: "Autorizadas con \"Adjuntar FOJA\": el médico puede operar dentro de los 30 días. Con la foja subida y la OP \"Generada\", tocá Activar. Las que vencen primero, arriba.",
  activadas: "OP activadas de pacientes con el circuito abierto: cuando el paciente se fue, cerrá el circuito (egreso) para facturar.",
  material: "Pedidos de material quirúrgico en curso: solicitado, llegó y mail de cierre. Desaparecen de acá cuando llegó todo y se mandó el mail.",
};

// Qué OP y qué pedidos de material se ven en cada solapa: solo lo de esa solapa (y la búsqueda mira solo eso)
function itemsDe(p, modo) {
  const cerrado = circuitoCerrado(p);
  if (modo === "todos" || modo === "total" || modo === "cerrados") return { ops: cerrado ? [] : enCurso(p), mats: cerrado ? [] : materialesDe(p).filter(materialAbierto), buscar: [opsDe(p), materialesDe(p)] };
  if (cerrado) return { ops: [], mats: [], buscar: [[], []] };
  const ops = { pendientes: opsPendientes(p), preactivadas: opsPreactivadas(p), activadas: opsActivadas(p), material: [] }[modo] ?? enCurso(p);
  const mats = ["pendientes", "preactivadas", "activadas"].includes(modo) ? [] : materialesDe(p).filter(materialAbierto);
  return { ops, mats, buscar: [ops, mats] };
}
const enCurso = (p) => [...opsActivadas(p), ...opsPreactivadas(p), ...opsPendientes(p)];
const textoBase = (p) => `${p.dni} ${p.afiliado || ""} ${p.apellido || ""} ${p.nombre || ""}`;
const textoItems = ([ops, mats]) => `${ops.map((o) => `${o.nroOP || ""} ${textoOP(o)} ${codigosOP(o).map((c) => `${c.codigo} ${c.descripcion}`).join(" ")} ${o.medicoSolicitante || ""}`).join(" ")} ${mats.map((m) => `${m.nroSolicitud || ""} ${m.descripcion || ""} ${m.medicoSolicitante || ""}`).join(" ")}`;

function Fila({ p, href, modo, onActivar, onVer, onMaterial, onCerrar }) {
  const cerrado = circuitoCerrado(p);
  const { ops, mats } = itemsDe(p, modo);
  const total = opsDe(p).length;
  const programadas = lista(p.cirugias).filter((c) => c.estado === "programada");
  const internado = lista(p.internaciones).find((i) => i.estado === "activa");
  return (
    <li className={`${s.fila} ${cerrado ? s.filaCerrada : s.filaActiva}`}>
      <div className={s.filaCabeza}>
        <button type="button" className={s.filaNombre} onClick={() => onVer(p.dni)} title="Ver la línea de tiempo">{nombreDe(p)}</button>
        {!cerrado && modo === "total" && <span className={`${s.etiqueta} ${s.ok}`}>Activo</span>}
        {cerrado && <span className={`${s.etiqueta} ${s.mal}`}>Cerrado · {motivoCierre(p)}{p.estadoCambiado?.fecha ? ` · ${fechaTexto(p.estadoCambiado.fecha)}` : ""}</span>}
        {p.oncoplan && <span className={`${s.etiqueta} ${s.onco}`}>{estadoOnco(p) === "habilitado" ? "ONCOPLAN" : `ONCOPLAN sin habilitar${fechaPedidoOnco(p) ? ` · pedido el ${fechaTexto(fechaPedidoOnco(p))}` : ""}`}</span>}
        {internado && <span className={`${s.etiqueta} ${s.info}`}>Internado desde {fechaTexto(internado.fechaIngreso)}</span>}
        {programadas.map((c, i) => <span key={i} className={`${s.etiqueta} ${s.info}`}>Cirugía {fechaTexto(c.fechaCirugia)}</span>)}
      </div>
      <div className={s.datos}>
        <Copiar etiqueta="Afiliado" valor={p.afiliado} copia={String(p.afiliado || "").split("/")[0]} />
        <Copiar etiqueta="DNI" valor={p.dni} />
      </div>
      {(ops.length > 0 || mats.length > 0) && (
        <div className={s.seguiLista}>
          {ops.map((op) => <OpTarjeta key={op.id} op={op} dni={p.dni} cerrado={cerrado} onActivar={onActivar} onCerrar={() => onCerrar(p)} />)}
          {mats.map((m) => <MaterialTarjeta key={m.id} m={m} abrir={(d) => onMaterial({ ...d, dni: p.dni })} />)}
        </div>
      )}
      {!cerrado && !ops.length && !mats.length && modo !== "onco" && (
        <p className={s.tenue}>{total ? `${total === 1 ? "Su OP no está" : `Sus ${total} OP no están`} en curso (rechazadas o del circuito anterior)` : "Todavía no tiene OP"}</p>
      )}
      <div className={s.filaAcciones}>
        <Link href={href} className={s.btn}>Abrir ficha</Link>
        <button type="button" className={s.btn} onClick={() => onVer(p.dni)}>Línea de tiempo</button>
        {p.estado !== "fallecido" && <Link href={`${href}?accion=op`} className={s.btn}>+ OP</Link>}
        <WhatsApp p={p} familiar={false} />
      </div>
    </li>
  );
}

export default function PamiInicio({ basePath }) {
  const { usuario } = useSession();
  const { data, loaded, error } = useLiveNode("PAMI/pacientes");
  const { data: clavesData } = useLiveNode("PAMI/claves");
  const [vista, setVista] = useState("pacientes");
  const [filtro, setFiltro] = useState("activos");
  const [sub, setSub] = useState(""); // subfiltro de Banco de datos u ONCOPLAN
  const [q, setQ] = useState("");
  const [enTodos, setEnTodos] = useState(false); // buscar en todos los pacientes, fuera de la solapa
  const [activar, setActivar] = useState(null); // { tipo: "activar" | "preactivar", dni, op }
  const [cerrar, setCerrar] = useState(null); // paciente a cerrar el circuito
  const [material, setMaterial] = useState(null); // { tipo, material, dni }
  const [descargando, setDescargando] = useState(false);
  const [verDni, setVerDni] = useState(null); // modal con la línea de tiempo
  const [alta, setAlta] = useState(false); // modal de nuevo paciente
  const [reclamo, setReclamo] = useState(false); // modal de reclamo por mail
  const qDiferida = useDeferredValue(q);
  const nombreUsuario = usuario?.nombre || "sistema";
  const ir = (ruta) => `${basePath}/pami/${ruta}`;

  const pacientes = useMemo(() => Object.entries(data || {}).map(([dni, p]) => ({ ...p, dni })), [data]);
  const cuenta = useMemo(() => Object.fromEntries(FILTROS.map(([id, , fn]) => [id, pacientes.filter(fn).length])), [pacientes]);
  const buscando = qDiferida.trim().length > 0;
  const modo = enTodos ? "todos" : filtro;
  // La búsqueda mira solo lo de la solapa elegida (nombre, DNI, afiliado y las OP o el material que se ven en ella).
  // "Buscar en todos" mira todos los pacientes, también los del Banco de datos.
  const coincide = useMemo(() => {
    const t = qDiferida.trim();
    if (!t) return null;
    const termino = /^[\d.\s/-]+$/.test(t) ? t.replace(/\./g, "") : t;
    return (p, m) => matchesAllTerms(`${textoBase(p)} ${textoItems(itemsDe(p, m).buscar)}`, termino);
  }, [qDiferida]);
  const visibles = useMemo(() => {
    const prueba = SUBFILTROS[filtro]?.[1];
    let r = enTodos ? pacientes : pacientes.filter(FILTROS.find(([id]) => id === filtro)[2]).filter((p) => !prueba || !sub || prueba(p, sub));
    if (coincide) r = r.filter((p) => coincide(p, modo));
    if (filtro === "onco" && !enTodos) return r.sort((a, b) => (estadoOnco(a) === "pendiente" ? 0 : 1) - (estadoOnco(b) === "pendiente" ? 0 : 1) || (fechaPedidoOnco(a) || "9999").localeCompare(fechaPedidoOnco(b) || "9999"));
    if (modo === "pendientes") return r.sort((a, b) => esperaMax(b) - esperaMax(a));
    if (modo === "preactivadas") return r.sort((a, b) => primeroQueVence(a).localeCompare(primeroQueVence(b)));
    if (modo === "activadas") return r.sort((a, b) => activadaHace(a).localeCompare(activadaHace(b)));
    if (modo === "total") return r.sort((a, b) => (circuitoCerrado(a) ? 1 : 0) - (circuitoCerrado(b) ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
    return r.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [pacientes, coincide, filtro, sub, enTodos, modo]);
  // Si en la solapa no hay nada, cuántos hay en todos los pacientes
  const enOtras = useMemo(() => (coincide && !enTodos && !visibles.length ? pacientes.filter((p) => coincide(p, "todos")).length : 0), [coincide, enTodos, visibles, pacientes]);
  const subfiltro = SUBFILTROS[filtro];
  const cuentaSub = useMemo(() => {
    if (!subfiltro) return {};
    const base = pacientes.filter(FILTROS.find(([id]) => id === filtro)[2]);
    return Object.fromEntries(subfiltro[0].map(([id]) => [id, base.filter((p) => !id || subfiltro[1](p, id)).length]));
  }, [pacientes, filtro, subfiltro]);

  const excel = singleFlight("pami-excel", async () => {
    setDescargando(true);
    try {
      const n = await descargarPendientes(pacientes);
      if (n) notify.success(`Excel descargado con ${n} OP pendientes.`);
      else notify.info("No hay OP pendientes de activación.");
    } catch (e) {
      console.error(e);
      notify.error("No se pudo generar el Excel: " + e.message);
    } finally {
      setDescargando(false);
    }
  });

  if (vista !== "pacientes") {
    const claves = Object.entries(clavesData || {}).map(([id, c]) => ({ id, ...c }));
    const titulo = { claves: "Mis claves", estadisticas: "Estadísticas", anotaciones: "Mis anotaciones" }[vista];
    return (
      <div className={s.pantalla}>
        <header className={s.cabecera}>
          <button type="button" className={s.btn} onClick={() => setVista("pacientes")}>← Volver a pacientes</button>
          <h1 className={s.titulo}>{titulo}</h1>
        </header>
        {vista === "anotaciones" && <Anotaciones />}
        {vista === "claves" && <div className={`${presup.wrapper} ${presup.dark} ${presup.incrustado}`}><ClavesPami claves={claves} onSave={guardarClave} onDelete={eliminarClave} /></div>}
        {vista === "estadisticas" && <div className={`${presup.wrapper} ${presup.dark} ${presup.incrustado}`}><EstadisticasPanel pacientesDb={pacientes} /></div>}
      </div>
    );
  }

  const etiquetaFiltro = FILTROS.find(([id]) => id === filtro)[1];
  const elegirVista = (v) => (e) => { e.currentTarget.closest("details").open = false; setVista(v); };
  return (
    <div className={s.pantalla}>
      <header className={s.cabecera}>
        <h1 className={s.titulo}>PAMI</h1>
        <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => setAlta(true)}>+ Paciente</button>
        <Link href={ir("cirugia")} className={s.btn}>🔪 Cargar CX</Link>
        <Link href={ir("presupuestos")} className={s.btn}>🛒 Presupuestos</Link>
        <button type="button" className={`${s.btn} ${s.btnAviso}`} onClick={() => setReclamo(true)} disabled={!loaded || !cuenta.pendientes}>Reclamar OP pendientes</button>
        <button type="button" className={s.btn} onClick={() => setVista("anotaciones")}>📝 Anotaciones</button>
        <details className={s.menu}>
          <summary className={s.btn}>Más ▾</summary>
          <div className={s.menuLista}>
            <button type="button" onClick={(e) => { e.currentTarget.closest("details").open = false; excel(); }} disabled={descargando || !loaded}>{descargando ? "Generando…" : `Descargar OP pendientes (${cuenta.pendientes})`}</button>
            <Link href={ir("oncoplan")}>Solicitar ONCOPLAN</Link>
            <button type="button" onClick={elegirVista("claves")}>Mis claves</button>
            <button type="button" onClick={elegirVista("estadisticas")}>Estadísticas</button>
          </div>
        </details>
      </header>

      <input type="search" className={`${s.input} ${s.buscador}`} value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setEnTodos(false); }} placeholder={enTodos ? "Buscar en todos los pacientes" : `Buscar en ${etiquetaFiltro}: apellido, DNI, afiliado, N° de OP o de material, qué se pidió`} aria-label={`Buscar en ${enTodos ? "todos los pacientes" : etiquetaFiltro}`} />
      <div className={s.filtros} role="group" aria-label="Filtrar pacientes">
        {FILTROS.map(([id, label]) => (
          <button className={id === "total" ? s.filtroFin : undefined} key={id} type="button" aria-pressed={!enTodos && filtro === id} onClick={() => { setEnTodos(false); setFiltro(id); setSub(""); }}>{label} <b>{cuenta[id]}</b></button>
        ))}
      </div>
      {!enTodos && AYUDA_FILTRO[filtro] && <p className={s.tenue}>{AYUDA_FILTRO[filtro]}</p>}
      {!enTodos && subfiltro && (
        <>
          <p className={s.tenue}>{subfiltro[2]}</p>
          <div className={`${s.filtros} ${s.filtrosChicos}`} role="group" aria-label={filtro === "onco" ? "Estado del ONCOPLAN" : "Motivo de cierre"}>
            {subfiltro[0].filter(([id]) => id !== "cerrado" || cuentaSub.cerrado > 0).map(([id, label]) => (
              <button key={id || "todos"} type="button" aria-pressed={sub === id} onClick={() => setSub(id)}>{label} <b>{cuentaSub[id]}</b></button>
            ))}
          </div>
        </>
      )}

      {error && <p className={`${s.cartel} ${s.mal}`}>No se pudieron leer los pacientes PAMI.</p>}
      {!loaded && !error && <p className={s.tenue}>Cargando pacientes…</p>}
      {loaded && buscando && (
        <p className={s.tenue} role="status">
          {visibles.length} {visibles.length === 1 ? "resultado" : "resultados"} en {enTodos ? "todos los pacientes" : etiquetaFiltro}
          {enTodos
            ? <> · <button type="button" className={s.linkBtn} onClick={() => setEnTodos(false)}>Volver a {FILTROS.find(([id]) => id === filtro)[1]}</button></>
            : <> · <button type="button" className={s.linkBtn} onClick={() => setEnTodos(true)}>Buscar en todos los pacientes{enOtras ? ` (${enOtras})` : ""}</button></>}
        </p>
      )}
      {loaded && !visibles.length && <p className={s.vacio}>{buscando ? (enTodos ? "No hay pacientes PAMI con esos datos." : `No hay nada con esos datos en ${etiquetaFiltro}.`) : filtro === "pendientes" ? "No hay OP solicitadas sin autorizar." : filtro === "preactivadas" ? "No hay OP preactivadas." : filtro === "activadas" ? "No hay OP activadas con el circuito abierto." : filtro === "material" ? "No hay pedidos de material en curso." : filtro === "cerrados" ? "Todavía no hay pacientes en el Banco de datos." : "No hay pacientes en esta lista."}</p>}
      <ul className={s.filas}>{visibles.map((p) => <Fila key={p.dni} p={p} href={ir(`pacientes/${p.dni}`)} modo={modo} onActivar={setActivar} onVer={setVerDni} onMaterial={setMaterial} onCerrar={setCerrar} />)}</ul>

      {material && <MaterialDialogos dialogo={material} dni={material.dni} p={data?.[material.dni]} usuario={nombreUsuario} onCerrar={() => setMaterial(null)} />}
      {activar?.tipo === "activar" && <ActivarDialogo dni={activar.dni} op={activar.op} usuario={nombreUsuario} onCerrar={() => setActivar(null)} />}
      {activar?.tipo === "preactivar" && <PreactivarDialogo dni={activar.dni} op={activar.op} usuario={nombreUsuario} onCerrar={() => setActivar(null)} />}
      {cerrar && <CerrarDialogo dni={cerrar.dni} pendientes={opsPendientes(cerrar).length + opsPreactivadas(cerrar).length} materiales={materialesEnEspera(cerrar).length} internado={lista(cerrar.internaciones).some((i) => i.estado === "activa")} usuario={nombreUsuario} motivoInicial="alta" onCerrar={() => setCerrar(null)} />}
      {verDni && <PacienteLinea dni={verDni} href={ir(`pacientes/${verDni}`)} usuario={nombreUsuario} onCerrar={() => setVerDni(null)} />}
      {reclamo && <ReclamoOp pacientes={pacientes} usuario={nombreUsuario} onCerrar={() => setReclamo(false)} />}
      {alta && (
        <Ventana titulo="Nuevo paciente PAMI" ancho onCerrar={() => setAlta(false)}>
          <NuevoPacienteForm textoGuardar="Guardar paciente" onGuardado={(dni) => { setAlta(false); setVerDni(dni); }} onExistente={(dni) => { setAlta(false); setVerDni(dni); }} />
        </Ventana>
      )}
    </div>
  );
}
