"use client";
// Ficha de un paciente PAMI: datos para copiar, acciones y línea de tiempo (en vivo).
// La cirugía y la internación se cargan con o sin OP; la OP se puede pedir después y vincular.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { edadTexto, fechaTexto } from "@/lib/fechas";
import { asegurarPacientePami, dniKey, eliminarPacientePami } from "@/lib/pami";
import { estadoDef, puedeGenerarEventos } from "@/lib/pami/pacientes";
import { reabrirCircuito } from "@/lib/pami/ficha";
import { circuitoCerrado, diasOP, diasTexto, lineaDeTiempo, materialesEnEspera, opsPendientes } from "@/lib/pami/circuito";
import { useHcPorDni } from "@/components/HcBuscador/useHcPorDni";
import Copiar from "./Copiar";
import Dialogo from "./Dialogo";
import Evento from "./Evento";
import OpDialogo from "./OpDialogo";
import CamposPaciente, { aFormulario, aRegistro } from "./CamposPaciente";
import { ActivarDialogo, CerrarDialogo, InternacionDialogo, NotaDialogo } from "./Dialogos";
import { OncoplanCaja, OncoplanHabilitarDialogo, OncoplanPedirDialogo } from "./Oncoplan";
import { MaterialCaja, MaterialDialogos } from "./Material";
import WhatsApp from "./WhatsApp";
import s from "./circuito.module.css";

const limpiarHC = (v) => String(v || "").replace(/\D/g, "").replace(/^0+/, "");

function EditarDialogo({ dni, p, piso, uti, hc, usuario, onCerrar }) {
  const [inicial] = useState(() => aFormulario({ ...p, dni }));
  const [f, setF] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const guardar = singleFlight("pami-editar", async () => {
    if (!f.apellido.trim()) return notify.warning("Completá el apellido.");
    setGuardando(true);
    try {
      await asegurarPacientePami({ ...aRegistro(f, hc), dni }, { usuario });
      notify.success("Datos guardados.");
      onCerrar();
    } catch (e) {
      notify.error("No se pudieron guardar los datos: " + e.message);
      setGuardando(false);
    }
  });
  return (
    <Dialogo titulo="Datos del paciente" onCerrar={onCerrar} onSubmit={guardar} sucio={f !== inicial}
      acciones={<button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>}>
      <CamposPaciente f={f} set={(c) => setF((x) => ({ ...x, ...c }))} piso={piso} uti={uti} dniFijo />
    </Dialogo>
  );
}

/**
 * HC del paciente. La base de historias clínicas manda (por DNI); el número anotado en la ficha solo
 * se usa si ese DNI no tiene HC. `asignar` = lo que hay que guardar en la ficha sin preguntar: la que
 * falta, o la de piso si ahí quedó anotado el número de UTI (error viejo de Internaciones).
 */
function resolverHC(p, piso, uti) {
  const base = { piso: limpiarHC(piso?.match?.historia_clinica), uti: limpiarHC(uti?.match?.historia_clinica) };
  const ficha = { piso: limpiarHC(p?.historiaClinicaPiso || p?.historiaClinica || p?.hcPiso), uti: limpiarHC(p?.historiaClinicaUti || p?.hcUti) };
  const lista = !!(piso?.searched && uti?.searched && !piso.error && !uti.error);
  const asignarPiso = lista && p && base.piso && (!ficha.piso || (ficha.piso !== base.piso && ficha.piso === base.uti)) ? base.piso : "";
  const asignarUti = lista && p && base.uti && !ficha.uti ? base.uti : "";
  const distintas = !lista ? [] : [["piso", base.piso, asignarPiso ? "" : ficha.piso], ["UTI", base.uti, ficha.uti]].filter(([, b, f]) => b && f && b !== f);
  return { base, lista, distintas, asignarPiso, asignarUti, hc: { piso: base.piso || ficha.piso, uti: base.uti || ficha.uti } };
}

