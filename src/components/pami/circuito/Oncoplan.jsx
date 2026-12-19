"use client";
// ONCOPLAN en la ficha PAMI: estado a la vista, pedido de alta (con el mail armado) y habilitación.
import { useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { fechaTexto } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";
import DiagnosticoInput from "@/components/Cie10/DiagnosticoInput";
import { diasEntre, diasTexto, hoyISO } from "@/lib/pami/circuito";
import {
  ONCOPLAN_EMAIL, estadoOnco, fechaPedidoOnco, fechaHabilitadoOnco,
  pedirOncoplan, habilitarOnco, deshacerHabilitacion, quitarOncoplan, mailOncoplan,
} from "@/lib/pami/oncoplan";
import Dialogo, { Campo } from "./Dialogo";
import s from "./circuito.module.css";

const hace = (n) => (n === 0 ? "hoy" : `hace ${diasTexto(n)}`);
const tardo = (n) => (n === 0 ? "el mismo día" : `tardó ${diasTexto(n)}`);

/** Recuadro con el estado y las acciones. Solo para pacientes marcados ONCOPLAN. */
export function OncoplanCaja({ p, dni, usuario, correr, abrir }) {
  const estado = estadoOnco(p);
  if (estado === "no") return null;
  const pedido = fechaPedidoOnco(p);
  const habil = fechaHabilitadoOnco(p);
  const diag = [p.diagnosticoOncologico, p.tipoCancer].filter(Boolean).join(" · ");
  const mail = mailOncoplan(p, dni, { diagnostico: p.diagnosticoOncologico, tipoCancer: p.tipoCancer });

  const deshacer = () => confirm("¿Volver ONCOPLAN a sin habilitar?") && correr(() => deshacerHabilitacion(dni, { usuario }), "ONCOPLAN quedó sin habilitar.");
  const quitar = () => confirm("¿Quitar la marca ONCOPLAN de este paciente?") && correr(() => quitarOncoplan(dni, { usuario }), "Se quitó ONCOPLAN.");

  return (
    <div className={`${s.onco} ${s.oncoCaja} ${estado === "habilitado" ? s.oncoOk : ""}`}>
      <div className={s.oncoTexto}>
        <strong>{estado === "habilitado" ? "ONCOPLAN habilitado" : "ONCOPLAN pendiente de habilitación"}</strong>
        <span>
          {estado === "habilitado"
            ? `${habil ? `Habilitado el ${fechaTexto(habil)}` : "Habilitado"}${pedido && habil ? ` (${tardo(diasEntre(pedido, habil))})` : ""}.`
            : pedido ? `Pedido el ${fechaTexto(pedido)} (${hace(diasEntre(pedido, hoyISO()))}).` : "Falta registrar el pedido a PAMI."}
          {diag && ` ${diag}.`}
        </span>
      </div>
      <div className={s.acciones}>
        {estado === "pendiente" ? (
          <>
            <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "oncoHabilitar" })}>Marcar habilitado</button>
            {pedido
              ? <a className={s.btn} href={mail.gmail} target="_blank" rel="noopener noreferrer">Volver a mandar el mail</a>
              : <button type="button" className={s.btn} onClick={() => abrir({ tipo: "oncoPedir" })}>Registrar pedido</button>}
            {pedido && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "oncoPedir" })}>Corregir pedido</button>}
          </>
        ) : (
          <button type="button" className={s.btn} onClick={deshacer}>Volver a sin habilitar</button>
        )}
        <button type="button" className={`${s.btn} ${s.btnPeligro}`} onClick={quitar}>Quitar ONCOPLAN</button>
      </div>
    </div>
  );
}

function useGuardar(clave, onCerrar) {
  const [ocupado, setOcupado] = useState(false);
  const correr = (fn, ok) => singleFlight(clave, async () => {
    setOcupado(true);
    try {
      await fn();
      if (ok) notify.success(ok);
      onCerrar();
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar: " + e.message);
      setOcupado(false);
    }
  })();
  return [ocupado, correr];
}

