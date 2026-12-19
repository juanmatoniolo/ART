"use client";
// Solicitud de material quirúrgico (va aparte de la OP): recuadro con el estado y ventanas de pedido,
// autorización y llegada. Los usan la ficha, el modal de línea de tiempo y la lista de PAMI.
import { useState } from "react";
import { notify } from "@/lib/notify";
import { fechaTexto } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";
import {
  diasEntre, diasTexto, estadoMaterial, estadoOP, ESTADO_MATERIAL, ESTADO_OP_VISIBLE, fechaMaterial, hoyISO, llegadasMaterial, materialesDe, opsDe, textoOP,
} from "@/lib/pami/circuito";
import { autorizarMaterial, crearMaterial, editarLlegada, editarMaterial, registrarLlegada } from "@/lib/pami/material";
import Dialogo, { Campo } from "./Dialogo";
import { Guardar, useGuardar } from "./Dialogos";
import s from "./circuito.module.css";

const hace = (iso) => {
  const n = diasEntre(iso, hoyISO());
  return n > 0 ? ` (hace ${diasTexto(n)})` : n === 0 ? " (hoy)" : "";
};

/** "Pedido el 10/12/2026 (hace 9 días). Autorizado el ... Llegó el 15/12/2026: placa y tornillos." */
export function resumenMaterial(m) {
  const llegadas = llegadasMaterial(m);
  const espera = !llegadas.length && estadoMaterial(m) !== "rechazado";
  return [
    `Pedido el ${fechaTexto(fechaMaterial(m))}${espera ? hace(fechaMaterial(m)) : ""}.`,
    m.fechaAutorizacion && `Autorizado el ${fechaTexto(m.fechaAutorizacion)}.`,
    ...llegadas.map((l) => `Llegó el ${fechaTexto(l.fecha)}: ${l.que}.`),
  ].filter(Boolean).join(" ");
}

export function EtiquetaMaterial({ m }) {
  const e = ESTADO_MATERIAL[estadoMaterial(m)];
  return <span className={`${s.etiqueta} ${s[e.tono]}`}>{e.label}</span>;
}

/** Botones según el estado. abrir recibe { tipo, material }. */
export function BotonesMaterial({ m, abrir }) {
  const e = estadoMaterial(m);
  return (
    <>
      {e === "pendiente" && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "matAutorizar", material: m })}>Marcar autorizado</button>}
      {["pendiente", "autorizado", "parcial"].includes(e) && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "matLlegada", material: m })}>Registrar llegada</button>}
    </>
  );
}

/** Recuadro de la ficha: cada pedido de material con su estado y el de la OP de la cirugía, por separado. */
export function MaterialCaja({ p, abrir }) {
  const materiales = materialesDe(p);
  if (!materiales.length) return null;
  const ops = new Map(opsDe(p).map((o) => [o.id, o]));
  return materiales.map((m) => {
    const op = ops.get(m.opId);
    return (
      <div key={m.id} className={`${s.oncoCaja} ${s.matCaja}`}>
        <div className={s.oncoTexto}>
          <div className={s.filaCabeza}>
            <strong>Material QX {m.nroSolicitud ? `N° ${m.nroSolicitud}` : "sin número"}</strong>
            <EtiquetaMaterial m={m} />
          </div>
          <span>{m.descripcion}</span>
          <span>{resumenMaterial(m)}</span>
          {op && <span>OP de la cirugía {op.nroOP || "sin número"}: <b>{ESTADO_OP_VISIBLE[estadoOP(op)].label.toLowerCase()}</b></span>}
        </div>
        <div className={s.matAcciones}><BotonesMaterial m={m} abrir={abrir} /></div>
      </div>
    );
  });
}