export default function PamiFicha({ basePath, dni: crudo, accion = "" }) {
  const router = useRouter();
  const dni = dniKey(crudo);
  const { usuario: sesion } = useSession();
  const usuario = sesion?.nombre || "sistema";
  const { data, loaded, error } = useLiveNode("PAMI/pacientes");
  const { data: ingresos } = useLiveNode("ingresos-pacientes");
  const [dialogo, setDialogo] = useState(["op", "internacion", "nota", "material"].includes(accion) ? { tipo: accion } : null);
  const p = data?.[dni];

  const hcPiso = useHcPorDni(dni, "PISO");
  const hcUti = useHcPorDni(dni, "UTI");
  const { base, lista, distintas, asignarPiso, asignarUti, hc } = resolverHC(p, hcPiso.hcLookup, hcUti.hcLookup);
  const asignada = useRef("");
  useEffect(() => {
    const marca = `${dni}:${asignarPiso}:${asignarUti}`;
    if ((!asignarPiso && !asignarUti) || asignada.current === marca) return;
    asignada.current = marca;
    asegurarPacientePami({
      dni,
      ...(asignarPiso && { historiaClinica: asignarPiso, historiaClinicaPiso: asignarPiso }),
      ...(asignarUti && { historiaClinicaUti: asignarUti }),
    }, { usuario }).catch((e) => console.warn("No se pudo asignar la HC a la ficha PAMI:", e?.message || e));
  }, [dni, asignarPiso, asignarUti, usuario]);

  const eventos = useMemo(() => (p ? lineaDeTiempo(p, dni, ingresos || {}) : []), [p, dni, ingresos]);

  const volver = <Link href={`${basePath}/pami`} className={s.btn}>← Pacientes</Link>;
  if (error) return <div className={s.pantalla}><div>{volver}</div><p className={`${s.cartel} ${s.mal}`}>No se pudo leer el paciente.</p></div>;
  if (!loaded) return <div className={s.pantalla}><p className={s.tenue}>Cargando paciente…</p></div>;
  if (!p) return <div className={s.pantalla}><div>{volver}</div><p className={s.vacio}>No hay un paciente PAMI con DNI {dni}.</p></div>;

  const correr = async (fn, ok = "", fallo = "No se pudo guardar") => {
    try {
      await fn();
      if (ok) notify.success(ok);
    } catch (e) {
      console.error(e);
      notify.error(`${fallo}: ${e.message}`);
    }
  };
  const cerrado = circuitoCerrado(p);
  const puedeCargar = puedeGenerarEventos(p);
  const pendientes = opsPendientes(p);
  const nombre = [p.apellido, p.nombre].filter(Boolean).join(" ") || `DNI ${dni}`;
  const fam = p.familiar || {};
  const abierta = eventos.find((e) => e.tipo === "internacion" && e.estado === "activa");
  const vinculables = eventos.filter((e) => (e.tipo === "cirugia" || e.tipo === "internacion") && !e.op);
  const cerrarDialogo = () => setDialogo(null);
  const delMenu = (fn) => (e) => { e.currentTarget.closest("details").open = false; fn(); };
  const espera = pendientes.length ? diasOP(pendientes[0]) : 0;
  const situacion = cerrado
    ? `${estadoDef(p.estado).label}${p.estadoCambiado?.fecha ? ` desde el ${fechaTexto(p.estadoCambiado.fecha)}` : ""}`
    : pendientes.length
      ? `Esperando activación de ${pendientes.length} OP${espera > 0 ? `${pendientes.length > 1 ? ", la más vieja" : ""} hace ${diasTexto(espera)}` : ""}`
      : Object.keys(p.ops || {}).length ? "Sin OP pendientes. Si ya terminó, cerrá el circuito" : "Todavía no tiene OP";

  const corregirHC = () => correr(() => asegurarPacientePami({ dni, historiaClinica: hc.piso, historiaClinicaPiso: hc.piso, historiaClinicaUti: hc.uti }, { usuario }), "HC corregida en la ficha.");
  const reabrir = () => confirm("¿Reabrir el circuito? El paciente vuelve a Activos.") && correr(() => reabrirCircuito(dni, {}, usuario), "Circuito reabierto.");
  const eliminar = () => confirm(`¿Eliminar a ${nombre} de PAMI?\nSe borran también sus OP, cirugías, internaciones y notas. Si ya terminó, conviene cerrar el circuito.`)
    && correr(async () => { await eliminarPacientePami(dni); router.push(`${basePath}/pami`); }, "Paciente eliminado.", "No se pudo eliminar");

  return (
    <div className={s.pantalla}>
      <div>{volver}</div>
      <section className={s.panel}>
        <div className={s.filaCabeza}>
          <h1 className={s.titulo}>{nombre}</h1>
          {p.fechaNacimiento && <span className={s.tenue}>{edadTexto(p.fechaNacimiento)}</span>}
          {p.oncoplan && <span className={`${s.etiqueta} ${s.onco}`}>ONCOPLAN{p.oncoplanEstado === "habilitado" ? "" : " sin habilitar"}</span>}
          <span className={`${s.etiqueta} ${cerrado ? s.neutro : s.ok}`}>{cerrado ? "Circuito cerrado" : "Activo"}</span>
        </div>
        <p className={pendientes.length && !cerrado ? s.situacionEspera : s.situacion}>{situacion}</p>
        <div className={s.datos}>
          <Copiar etiqueta="Afiliado" valor={p.afiliado} copia={String(p.afiliado || "").split("/")[0]} />
          <Copiar etiqueta="DNI" valor={dni} />
          <Copiar etiqueta="HC piso" valor={hc.piso} vacio={lista ? "no tiene" : "buscando…"} />
          <Copiar etiqueta="HC UTI" valor={hc.uti} vacio={lista ? "no tiene" : "buscando…"} />
          <WhatsApp p={p} onSinTelefono={() => setDialogo({ tipo: "editar" })} />
        </div>
        <OncoplanCaja p={p} dni={dni} usuario={usuario} correr={correr} abrir={setDialogo} />
        <MaterialCaja p={p} abrir={setDialogo} />
        {distintas.length > 0 && (
          <p className={s.cartel}>
            En la ficha estaba anotada otra HC de {distintas.map(([t, , f]) => `${t} (${f})`).join(" y ")}. La de este DNI es la que se muestra arriba.{" "}
            <button type="button" className={s.btn} onClick={corregirHC}>Corregir la ficha</button>
          </p>
        )}
        <div className={s.acciones}>
          {puedeCargar && (
            <>
              <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => setDialogo({ tipo: "op" })}>+ OP</button>
              <button type="button" className={s.btn} onClick={() => setDialogo({ tipo: "material" })}>+ Material QX</button>
              <Link href={`${basePath}/pami/cirugia?dni=${dni}`} className={s.btn}>+ Cirugía</Link>
              <button type="button" className={s.btn} onClick={() => setDialogo({ tipo: "internacion" })}>+ Internación</button>
            </>
          )}
          <button type="button" className={s.btn} onClick={() => setDialogo({ tipo: "nota" })}>+ Nota</button>
          <span className={s.hueco} />
          {cerrado
            ? <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={reabrir}>Reabrir circuito</button>
            : <button type="button" className={s.btn} onClick={() => setDialogo({ tipo: "cerrar" })}>Cerrar circuito</button>}
          <details className={s.menu}>
            <summary className={s.btn}>Más ▾</summary>
            <div className={s.menuLista}>
              <button type="button" onClick={delMenu(() => setDialogo({ tipo: "editar" }))}>Corregir datos</button>
              <Link href={`${basePath}/pami/presupuestos`}>Presupuestos</Link>
              {!p.oncoplan && <button type="button" onClick={delMenu(() => setDialogo({ tipo: "oncoPedir" }))}>Pedir ONCOPLAN</button>}
              <button type="button" className={s.menuPeligro} onClick={delMenu(eliminar)}>Eliminar paciente</button>
            </div>
          </details>
        </div>
        <details className={s.plegable}>
          <summary>Datos personales y familiar</summary>
          <dl className={s.ficha}>
            {[
              ["Nacimiento", fechaTexto(p.fechaNacimiento)],
              ["Sexo", { M: "Masculino", F: "Femenino" }[p.sexo] || p.sexo],
              ["Teléfono", p.telefono],
              ["Domicilio", [p.domicilio, p.localidad, p.provincia].filter(Boolean).join(", ")],
              ["Familiar", [fam.nombre, fam.parentezco || fam.parentesco, fam.telefono].filter(Boolean).join(" · ")],
            ].map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v || "Sin cargar"}</dd></Fragment>)}
          </dl>
        </details>
      </section>

      <section aria-labelledby="linea">
        <h2 id="linea" className={s.subtitulo}>Línea de tiempo</h2>
        <ol className={s.linea}>
          {eventos.map((ev) => <Evento key={ev.key} ev={ev} dni={dni} usuario={usuario} ingreso={ingresos?.[ev.ingresosId]} puedeCargar={puedeCargar} abrir={setDialogo} correr={correr} />)}
        </ol>
      </section>

      {dialogo?.tipo === "op" && (dialogo.op || puedeCargar) && <OpDialogo dni={dni} paciente={p} op={dialogo.op} vinculo={dialogo.vinculo} vinculables={vinculables} usuario={usuario} onCerrar={cerrarDialogo} />}
      <MaterialDialogos dialogo={dialogo} dni={dni} p={p} usuario={usuario} onCerrar={cerrarDialogo} />
      {dialogo?.tipo === "activar" && <ActivarDialogo dni={dni} op={dialogo.op} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "internacion" && puedeCargar && <InternacionDialogo dni={dni} paciente={p} hc={hc} hcs={{ PISO: hcPiso, UTI: hcUti }} abierta={abierta} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "oncoPedir" && <OncoplanPedirDialogo p={p} dni={dni} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "oncoHabilitar" && <OncoplanHabilitarDialogo p={p} dni={dni} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "nota" && <NotaDialogo dni={dni} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "cerrar" && <CerrarDialogo dni={dni} pendientes={pendientes.length} materiales={materialesEnEspera(p).length} internado={!!abierta} usuario={usuario} onCerrar={cerrarDialogo} />}
      {dialogo?.tipo === "editar" && <EditarDialogo dni={dni} p={p} piso={hcPiso.hcLookup} uti={hcUti.hcLookup} hc={base} usuario={usuario} onCerrar={cerrarDialogo} />}
    </div>
  );
}