/** Pedido de alta: guarda el pedido y abre el mail armado para PAMI (o solo lo registra). */
export function OncoplanPedirDialogo({ p, dni, usuario, onCerrar }) {
  const [diagnostico, setDiagnostico] = useState(p.diagnosticoOncologico || p.diagnostico || "");
  const [tipoCancer, setTipoCancer] = useState(p.tipoCancer || "");
  const [fecha, setFecha] = useState(fechaPedidoOnco(p) || hoyISO());
  const [conMail, setConMail] = useState(!fechaPedidoOnco(p));
  const [ocupado, correr] = useGuardar("pami-onco-pedir", onCerrar);

  const guardar = () => {
    if (!diagnostico.trim()) return notify.warning("Escribí el diagnóstico oncológico.");
    if (!fecha || fecha > hoyISO()) return notify.warning("Revisá la fecha del pedido.");
    // La ventana se abre antes de guardar para que el navegador no la bloquee.
    if (conMail) window.open(mailOncoplan(p, dni, { diagnostico, tipoCancer }).gmail, "_blank", "noopener");
    return correr(() => pedirOncoplan(dni, { diagnostico, tipoCancer, fecha }, { usuario }),
      conMail ? "Pedido guardado. Adjuntá la documentación en el mail antes de enviarlo." : "Pedido guardado.");
  };

  return (
    <Dialogo titulo="Pedir ONCOPLAN a PAMI" onCerrar={onCerrar} onSubmit={guardar} sucio
      acciones={<button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={ocupado}>{ocupado ? "Guardando…" : conMail ? "Guardar y abrir el mail" : "Guardar"}</button>}>
      <div className={s.grilla}>
        <Campo label="Diagnóstico oncológico *" ancho grupo><DiagnosticoInput className={s.input} data-foco value={diagnostico} onChange={setDiagnostico} placeholder="Ej: tumor maligno de estómago, o el código CIE-10" aria-label="Diagnóstico oncológico" /></Campo>
        <Campo label="Tipo de cáncer / localización"><input className={s.input} value={tipoCancer} onChange={(e) => setTipoCancer(e.target.value)} placeholder="Ej: estómago" /></Campo>
        <Campo label="Día del pedido" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} aria-label="Día del pedido" /></Campo>
      </div>
      <label className={s.tilde}>
        <input type="checkbox" checked={conMail} onChange={(e) => setConMail(e.target.checked)} />
        Abrir el mail armado para {ONCOPLAN_EMAIL} en Gmail (destildá si ya lo mandaste)
      </label>
    </Dialogo>
  );
}

/** PAMI respondió: queda habilitado desde la fecha indicada. */
export function OncoplanHabilitarDialogo({ p, dni, usuario, onCerrar }) {
  const [fecha, setFecha] = useState(hoyISO());
  const [ocupado, correr] = useGuardar("pami-onco-habilitar", onCerrar);
  const pedido = fechaPedidoOnco(p);
  const guardar = () => {
    if (!fecha || fecha > hoyISO()) return notify.warning("Revisá la fecha de habilitación.");
    if (pedido && fecha < pedido) return notify.warning(`No puede ser anterior al pedido (${fechaTexto(pedido)}).`);
    return correr(() => habilitarOnco(dni, { fecha }, { usuario }), "ONCOPLAN habilitado.");
  };
  return (
    <Dialogo titulo="Marcar ONCOPLAN habilitado" onCerrar={onCerrar} onSubmit={guardar}
      acciones={<button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={ocupado}>{ocupado ? "Guardando…" : "Marcar habilitado"}</button>}>
      {pedido && <p className={s.texto}>Se pidió el {fechaTexto(pedido)} ({hace(diasEntre(pedido, hoyISO()))}).</p>}
      <div className={s.grilla}>
        <Campo label="Día en que PAMI lo habilitó" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} aria-label="Día en que PAMI lo habilitó" /></Campo>
      </div>
    </Dialogo>
  );
}