function PedidoDialogo({ dni, p, material: m, usuario, onCerrar }) {
  const [inicial] = useState(() => ({
    descripcion: m?.descripcion || "", nroSolicitud: m?.nroSolicitud || "", fechaSolicitud: m ? fechaMaterial(m) : hoyISO(),
    medicoSolicitante: m?.medicoSolicitante || "", opId: m?.opId || "",
  }));
  const [f, setF] = useState(inicial);
  const set = (c) => setF((x) => ({ ...x, ...c }));
  const [ocupado, correr] = useGuardar("pami-material", onCerrar);
  const ops = opsDe(p);
  const guardar = () => {
    if (!f.descripcion.trim()) return notify.warning("Escribí qué material se pidió.");
    if (!f.fechaSolicitud || f.fechaSolicitud > hoyISO()) return notify.warning("Revisá la fecha del pedido.");
    const primera = [m?.fechaAutorizacion, ...llegadasMaterial(m).map((l) => l.fecha)].filter(Boolean).sort()[0];
    if (primera && f.fechaSolicitud > primera) return notify.warning(`El pedido no puede ser posterior a la autorización o la llegada (${fechaTexto(primera)}).`);
    return correr(() => (m ? editarMaterial(dni, m, f, { usuario }) : crearMaterial(dni, f, { usuario })), m ? "Pedido de material corregido." : "Pedido de material guardado.");
  };
  return (
    <Dialogo titulo={m ? "Corregir solicitud de material" : "Nueva solicitud de material QX"} onCerrar={onCerrar} onSubmit={guardar} sucio={f !== inicial} acciones={<Guardar ocupado={ocupado} />}>
      <div className={s.grilla}>
        <Campo label="¿Qué material se pidió? *" ancho><textarea className={s.input} rows={3} data-foco value={f.descripcion} onChange={(e) => set({ descripcion: e.target.value })} placeholder="Ej: prótesis total de cadera cementada" /></Campo>
        <Campo label="Día en que se pidió *" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={f.fechaSolicitud} onChange={(fechaSolicitud) => set({ fechaSolicitud })} aria-label="Día en que se pidió el material" /></Campo>
        <Campo label="N° de solicitud (si ya lo tenés)"><input className={s.input} value={f.nroSolicitud} onChange={(e) => set({ nroSolicitud: e.target.value })} autoComplete="off" /></Campo>
        <Campo label="Médico solicitante"><input className={s.input} value={f.medicoSolicitante} onChange={(e) => set({ medicoSolicitante: e.target.value })} /></Campo>
        <Campo label="OP de la cirugía">
          <select className={s.input} value={f.opId} onChange={(e) => set({ opId: e.target.value })}>
            <option value="">Sin vincular</option>
            {ops.map((o) => <option key={o.id} value={o.id}>OP {o.nroOP || "sin N°"} · {textoOP(o)} · {ESTADO_OP_VISIBLE[estadoOP(o)].label}</option>)}
          </select>
        </Campo>
      </div>
    </Dialogo>
  );
}

function AutorizarDialogo({ dni, material: m, usuario, onCerrar }) {
  const corrige = !!m.fechaAutorizacion;
  const [fecha, setFecha] = useState(m.fechaAutorizacion || hoyISO());
  const [nro, setNro] = useState(m.nroSolicitud || "");
  const [ocupado, correr] = useGuardar("pami-material-autorizar", onCerrar);
  const guardar = () => {
    if (!fecha || fecha > hoyISO()) return notify.warning("Revisá la fecha de autorización.");
    if (fecha < fechaMaterial(m)) return notify.warning(`No puede ser anterior al pedido (${fechaTexto(fechaMaterial(m))}).`);
    return correr(() => autorizarMaterial(dni, m, { fecha, nroSolicitud: nro }, { usuario, ...(corrige ? { nota: "Fecha de autorización corregida" } : {}) }), corrige ? "Autorización corregida." : "Material autorizado.");
  };
  return (
    <Dialogo titulo={corrige ? "Corregir autorización del material" : "Marcar material autorizado"} onCerrar={onCerrar} onSubmit={guardar} acciones={<Guardar ocupado={ocupado}>{corrige ? "Guardar" : "Marcar autorizado"}</Guardar>}>
      <p className={s.texto}>{m.descripcion}. {resumenMaterial(m)} Esto no activa la OP de la cirugía.</p>
      <div className={s.grilla}>
        <Campo label="N° de solicitud"><input className={s.input} data-foco value={nro} onChange={(e) => setNro(e.target.value)} autoComplete="off" /></Campo>
        <Campo label="Día en que se autorizó" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} aria-label="Día en que se autorizó" /></Campo>
      </div>
    </Dialogo>
  );
}

