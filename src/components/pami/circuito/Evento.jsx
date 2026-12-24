"use client";
// Un renglón de la línea de tiempo PAMI (ver lineaDeTiempo en lib/pami/circuito.js).
import { useState } from "react";
import { db } from "@/lib/firebase";
import { ref, remove } from "firebase/database";
import { notify } from "@/lib/notify";
import { fechaTexto } from "@/lib/fechas";
import { cambiarEstadoOP } from "@/lib/pami/op";
import { cerrarInternacionPami } from "@/lib/pami/internaciones";
import { cancelarCirugiaPami, cerrarCirugiaPami } from "@/lib/pami/cirugias";
import { codigosOP, diasOP, diasParaVencer, diasTexto, fechaPreactivacion, textoVencimiento, materialDevolvible, estadoMaterial, estadoOP, ESTADO_MATERIAL, ESTADO_OP_VISIBLE } from "@/lib/pami/circuito";
import { borrarLlegada, borrarMaterial, deshacerDevolucion, materialAPendiente, rechazarMaterial } from "@/lib/pami/material";
import { imprimirIngreso } from "@/lib/pami/imprimir";
import { formatCurrency } from "@/app/farmacia/utils/farmacia";
import Copiar from "./Copiar";
import { FechaCirugiaDialogo } from "./Dialogos";
import { BotonesMaterial, BotonMailCierre } from "./Material";
import s from "./circuito.module.css";

const ICONO = { op: "📄", preactivacion: "⏳", activacion: "✅", reclamo: "📧", mailCierre: "📧", devolucion: "↩️", material: "🔩", matAutorizado: "✅", llegada: "📦", cirugia: "🔪", internacion: "🏥", nota: "📝", presupuesto: "🛒", circuito: "🔒", oncoplan: "🎗️", alta: "👤" };
const ESTADO_ATENCION = { programada: ["Programada", "info"], realizada: ["Realizada", "ok"], cancelada: ["Cancelada", "mal"], activa: ["Internado", "info"], cerrada: ["Con egreso", "neutro"] };
const NODO = { op: "ops", cirugia: "cirugias", internacion: "internaciones", nota: "notas", material: "materiales" };

// Título con el número (de solicitud de material o de OP) como botón de copiar, igual que en la OP
function conNumero(titulo, numero) {
  const n = String(numero ?? "").trim();
  const i = n ? titulo.indexOf(n) : -1;
  if (i < 0) return titulo;
  const antes = titulo.slice(0, i).replace(/N°\s*$/, "");
  return <>{antes}<Copiar etiqueta="N°" valor={n} />{titulo.slice(i + n.length)}</>;
}

