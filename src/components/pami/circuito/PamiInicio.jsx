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
import { circuitoCerrado, motivoCierre, MOTIVOS_CIERRE, diasOP, diasParaVencer, diasTexto, esperaActivacion, esperaFoja, esperaMaterial, estadoMaterial, fechaActivacion, fechaOP, fechaPreactivacion, materialesDe, materialesEnEspera, opsActivadas, opsDe, opsPendientes, opsPreactivadas, paraCerrar, reclamosOP, textoOP, textoVencimiento, venceOP } from "@/lib/pami/circuito";
import { descargarPendientes } from "@/lib/pami/excelPendientes";
import EstadisticasPanel from "@/components/pami/presupuesto/EstadisticasPanel";
import ClavesPami from "@/components/pami/claves/ClavesPami";
import { guardarClave, eliminarClave } from "@/lib/pami/claves";
import presup from "@/components/pami/presupuesto/presupuesto.module.css";
import Copiar from "./Copiar";
import { ActivarDialogo, CerrarDialogo, PreactivarDialogo } from "./Dialogos";
import { Ventana } from "./Dialogo";
import { estadoOnco, fechaPedidoOnco } from "@/lib/pami/oncoplan";
import { BotonesMaterial, EtiquetaMaterial, MaterialDialogos, resumenMaterial } from "./Material";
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
  // Circuito de la OP: solicitada -> preactivada ("Adjuntar FOJA", 30 días para operar) -> activada (foja subida) -> cerrar circuito
  ["pendientes", "OP solicitadas", esperaActivacion],
  ["preactivadas", "Preactivadas", esperaFoja],
  ["activadas", "Activadas, sin cerrar", paraCerrar],
  ["material", "Material pendiente", esperaMaterial],
  ["onco", "ONCOPLAN", conOncoplan],
  ["cerrados", "Banco de datos", circuitoCerrado],
];
// Dentro del Banco de datos: por motivo de cierre ("cerrado" = circuitos terminados antes de que existieran los motivos)
const MOTIVOS_BANCO = [["", "Todos"], ...MOTIVOS_CIERRE.map((m) => [m.id, m.label]), ["cerrado", "Sin motivo"]];
// Dentro de ONCOPLAN (solo circuitos activos): por estado del alta
const ESTADOS_ONCO = [["", "Todos"], ["pendiente", "Sin habilitar"], ["habilitado", "Habilitados"]];
// Subfiltros: [opciones, prueba(p, id), texto de ayuda]
const SUBFILTROS = {
  cerrados: [MOTIVOS_BANCO, (p, id) => p.estado === id, "Pacientes con el circuito cerrado. No aparecen en Activos ni en las OP pendientes; se reabren desde su ficha."],
  onco: [ESTADOS_ONCO, (p, id) => estadoOnco(p) === id, "Pacientes activos con ONCOPLAN. Los sin habilitar, primero los pedidos hace más tiempo."],
};

const AYUDA_FILTRO = {
  pendientes: "OP pedidas que PAMI todavía no autorizó. Cuando en el Listado de órdenes figura \"Adjuntar FOJA\", tocá Preactivar.",
  preactivadas: "Autorizadas con \"Adjuntar FOJA\": el médico puede operar dentro de los 30 días. Con la foja subida y la OP \"Generada\", tocá Activar. Las que vencen primero, arriba.",
  activadas: "OP activadas de pacientes con el circuito abierto: falta pasarlas (cerrar el circuito) para facturar.",
};

