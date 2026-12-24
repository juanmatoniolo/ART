"use client";
// Vista rápida de un paciente PAMI desde la lista (pedido 2026-12-18): datos para copiar, situación y
// línea de tiempo en un modal. Lo que se carga o corrige con formulario se hace en la ficha completa;
// acá se puede marcar una OP activada y las acciones de cada evento (realizada, egreso, imprimir).
// Los ingresos de Internaciones se leen solo al abrir el modal.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";
import { reabrirCircuito } from "@/lib/pami/ficha";
import { useLiveNode } from "@/lib/dbCache";
import { edadTexto } from "@/lib/fechas";
import { puedeGenerarEventos } from "@/lib/pami/pacientes";
import { circuitoCerrado, motivoCierre, textoCierre, lineaDeTiempo, materialesEnEspera, opsPendientes, opsPreactivadas, situacionOPs } from "@/lib/pami/circuito";
import Copiar from "./Copiar";
import Evento from "./Evento";
import { ActivarDialogo, CerrarDialogo, PreactivarDialogo } from "./Dialogos";
import { Ventana } from "./Dialogo";
import { OncoplanCaja, OncoplanHabilitarDialogo, OncoplanPedirDialogo } from "./Oncoplan";
import { esDialogoMaterial, MaterialCaja, MaterialDialogos } from "./Material";
import WhatsApp from "./WhatsApp";
import s from "./circuito.module.css";

export default function PacienteLinea({ dni, href, usuario, onCerrar }) {
  const router = useRouter();
  const { data } = useLiveNode("PAMI/pacientes");
  const { data: ingresos, loaded: ingresosListos } = useLiveNode("ingresos-pacientes");
  const [activar, setActivar] = useState(null);
  const [onco, setOnco] = useState(null);
  const [material, setMaterial] = useState(null);
  const [cerrar, setCerrar] = useState(false);
  const p = data?.[dni];
  const eventos = useMemo(() => (p ? lineaDeTiempo(p, dni, ingresos || {}) : []), [p, dni, ingresos]);

  if (!p) return <Ventana titulo="Paciente PAMI" onCerrar={onCerrar}><p className={s.vacio}>Este paciente ya no está en PAMI.</p></Ventana>;

  const correr = async (fn, ok = "", fallo = "No se pudo guardar") => {
    try {
      await fn();
      if (ok) notify.success(ok);
    } catch (e) {
      console.error(e);
      notify.error(`${fallo}: ${e.message}`);
    }
  };
  // Lo que necesita un formulario (cargar o corregir OP, internación, nota) se abre en la ficha
  const abrir = (d) => {
    if (d?.tipo === "oncoPedir" || d?.tipo === "oncoHabilitar") return setOnco(d.tipo);
    if (esDialogoMaterial(d)) return setMaterial(d);
    if (d?.tipo === "activar" || d?.tipo === "preactivar") return setActivar(d);
    if (d?.tipo === "cerrar") return setCerrar(true);
    router.push(d?.tipo === "op" && !d.op ? `${href}?accion=op` : href);
  };

  const nombre = [p.apellido, p.nombre].filter(Boolean).join(" ") || `DNI ${dni}`;
  const cerrado = circuitoCerrado(p);
  const puedeCargar = puedeGenerarEventos(p);
  const ops = situacionOPs(p);
  const reabrir = () => confirm("¿Reabrir el circuito? El paciente sale del Banco de datos y vuelve a Activos.") && correr(() => reabrirCircuito(dni, {}, usuario), "Circuito reabierto.");
  const situacion = cerrado
    ? `${textoCierre(p)}. Está en el Banco de datos`
    : ops.texto || (Object.keys(p.ops || {}).length ? "Sin OP pendientes" : "Todavía no tiene OP");

  return (
    <Ventana titulo={nombre} ancho onCerrar={onCerrar}
      subtitulo={
        <div className={s.filaCabeza}>
          {p.fechaNacimiento && <span className={s.tenue}>{edadTexto(p.fechaNacimiento)}</span>}
          {p.oncoplan && <span className={`${s.etiqueta} ${s.onco}`}>ONCOPLAN{p.oncoplanEstado === "habilitado" ? "" : " sin habilitar"}</span>}
          <span className={`${s.etiqueta} ${cerrado ? s.neutro : s.ok}`}>{cerrado ? `Banco de datos · ${motivoCierre(p)}` : "Activo"}</span>
        </div>
      }>
      <p className={ops.espera && !cerrado ? s.situacionEspera : s.situacion}>{situacion}</p>
      <div className={s.datos}>
        <Copiar etiqueta="Afiliado" valor={p.afiliado} copia={String(p.afiliado || "").split("/")[0]} />
        <Copiar etiqueta="DNI" valor={dni} />
        <Copiar etiqueta="HC piso" valor={p.historiaClinicaPiso || p.historiaClinica} vacio="sin cargar" />
        <Copiar etiqueta="HC UTI" valor={p.historiaClinicaUti} vacio="sin cargar" />
        <WhatsApp p={p} />
      </div>
      <OncoplanCaja p={p} dni={dni} usuario={usuario} correr={correr} abrir={abrir} />
      <MaterialCaja p={p} abrir={abrir} />
      <div className={s.acciones}>
        <Link href={href} className={`${s.btn} ${s.btnPrimario}`}>Abrir ficha completa</Link>
        {puedeCargar && <Link href={`${href}?accion=op`} className={s.btn}>+ OP</Link>}
        {puedeCargar && <button type="button" className={s.btn} onClick={() => setMaterial({ tipo: "material" })}>+ Material QX</button>}
        <Link href={`${href}?accion=nota`} className={s.btn}>+ Nota</Link>
        <span className={s.hueco} />
        {cerrado
          ? <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={reabrir}>Reabrir circuito</button>
          : <button type="button" className={s.btn} onClick={() => setCerrar(true)}>Cerrar circuito</button>}
      </div>

      <h2 className={s.subtitulo}>Línea de tiempo</h2>
      {!ingresosListos && <p className={s.tenue}>Buscando también las internaciones cargadas en Admisión…</p>}
      {eventos.length === 0 ? <p className={s.vacio}>Sin movimientos todavía.</p> : (
        <ol className={s.linea}>
          {eventos.map((ev) => <Evento key={ev.key} ev={ev} dni={dni} usuario={usuario} ingreso={ingresos?.[ev.ingresosId]} puedeCargar={puedeCargar} cerrado={cerrado} abrir={abrir} correr={correr} />)}
        </ol>
      )}

      {onco === "oncoPedir" && <OncoplanPedirDialogo p={p} dni={dni} usuario={usuario} onCerrar={() => setOnco(null)} />}
      {onco === "oncoHabilitar" && <OncoplanHabilitarDialogo p={p} dni={dni} usuario={usuario} onCerrar={() => setOnco(null)} />}
      <MaterialDialogos dialogo={material} dni={dni} p={p} usuario={usuario} onCerrar={() => setMaterial(null)} />
      {activar?.tipo === "activar" && <ActivarDialogo dni={dni} op={activar.op} usuario={usuario} onCerrar={() => setActivar(null)} />}
      {cerrar && <CerrarDialogo dni={dni} pendientes={opsPendientes(p).length + opsPreactivadas(p).length} materiales={materialesEnEspera(p).length} internado={eventos.some((e) => e.tipo === "internacion" && e.estado === "activa")} usuario={usuario} onCerrar={() => setCerrar(false)} />}
      {activar?.tipo === "preactivar" && <PreactivarDialogo dni={dni} op={activar.op} usuario={usuario} onCerrar={() => setActivar(null)} />}
    </Ventana>
  );
}