export default function Evento({ ev, dni, usuario, ingreso, puedeCargar, cerrado = false, abrir, correr }) {
  const [cambiaFecha, setCambiaFecha] = useState(false);
  const op = ev.tipo === "op" ? ev.raw : null;
  const opActivacion = ev.tipo === "activacion" ? ev.raw : null;
  const opPreactivacion = ev.tipo === "preactivacion" && ev.estado === "preactivada" ? ev.raw : null;
  const preactivada = !!op && ev.estado === "preactivada";
  const vencida = preactivada && diasParaVencer(op) < 0;
  const material = ev.tipo === "material" ? ev.raw : null;
  const visible = material ? ESTADO_MATERIAL[ev.estado] : op && ESTADO_OP_VISIBLE[ev.estado];
  const etiqueta = visible ? [visible.label, visible.tono] : ESTADO_ATENCION[ev.estado];
  const pendiente = !!op && ev.estado === "pendiente";
  const dias = pendiente ? diasOP(op) : 0;
  const atencion = ev.tipo === "cirugia" || ev.tipo === "internacion";
  const propio = NODO[ev.tipo] && !ev.deAdmision; // lo de Internaciones se corrige allá
  const historial = Object.values(ev.raw?.historial || {});

  const imprimir = (cara) => correr(() => imprimirIngreso(ingreso, cara), "", "No se pudo imprimir");
  const realizada = () => confirm("¿Marcar la cirugía como realizada?") && correr(() => cerrarCirugiaPami(dni, ev.raw.id, { usuario }), "Cirugía realizada.");
  // Si llegó material para esta cirugía, cancelar abre la devolución (con la tilde de cancelar marcada)
  const devolvible = ev.tipo === "cirugia" && !ev.deAdmision ? (ev.materiales || []).find(materialDevolvible) : null;
  const cancelarCx = () => {
    if (devolvible) return abrir({ tipo: "matDevolver", material: devolvible, cancelarCx: true });
    return confirm("¿Cancelar la cirugía? Queda en la línea de tiempo como cancelada.") && correr(() => cancelarCirugiaPami(dni, ev.raw.id, { usuario }), "Cirugía cancelada.");
  };
  const sinDevolver = () => confirm("¿Deshacer la devolución? El material vuelve a figurar como llegado; el pedido de retiro sigue en la línea de tiempo.") && correr(() => deshacerDevolucion(dni, material, { usuario }), "Devolución deshecha.");
  const egreso = () => confirm("¿Registrar el egreso con fecha de hoy?") && correr(() => cerrarInternacionPami(dni, ev.raw.id, { usuario }), "Egreso registrado.");
  const rechazar = () => confirm("¿Marcar la OP como rechazada por PAMI?") && correr(() => cambiarEstadoOP(dni, op.id, "rechazado", { usuario }), "OP rechazada.");
  const volverPendiente = (o = op) => confirm(`¿Volver la OP ${o.nroOP || "sin número"} a pendiente de activación? Se borra la fecha de activación.`)
    && correr(() => cambiarEstadoOP(dni, o.id, o.nroOP ? "cargado" : "solicitado", { usuario, nota: `Vuelve a pendiente (${estadoOP(o) === "preactivada" ? "preactivada" : "activada"} por error)` }), "La OP volvió a pendiente.");
  const volverPreactivada = (o) => confirm(`¿Volver la OP ${o.nroOP || "sin número"} a preactivada? Se borra la fecha de activación y vuelve a esperar la foja.`)
    && correr(() => cambiarEstadoOP(dni, o.id, "preactivado", { usuario, nota: "Vuelve a preactivada (activada por error)" }), "La OP volvió a preactivada.");
  const rechazarMat = () => confirm("¿Marcar el pedido de material como rechazado por PAMI?") && correr(() => rechazarMaterial(dni, material, { usuario }), "Material rechazado.");
  const matPendiente = () => confirm("¿Volver el pedido de material a sin autorizar?") && correr(() => materialAPendiente(dni, material, { usuario }), "El material quedó sin autorizar.");
  const quitarLlegada = () => confirm("¿Borrar esta llegada de material? Usalo solo si se cargó por error.") && correr(() => borrarLlegada(dni, ev.materialId, ev.raw.id, { usuario }), "Llegada borrada.");
  const borrar = () => {
    if (ev.deAdmision) {
      // Lo cargado en Internaciones vive en ingresos-pacientes: borrarlo lo quita de todos lados
      if (ev.tipo === "internacion" && ev.estado === "activa") {
        notify.warning("Ese paciente figura internado. Primero dale el egreso en Habitaciones y después eliminá la internación.");
        return;
      }
      return confirm(`¿Eliminar "${ev.titulo}" del ${fechaTexto(ev.fecha) || "sin fecha"}?\nSe borra también de Internaciones (no queda guardado en ningún lado). No se puede deshacer.`)
        && correr(() => remove(ref(db, `ingresos-pacientes/${ev.raw.id}`)), "Registro eliminado.", "No se pudo eliminar");
    }
    return confirm(`¿Eliminar "${ev.titulo}" de la línea de tiempo? No se puede deshacer.`)
      && correr(() => material ? borrarMaterial(dni, material.id) : remove(ref(db, `PAMI/pacientes/${dni}/${NODO[ev.tipo]}/${ev.raw.id}`)), "Registro eliminado.", "No se pudo eliminar");
  };
  const sePuedeBorrar = propio || (ev.deAdmision && atencion);

  return (
    <li className={`${s.evento} ${s[`ev_${ev.tipo}`] || ""} ${pendiente || vencida || ev.estado === "pendiente" ? s.ev_espera : ""}`}>
      <time className={s.evFecha} dateTime={ev.fecha || undefined}>{fechaTexto(ev.fecha) || "Sin fecha"}</time>
      <span className={s.evIcono} aria-hidden>{ICONO[ev.tipo]}</span>
      <div className={s.evCuerpo}>
        <div className={s.evCabeza}>
          <h3>{op?.nroOP ? <Copiar etiqueta="OP" valor={op.nroOP} /> : material?.nroSolicitud ? <Copiar etiqueta="Material QX" valor={material.nroSolicitud} /> : conNumero(ev.titulo, ev.nroCopia)}</h3>
          {etiqueta && <span className={`${s.etiqueta} ${s[etiqueta[1]]}`}>{etiqueta[0]}{dias > 0 && ` · hace ${diasTexto(dias)}`}{preactivada && ` · ${textoVencimiento(op).toLowerCase()}`}</span>}
          {ev.deAdmision && <span className={s.tenue}>cargado en Internaciones</span>}
          {sePuedeBorrar && <button type="button" className={`${s.btn} ${s.btnPeligro} ${s.evBorrar}`} onClick={borrar} title="Borrar este registro cargado por error">Eliminar</button>}
        </div>
        {ev.texto && <p className={s.evTexto}>{ev.texto}</p>}
        {op?.descripcion && op.diagnostico && <p className={s.tenue}>Diagnóstico: {op.diagnostico}</p>}
        {op && codigosOP(op).length > 0 && (
          <ul className={s.evCodigos}>
            {codigosOP(op).map((c, i) => <li key={i}><b>{c.codigo}</b> {c.descripcion}{Number(c.cantidad) > 1 && ` x${c.cantidad}`}</li>)}
          </ul>
        )}
        {op?.medicoSolicitante && <p className={s.tenue}>Solicitó: {op.medicoSolicitante}</p>}
        {ev.detalle && <p className={s.tenue}>{ev.detalle}</p>}
        {ev.egreso && <p className={s.tenue}>Egreso: {fechaTexto(ev.egreso)}</p>}
        {ev.total > 0 && <p className={s.tenue}>{formatCurrency(ev.total)}</p>}
        {op?.nroSolicitudMaterial && <p className={s.tenue}>Solicitud de material <Copiar etiqueta="N°" valor={op.nroSolicitudMaterial} /></p>}
        {ev.materiales?.map((m) => <p key={m.id} className={s.tenue}>Material QX {m.nroSolicitud ? <Copiar etiqueta="N°" valor={m.nroSolicitud} /> : "sin número"}: {ESTADO_MATERIAL[estadoMaterial(m)].label.toLowerCase()}</p>)}
        {(atencion || material) && ev.op && <p className={s.tenue}>OP {ev.op.nroOP ? <Copiar etiqueta="N°" valor={ev.op.nroOP} /> : "sin número"}: {ESTADO_OP_VISIBLE[estadoOP(ev.op)].label.toLowerCase()}</p>}
        {atencion && !ev.op && (
          <div className={s.sinOp}>
            Sin OP
            {puedeCargar && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "op", vinculo: ev.key })}>Pedir OP</button>}
          </div>
        )}

        {opActivacion && estadoOP(opActivacion) === "activada" && (

          <div className={s.evAcciones}>

            {!cerrado && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "cerrar" })}>Cerrar circuito (el paciente se fue)</button>}
            <button type="button" className={s.btn} onClick={() => abrir({ tipo: "activar", op: opActivacion })}>Cambiar fecha</button>

            {fechaPreactivacion(opActivacion) && <button type="button" className={s.btn} onClick={() => volverPreactivada(opActivacion)}>Volver a preactivada</button>}

            <button type="button" className={s.btn} onClick={() => volverPendiente(opActivacion)}>Volver a pendiente</button>

          </div>

        )}

        {opPreactivacion && (
          <div className={s.evAcciones}>
            <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "activar", op: opPreactivacion })}>Activar (foja subida)</button>
            <button type="button" className={s.btn} onClick={() => abrir({ tipo: "preactivar", op: opPreactivacion })}>Cambiar fecha</button>
          </div>
        )}

        {ev.tipo === "llegada" && (
          <div className={s.evAcciones}>
            <button type="button" className={s.btn} onClick={() => abrir({ tipo: "matLlegada", material: ev.material, llegada: ev.raw })}>Corregir</button>
            <button type="button" className={s.btn} onClick={quitarLlegada}>Borrar llegada</button>
            {ev.raw.completo && ev.material && <BotonMailCierre m={ev.material} abrir={abrir} />}
          </div>
        )}
        {ev.tipo === "matAutorizado" && (
          <div className={s.evAcciones}>
            <button type="button" className={s.btn} onClick={() => abrir({ tipo: "matAutorizar", material: ev.raw })}>Cambiar fecha</button>
          </div>
        )}

        {(propio || (atencion && ingreso)) && (
          <div className={s.evAcciones}>
            {material && <BotonesMaterial m={material} abrir={abrir} />}
            {material && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "material", material })}>{material.nroSolicitud ? "Corregir" : "Cargar N° / corregir"}</button>}
            {pendiente && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "preactivar", op })} title='En PAMI figura "Adjuntar FOJA": el médico puede operar dentro de los 30 días'>Preactivar (adjuntar foja)</button>}
            {pendiente && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "activar", op })}>Marcar activada</button>}
            {preactivada && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "activar", op })}>Activar (foja subida)</button>}
            {preactivada && <button type="button" className={s.btn} onClick={() => volverPendiente()}>Volver a pendiente</button>}
            {op && ev.estado === "activada" && <button type="button" className={s.btn} onClick={() => volverPendiente()}>Volver a pendiente</button>}
            {op && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "op", op })}>{op.nroOP ? "Corregir" : "Cargar N°"}</button>}
            {propio && ev.estado === "programada" && <button type="button" className={s.btn} onClick={realizada}>Marcar realizada</button>}
            {propio && ev.tipo === "cirugia" && ev.estado === "programada" && <button type="button" className={s.btn} onClick={cancelarCx}>{devolvible ? "Cancelar cirugía y devolver material" : "Cancelar cirugía"}</button>}
            {propio && ev.tipo === "cirugia" && <button type="button" className={s.btn} onClick={() => setCambiaFecha(true)}>Cambiar fecha</button>}
            {propio && ev.estado === "activa" && <button type="button" className={s.btn} onClick={egreso}>Dar egreso</button>}
            {atencion && ingreso && (
              <>
                <button type="button" className={s.btn} onClick={() => imprimir("frente")}>Imprimir frente</button>
                <button type="button" className={s.btn} onClick={() => imprimir("dorso")}>Imprimir dorso</button>
              </>
            )}
            {propio && (material || op || historial.length > 0) && (
              <details className={s.evMas}>
                <summary>Más</summary>
                <div>
                  {material && ["pendiente", "autorizado"].includes(ev.estado) && <button type="button" className={s.btn} onClick={rechazarMat}>Rechazado</button>}
                  {material && ["autorizado", "rechazado"].includes(ev.estado) && <button type="button" className={s.btn} onClick={matPendiente}>Volver a sin autorizar</button>}
                  {material && ev.estado === "devuelto" && <button type="button" className={s.btn} onClick={sinDevolver}>Deshacer devolución</button>}
                  {op && ev.estado !== "rechazada" && <button type="button" className={s.btn} onClick={rechazar}>Rechazada</button>}
                  {op && ev.estado === "rechazada" && <button type="button" className={s.btn} onClick={() => volverPendiente()}>Volver a pendiente</button>}
                  {historial.length > 0 && (
                    <ul className={s.evHistorial}>
                      {historial.map((h, i) => <li key={i}>{fechaTexto(Number(h?.fecha))} · {h?.nota || h?.estado}{h?.usuario && ` · ${h.usuario}`}</li>)}
                    </ul>
                  )}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
      {cambiaFecha && <FechaCirugiaDialogo dni={dni} cirugia={ev.raw} usuario={usuario} onCerrar={() => setCambiaFecha(false)} />}
    </li>
  );
}