function Fila({ p, href, onActivar, onVer, onMaterial, onCerrar, verActivadas }) {
  const cerrado = circuitoCerrado(p);
  const pendientes = opsPendientes(p);
  const preactivadas = cerrado ? [] : opsPreactivadas(p);
  const activadas = cerrado || !verActivadas ? [] : opsActivadas(p);
  const ops = opsDe(p).length;
  // El que ya llegó se sigue viendo mientras haya una OP sin activar (material en la clínica, cirugía sin autorizar)
  const materiales = cerrado ? [] : materialesDe(p).filter((m) => estadoMaterial(m) !== "devuelto" && (estadoMaterial(m) !== "llegado" || pendientes.length > 0));
  const programadas = lista(p.cirugias).filter((c) => c.estado === "programada");
  const internado = lista(p.internaciones).find((i) => i.estado === "activa");
  return (
    <li className={s.fila}>
      <div className={s.filaCabeza}>
        <button type="button" className={s.filaNombre} onClick={() => onVer(p.dni)} title="Ver la línea de tiempo">{nombreDe(p)}</button>
        {cerrado && <span className={`${s.etiqueta} ${s.neutro}`}>{motivoCierre(p)}{p.estadoCambiado?.fecha ? ` · ${fechaTexto(p.estadoCambiado.fecha)}` : ""}</span>}
        {p.oncoplan && <span className={`${s.etiqueta} ${s.onco}`}>{estadoOnco(p) === "habilitado" ? "ONCOPLAN" : `ONCOPLAN sin habilitar${fechaPedidoOnco(p) ? ` · pedido el ${fechaTexto(fechaPedidoOnco(p))}` : ""}`}</span>}
        {internado && <span className={`${s.etiqueta} ${s.info}`}>Internado desde {fechaTexto(internado.fechaIngreso)}</span>}
        {programadas.map((c, i) => <span key={i} className={`${s.etiqueta} ${s.info}`}>Cirugía {fechaTexto(c.fechaCirugia)}</span>)}
      </div>
      <div className={s.datos}>
        <Copiar etiqueta="Afiliado" valor={p.afiliado} copia={String(p.afiliado || "").split("/")[0]} />
        <Copiar etiqueta="DNI" valor={p.dni} />
      </div>
      {!cerrado && pendientes.map((op) => (
        <div key={op.id} className={s.filaOp}>
          <Copiar etiqueta="OP" valor={op.nroOP} vacio="sin número" />
          <span className={s.filaTexto}>{textoOP(op)}</span>
          <span className={`${s.etiqueta} ${s.espera}`}>Pedida el {fechaTexto(fechaOP(op))} · {diasTexto(diasOP(op))}</span>
          {reclamosOP(op).length > 0 && <span className={`${s.etiqueta} ${s.info}`}>Reclamada el {fechaTexto(reclamosOP(op).at(-1).at)}</span>}
          <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => onActivar({ tipo: "preactivar", dni: p.dni, op })} title='En PAMI figura "Adjuntar FOJA"'>Preactivar</button>
          <button type="button" className={s.btn} onClick={() => onActivar({ tipo: "activar", dni: p.dni, op })}>Marcar activada</button>
        </div>
      ))}
      {preactivadas.map((op) => (
        <div key={op.id} className={s.filaOp}>
          <Copiar etiqueta="OP" valor={op.nroOP} vacio="sin número" />
          <span className={s.filaTexto}>{textoOP(op)}<small>Preactivada el {fechaTexto(fechaPreactivacion(op))}: operar y subir la foja</small></span>
          <span className={`${s.etiqueta} ${diasParaVencer(op) < 0 ? s.mal : diasParaVencer(op) <= 7 ? s.espera : s.info}`}>{textoVencimiento(op)}</span>
          <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => onActivar({ tipo: "activar", dni: p.dni, op })}>Activar (foja subida)</button>
        </div>
      ))}
      {activadas.map((op) => (
        <div key={op.id} className={s.filaOp}>
          <Copiar etiqueta="OP" valor={op.nroOP} vacio="sin número" />
          <span className={s.filaTexto}>{textoOP(op)}</span>
          <span className={`${s.etiqueta} ${s.ok}`}>Activada el {fechaTexto(fechaActivacion(op))}</span>
        </div>
      ))}
      {activadas.length > 0 && <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => onCerrar(p)}>Cerrar circuito (pasar)</button>}
      {materiales.map((m) => (
        <div key={m.id} className={`${s.filaOp} ${s.filaMat}`}>
          <Copiar etiqueta="Material QX" valor={m.nroSolicitud} vacio="sin número" />
          <span className={s.filaTexto}>{m.descripcion}<small>{resumenMaterial(m)}</small></span>
          <EtiquetaMaterial m={m} />
          <BotonesMaterial m={m} abrir={(d) => onMaterial({ ...d, dni: p.dni })} />
        </div>
      ))}
      {!cerrado && !pendientes.length && !preactivadas.length && !activadas.length && <p className={s.tenue}>{ops ? `${ops === 1 ? "Su OP está" : `Sus ${ops} OP están`} sin pendientes` : "Todavía no tiene OP"}</p>}
      <div className={s.filaAcciones}>
        <Link href={href} className={`${s.btn} ${s.btnPrimario}`}>Abrir ficha</Link>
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
  // Texto de búsqueda de cada paciente, armado una sola vez por cambio de datos
  const buscable = useMemo(() => new Map(pacientes.map((p) => [p.dni, `${p.dni} ${p.afiliado || ""} ${p.apellido || ""} ${p.nombre || ""} ${opsDe(p).map((o) => `${o.nroOP} ${textoOP(o)}`).join(" ")} ${materialesDe(p).map((m) => `${m.nroSolicitud} ${m.descripcion}`).join(" ")}`])), [pacientes]);
  const cuenta = useMemo(() => Object.fromEntries(FILTROS.map(([id, , fn]) => [id, pacientes.filter(fn).length])), [pacientes]);
  const buscando = qDiferida.trim().length > 0;
  // Al buscar se mira en todos: si no, un paciente cerrado parecería no estar cargado
  const visibles = useMemo(() => {
    const t = qDiferida.trim();
    if (t) {
      const sinPuntos = /^[\d.\s/-]+$/.test(t) ? t.replace(/\./g, "") : t;
      return pacientes.filter((p) => matchesAllTerms(buscable.get(p.dni), sinPuntos));
    }
    const prueba = SUBFILTROS[filtro]?.[1];
    const r = pacientes.filter(FILTROS.find(([id]) => id === filtro)[2]).filter((p) => !prueba || !sub || prueba(p, sub));
    if (filtro === "onco") return r.sort((a, b) => (estadoOnco(a) === "pendiente" ? 0 : 1) - (estadoOnco(b) === "pendiente" ? 0 : 1) || (fechaPedidoOnco(a) || "9999").localeCompare(fechaPedidoOnco(b) || "9999"));
    if (filtro === "pendientes") return r.sort((a, b) => esperaMax(b) - esperaMax(a));
    if (filtro === "preactivadas") return r.sort((a, b) => primeroQueVence(a).localeCompare(primeroQueVence(b)));
    if (filtro === "activadas") return r.sort((a, b) => activadaHace(a).localeCompare(activadaHace(b)));
    return r.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [pacientes, buscable, qDiferida, filtro, sub]);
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

      <input type="search" className={`${s.input} ${s.buscador}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por apellido, DNI, afiliado, N° de OP o de material" aria-label="Buscar paciente" />
      <div className={s.filtros} role="group" aria-label="Filtrar pacientes">
        {FILTROS.filter(([id]) => id !== "material" || cuenta[id] > 0).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={!buscando && filtro === id} onClick={() => { setQ(""); setFiltro(id); setSub(""); }}>{label} <b>{cuenta[id]}</b></button>
        ))}
      </div>
      {!buscando && AYUDA_FILTRO[filtro] && <p className={s.tenue}>{AYUDA_FILTRO[filtro]}</p>}
      {!buscando && subfiltro && (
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
      {loaded && buscando && <p className={s.tenue} role="status">{visibles.length} {visibles.length === 1 ? "resultado" : "resultados"} entre todos los pacientes</p>}
      {loaded && !visibles.length && <p className={s.vacio}>{buscando ? "No hay pacientes PAMI con esos datos." : filtro === "pendientes" ? "No hay OP solicitadas sin autorizar." : filtro === "preactivadas" ? "No hay OP preactivadas." : filtro === "activadas" ? "No hay OP activadas con el circuito abierto." : filtro === "material" ? "No hay material pendiente de llegar." : filtro === "cerrados" ? "Todavía no hay pacientes en el Banco de datos." : "No hay pacientes en esta lista."}</p>}
      <ul className={s.filas}>{visibles.map((p) => <Fila key={p.dni} p={p} href={ir(`pacientes/${p.dni}`)} onActivar={setActivar} onVer={setVerDni} onMaterial={setMaterial} onCerrar={setCerrar} verActivadas={!buscando && filtro === "activadas"} />)}</ul>

      {material && <MaterialDialogos dialogo={material} dni={material.dni} p={data?.[material.dni]} usuario={nombreUsuario} onCerrar={() => setMaterial(null)} />}
      {activar?.tipo === "activar" && <ActivarDialogo dni={activar.dni} op={activar.op} usuario={nombreUsuario} onCerrar={() => setActivar(null)} />}
      {activar?.tipo === "preactivar" && <PreactivarDialogo dni={activar.dni} op={activar.op} usuario={nombreUsuario} onCerrar={() => setActivar(null)} />}
      {cerrar && <CerrarDialogo dni={cerrar.dni} pendientes={opsPendientes(cerrar).length + opsPreactivadas(cerrar).length} materiales={materialesEnEspera(cerrar).length} internado={lista(cerrar.internaciones).some((i) => i.estado === "activa")} usuario={nombreUsuario} onCerrar={() => setCerrar(null)} />}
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