/** llegada: la que se corrige (sin llegada = nueva). */
function LlegadaDialogo({ dni, material: m, llegada, usuario, onCerrar }) {
  const previas = llegadasMaterial(m).filter((l) => l.id !== llegada?.id);
  const [inicial] = useState(() => (llegada
    ? { fecha: llegada.fecha || "", que: llegada.que || "", completo: !!llegada.completo }
    : { fecha: hoyISO(), que: "", completo: null }));
  const [f, setF] = useState(inicial);
  const set = (c) => setF((x) => ({ ...x, ...c }));
  const [ocupado, correr] = useGuardar("pami-material-llegada", onCerrar);
  const guardar = () => {
    if (f.completo === null) return notify.warning("Marcá si llegó todo o falta algo.");
    if (!f.que.trim()) return notify.warning("Escribí qué llegó.");
    if (!f.fecha || f.fecha > hoyISO()) return notify.warning("Revisá la fecha de llegada.");
    if (f.fecha < fechaMaterial(m)) return notify.warning(`No puede ser anterior al pedido (${fechaTexto(fechaMaterial(m))}).`);
    return llegada
      ? correr(() => editarLlegada(dni, m, llegada.id, f, { usuario }), "Llegada corregida.")
      : correr(() => registrarLlegada(dni, m, f, { usuario }), "Llegada registrada.");
  };
  return (
    <Dialogo titulo={llegada ? "Corregir llegada de material" : "Registrar llegada de material"} onCerrar={onCerrar} onSubmit={guardar} sucio={f !== inicial} acciones={<Guardar ocupado={ocupado}>Guardar llegada</Guardar>}>
      <p className={s.texto}><b>Se pidió:</b> {m.descripcion}. {resumenMaterial(m)}</p>
      <div className={s.grilla}>
        <div className={`${s.ancho} ${s.acciones}`} role="radiogroup" aria-label="¿Llegó todo?">
          <label className={s.tilde}><input type="radio" name="completo" checked={f.completo === true} onChange={() => set({ completo: true, que: f.que.trim() || previas.length ? f.que : m.descripcion })} /> {previas.length ? "Llegó lo que faltaba" : "Llegó todo"}</label>
          <label className={s.tilde}><input type="radio" name="completo" checked={f.completo === false} onChange={() => set({ completo: false, que: f.que === m.descripcion ? "" : f.que })} /> Todavía falta algo</label>
        </div>
        <Campo label="¿Qué llegó? *" ancho><textarea className={s.input} rows={3} data-foco value={f.que} onChange={(e) => set({ que: e.target.value })} placeholder="Ej: vástago y cabeza; falta el cotilo" /></Campo>
        <Campo label="Día en que llegó *" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={f.fecha} onChange={(fecha) => set({ fecha })} aria-label="Día en que llegó" /></Campo>
      </div>
    </Dialogo>
  );
}

const VENTANAS = { material: PedidoDialogo, matAutorizar: AutorizarDialogo, matLlegada: LlegadaDialogo };
export const esDialogoMaterial = (d) => !!VENTANAS[d?.tipo];

/** Abre la ventana que corresponda a dialogo = { tipo: "material" | "matAutorizar" | "matLlegada", material }. */
export function MaterialDialogos({ dialogo, ...props }) {
  const V = VENTANAS[dialogo?.tipo];
  return V ? <V {...props} material={dialogo.material} llegada={dialogo.llegada} /> : null;
}
