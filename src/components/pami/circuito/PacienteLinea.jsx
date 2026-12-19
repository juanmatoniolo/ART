"use client";
// Vista rápida de un paciente PAMI desde la lista (pedido 2026-12-18): datos para copiar, situación y
// línea de tiempo en un modal. Lo que se carga o corrige con formulario se hace en la ficha completa;
// acá se puede marcar una OP activada y las acciones de cada evento (realizada, egreso, imprimir).
// Los ingresos de Internaciones se leen solo al abrir el modal.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";
import { useLiveNode } from "@/lib/dbCache";
import { edadTexto, fechaTexto } from "@/lib/fechas";
import { estadoDef, puedeGenerarEventos } from "@/lib/pami/pacientes";
import { circuitoCerrado, diasOP, diasTexto, lineaDeTiempo, opsPendientes } from "@/lib/pami/circuito";
import Copiar from "./Copiar";
import Evento from "./Evento";
import { ActivarDialogo } from "./Dialogos";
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
    if (d?.tipo === "activar") return setActivar(d.op);
    router.push(d?.tipo === "op" && !d.op ? `${href}?accion=op` : href);
  };

  const nombre = [p.apellido, p.nombre].filter(Boolean).join(" ") || `DNI ${dni}`;
  const cerrado = circuitoCerrado(p);
  const pendientes = opsPendientes(p);
  const puedeCargar = puedeGenerarEventos(p);
  const espera = pendientes.length ? diasOP(pendientes[0]) : 0;
  const situacion = cerrado
    ? `${estadoDef(p.estado).label}${p.estadoCambiado?.fecha ? ` desde el ${fechaTexto(p.estadoCambiado.fecha)}` : ""}`
    : pendientes.length
      ? `Esperando activación de ${pendientes.length} OP${espera > 0 ? `${pendientes.length > 1 ? ", la más vieja" : ""} hace ${diasTexto(espera)}` : ""}`
      : Object.keys(p.ops || {}).length ? "Sin OP pendientes" : "Todavía no tiene OP";

  return (
    <Ventana titulo={nombre} ancho onCerrar={onCerrar}
      subtitulo={
        <div className={s.filaCabeza}>
          {p.fechaNacimiento && <span className={s.tenue}>{edadTexto(p.fechaNacimiento)}</span>}
          {p.oncoplan && <span className={`${s.etiqueta} ${s.onco}`}>ONCOPLAN{p.oncoplanEstado === "habilitado" ? "" : " sin habilitar"}</span>}
          <span className={`${s.etiqueta} ${cerrado ? s.neutro : s.ok}`}>{cerrado ? "Circuito cerrado" : "Activo"}</span>
        </div>
      }>
      <p className={pendientes.length && !cerrado ? s.situacionEspera : s.situacion}>{situacion}</p>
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
      </div>

      <h2 className={s.subtitulo}>Línea de tiempo</h2>
      {!ingresosListos && <p className={s.tenue}>Buscando también las internaciones cargadas en Admisión…</p>}
      {eventos.length === 0 ? <p className={s.vacio}>Sin movimientos todavía.</p> : (
        <ol className={s.linea}>
          {eventos.map((ev) => <Evento key={ev.key} ev={ev} dni={dni} usuario={usuario} ingreso={ingresos?.[ev.ingresosId]} puedeCargar={puedeCargar} abrir={abrir} correr={correr} />)}
        </ol>
      )}

      {onco === "oncoPedir" && <OncoplanPedirDialogo p={p} dni={dni} usuario={usuario} onCerrar={() => setOnco(null)} />}
      {onco === "oncoHabilitar" && <OncoplanHabilitarDialogo p={p} dni={dni} usuario={usuario} onCerrar={() => setOnco(null)} />}
      <MaterialDialogos dialogo={material} dni={dni} p={p} usuario={usuario} onCerrar={() => setMaterial(null)} />
      {activar && <ActivarDialogo dni={dni} op={activar} usuario={usuario} onCerrar={() => setActivar(null)} />}
    </Ventana>
  );
}
