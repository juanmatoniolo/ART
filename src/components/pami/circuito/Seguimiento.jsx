"use client";
// Seguimiento de OP y de pedidos de material en la lista de PAMI (2026-12-24). Cada uno es una tarjeta con
// qué se pidió, sus pasos y un solo botón principal con lo que sigue:
//   OP:       Pedida -> Preactivada (Adjuntar FOJA) -> Activada (foja subida) -> Circuito cerrado (egreso)
//   Material: Solicitado -> Llegó -> Mail de cierre enviado
import { fechaTexto } from "@/lib/fechas";
import { mailsCierre } from "@/lib/pami/mailCierre";
import {
  codigosOP, diasOP, diasParaVencer, diasTexto, estadoMaterial, estadoOP, fechaActivacion, fechaMaterial, fechaOP,
  fechaPreactivacion, llegadasMaterial, materialDevolvible, reclamosOP, textoOP, textoVencimiento, ESTADO_MATERIAL, ESTADO_OP_VISIBLE,
} from "@/lib/pami/circuito";
import Copiar from "./Copiar";
import { BotonDevolver } from "./Material";
import s from "./circuito.module.css";

/** Pasos: [{ label, detalle, hecho }]. El primero sin hacer es el actual. */
function Pasos({ pasos, aria }) {
  const actual = pasos.findIndex((p) => !p.hecho);
  return (
    <ol className={s.pasos} aria-label={aria}>
      {pasos.map((p, i) => {
        const clase = p.hecho ? s.pasoHecho : i === actual ? s.pasoActual : "";
        return (
          <li key={p.label} className={`${s.paso} ${clase} ${p.alerta ? s.pasoAlerta : ""}`} aria-current={i === actual ? "step" : undefined}>
            <span className={s.pasoPunto} aria-hidden="true">{p.hecho ? "✓" : i + 1}</span>
            <span className={s.pasoTexto}>
              <b>{p.label}</b>
              {p.detalle && <small>{p.detalle}</small>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function QueSePide({ texto, codigos = [], medico }) {
  return (
    <div className={s.seguiQue}>
      <span className={s.seguiQueTitulo}>Qué se pidió</span>
      <p>{texto || <span className={s.tenue}>Sin descripción</span>}</p>
      {codigos.length > 0 && (
        <ul className={s.seguiCodigos}>
          {codigos.map((c, i) => <li key={i}><b>{c.codigo}</b> {c.descripcion}{Number(c.cantidad) > 1 && ` x${c.cantidad}`}</li>)}
        </ul>
      )}
      {medico && <small className={s.tenue}>Solicitó: {medico}</small>}
    </div>
  );
}

export function OpTarjeta({ op, dni, cerrado, onActivar, onCerrar }) {
  const e = estadoOP(op);
  const pre = fechaPreactivacion(op);
  const act = fechaActivacion(op);
  const vence = diasParaVencer(op);
  const reclamos = reclamosOP(op);
  const tono = ESTADO_OP_VISIBLE[e]?.tono || "neutro";
  const pasos = [
    { label: "Pedida", detalle: `${fechaTexto(fechaOP(op))}${e === "pendiente" ? ` · hace ${diasTexto(diasOP(op)) || "hoy"}` : ""}`, hecho: true },
    {
      label: "Preactivada",
      detalle: pre ? (e === "preactivada" ? textoVencimiento(op) : fechaTexto(pre)) : e === "activada" ? "Sin preactivación" : "Esperando \"Adjuntar FOJA\"",
      hecho: !!pre || e === "activada",
      alerta: e === "preactivada" && vence !== null && vence < 0,
    },
    { label: "Activada", detalle: act ? fechaTexto(act) : e === "preactivada" ? "Operar y subir la foja" : "", hecho: e === "activada" },
    { label: "Circuito cerrado", detalle: cerrado ? "Paciente en el Banco de datos" : e === "activada" ? "Falta dar el egreso" : "", hecho: cerrado },
  ];
  return (
    <article className={`${s.segui} ${s[`segui_${e}`] || ""}`}>
      <div className={s.seguiCabeza}>
        <Copiar etiqueta="OP" valor={op.nroOP} vacio="sin número" />
        <span className={`${s.etiqueta} ${s[tono]}`}>{ESTADO_OP_VISIBLE[e]?.label}</span>
        {reclamos.length > 0 && <span className={`${s.etiqueta} ${s.neutro}`}>Reclamada el {fechaTexto(reclamos.at(-1).at)}</span>}
      </div>
      <QueSePide texto={textoOP(op)} codigos={codigosOP(op)} medico={op.medicoSolicitante} />
      <Pasos pasos={pasos} aria={`Seguimiento de la OP ${op.nroOP || ""}`} />
      {!cerrado && (
        <div className={s.seguiAcciones}>
          {e === "pendiente" && (
            <>
              <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => onActivar({ tipo: "preactivar", dni, op })} title='En PAMI figura "Adjuntar FOJA"'>Preactivar</button>
              <button type="button" className={s.btn} onClick={() => onActivar({ tipo: "activar", dni, op })}>Activar sin preactivar</button>
            </>
          )}
          {e === "preactivada" && <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => onActivar({ tipo: "activar", dni, op })}>Activar (foja subida)</button>}
          {e === "activada" && <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={onCerrar}>Cerrar circuito y dar egreso</button>}
        </div>
      )}
    </article>
  );
}

export function MaterialTarjeta({ m, abrir }) {
  const e = estadoMaterial(m);
  const llegadas = llegadasMaterial(m);
  const ult = llegadas.at(-1);
  const mails = mailsCierre(m);
  const fin = e === "rechazado" || e === "devuelto";
  const pasos = [
    { label: "Solicitado", detalle: [fechaTexto(fechaMaterial(m)), m.fechaAutorizacion && `autorizado el ${fechaTexto(m.fechaAutorizacion)}`].filter(Boolean).join(" · "), hecho: true },
    { label: e === "parcial" ? "Llegó una parte" : "Llegó", detalle: ult ? `${fechaTexto(ult.fecha)}${ult.que ? `: ${ult.que}` : ""}` : "Todavía no llegó", hecho: e === "llegado" },
    { label: "Mail de cierre", detalle: mails.length ? `Enviado el ${fechaTexto(mails.at(-1).at)}` : e === "llegado" ? "Falta enviarlo" : "", hecho: mails.length > 0 },
  ];
  const est = ESTADO_MATERIAL[e];
  return (
    <article className={`${s.segui} ${s.seguiMat}`}>
      <div className={s.seguiCabeza}>
        <Copiar etiqueta="Material QX" valor={m.nroSolicitud} vacio="sin número" />
        <span className={`${s.etiqueta} ${s[est.tono]}`}>{est.label}</span>
      </div>
      <QueSePide texto={m.descripcion} medico={m.medicoSolicitante} />
      {!fin && <Pasos pasos={pasos} aria={`Seguimiento del material ${m.nroSolicitud || ""}`} />}
      {!fin && (
        <div className={s.seguiAcciones}>
          {e !== "llegado" && <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => abrir({ tipo: "matLlegada", material: m })}>Registrar llegada</button>}
          {e === "pendiente" && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "matAutorizar", material: m })}>Marcar autorizado</button>}
          {e === "llegado" && (
            <button type="button" className={`${s.btn} ${mails.length ? "" : s.btnPrimario}`} onClick={() => abrir({ tipo: "matMail", material: m })}>
              {mails.length ? "📧 Volver a enviar el mail" : "📧 Enviar mail de cierre"}
            </button>
          )}
          {materialDevolvible(m) && <BotonDevolver m={m} abrir={abrir} />}
        </div>
      )}
    </article>
  );
}

/** Pedido de material que sigue abierto: no rechazado ni devuelto, y no terminó (llegó todo y se mandó el mail). */
export const materialAbierto = (m) => {
  const e = estadoMaterial(m);
  if (e === "rechazado" || e === "devuelto") return false;
  return !(e === "llegado" && mailsCierre(m).length > 0);
};
