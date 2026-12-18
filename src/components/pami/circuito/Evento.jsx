"use client";
// Un renglón de la línea de tiempo PAMI (ver lineaDeTiempo en lib/pami/circuito.js).
import { db } from "@/lib/firebase";
import { ref, remove } from "firebase/database";
import { fechaTexto } from "@/lib/fechas";
import { cambiarEstadoOP } from "@/lib/pami/op";
import { cerrarInternacionPami } from "@/lib/pami/internaciones";
import { cerrarCirugiaPami } from "@/lib/pami/cirugias";
import { codigosOP, diasOP, diasTexto, estadoOP, ESTADO_OP_VISIBLE } from "@/lib/pami/circuito";
import { imprimirIngreso } from "@/lib/pami/imprimir";
import { formatCurrency } from "@/app/farmacia/utils/farmacia";
import Copiar from "./Copiar";
import s from "./circuito.module.css";

const ICONO = { op: "📄", activacion: "✅", reclamo: "📧", cirugia: "🔪", internacion: "🏥", nota: "📝", presupuesto: "🛒", circuito: "🔒", oncoplan: "🎗️", alta: "👤" };
const ESTADO_ATENCION = { programada: ["Programada", "info"], realizada: ["Realizada", "ok"], activa: ["Internado", "info"], cerrada: ["Con egreso", "neutro"] };
const NODO = { op: "ops", cirugia: "cirugias", internacion: "internaciones", nota: "notas" };

export default function Evento({ ev, dni, usuario, ingreso, puedeCargar, abrir, correr }) {
  const op = ev.tipo === "op" ? ev.raw : null;
  const opActivacion = ev.tipo === "activacion" ? ev.raw : null;
  const visible = op && ESTADO_OP_VISIBLE[ev.estado];
  const etiqueta = visible ? [visible.label, visible.tono] : ESTADO_ATENCION[ev.estado];
  const pendiente = !!op && ev.estado === "pendiente";
  const dias = pendiente ? diasOP(op) : 0;
  const atencion = ev.tipo === "cirugia" || ev.tipo === "internacion";
  const propio = NODO[ev.tipo] && !ev.deAdmision; // lo de Internaciones se corrige allá
  const historial = Object.values(ev.raw?.historial || {});

  const imprimir = (cara) => correr(() => imprimirIngreso(ingreso, cara), "", "No se pudo imprimir");
  const realizada = () => confirm("¿Marcar la cirugía como realizada?") && correr(() => cerrarCirugiaPami(dni, ev.raw.id, { usuario }), "Cirugía realizada.");
  const egreso = () => confirm("¿Registrar el egreso con fecha de hoy?") && correr(() => cerrarInternacionPami(dni, ev.raw.id, { usuario }), "Egreso registrado.");
  const rechazar = () => confirm("¿Marcar la OP como rechazada por PAMI?") && correr(() => cambiarEstadoOP(dni, op.id, "rechazado", { usuario }), "OP rechazada.");
  const volverPendiente = (o = op) => confirm(`¿Volver la OP ${o.nroOP || "sin número"} a pendiente de activación? Se borra la fecha de activación.`)
    && correr(() => cambiarEstadoOP(dni, o.id, o.nroOP ? "cargado" : "solicitado", { usuario, nota: "Vuelve a pendiente (activada por error)" }), "La OP volvió a pendiente.");
  const borrar = () => confirm(`¿Eliminar "${ev.titulo}" de la línea de tiempo? No se puede deshacer.`)
    && correr(() => remove(ref(db, `PAMI/pacientes/${dni}/${NODO[ev.tipo]}/${ev.raw.id}`)), "Registro eliminado.", "No se pudo eliminar");

  return (
    <li className={`${s.evento} ${s[`ev_${ev.tipo}`] || ""} ${pendiente ? s.ev_espera : ""}`}>
      <time className={s.evFecha} dateTime={ev.fecha || undefined}>{fechaTexto(ev.fecha) || "Sin fecha"}</time>
      <span className={s.evIcono} aria-hidden>{ICONO[ev.tipo]}</span>
      <div className={s.evCuerpo}>
        <div className={s.evCabeza}>
          <h3>{op?.nroOP ? <Copiar etiqueta="OP" valor={op.nroOP} /> : ev.titulo}</h3>
          {etiqueta && <span className={`${s.etiqueta} ${s[etiqueta[1]]}`}>{etiqueta[0]}{dias > 0 && ` · hace ${diasTexto(dias)}`}</span>}
          {ev.deAdmision && <span className={s.tenue}>cargado en Internaciones</span>}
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
        {atencion && ev.op && <p className={s.tenue}>OP {ev.op.nroOP || "sin número"}: {ESTADO_OP_VISIBLE[estadoOP(ev.op)].label.toLowerCase()}</p>}
        {atencion && !ev.op && (
          <div className={s.sinOp}>
            Sin OP
            {puedeCargar && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "op", vinculo: ev.key })}>Pedir OP</button>}
          </div>
        )}

        {opActivacion && estadoOP(opActivacion) === "activada" && (

          <div className={s.evAcciones}>

            <button type="button" className={s.btn} onClick={() => volverPendiente(opActivacion)}>Volver a pendiente</button>

          </div>

        )}

        {(propio || (atencion && ingreso)) && (
          <div className={s.evAcciones}>
            {pendiente && <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={() => abrir({ tipo: "activar", op })}>Marcar activada</button>}
            {op && ev.estado === "activada" && <button type="button" className={s.btn} onClick={() => volverPendiente()}>Volver a pendiente</button>}
            {op && <button type="button" className={s.btn} onClick={() => abrir({ tipo: "op", op })}>{op.nroOP ? "Corregir" : "Cargar N°"}</button>}
            {propio && ev.estado === "programada" && <button type="button" className={s.btn} onClick={realizada}>Marcar realizada</button>}
            {propio && ev.estado === "activa" && <button type="button" className={s.btn} onClick={egreso}>Dar egreso</button>}
            {atencion && ingreso && (
              <>
                <button type="button" className={s.btn} onClick={() => imprimir("frente")}>Imprimir frente</button>
                <button type="button" className={s.btn} onClick={() => imprimir("dorso")}>Imprimir dorso</button>
              </>
            )}
            {propio && (
              <details className={s.evMas}>
                <summary>Más</summary>
                <div>
                  {op && ev.estado !== "rechazada" && <button type="button" className={s.btn} onClick={rechazar}>Rechazada</button>}
                  {op && ev.estado === "rechazada" && <button type="button" className={s.btn} onClick={() => volverPendiente()}>Volver a pendiente</button>}
                  <button type="button" className={`${s.btn} ${s.btnPeligro}`} onClick={borrar}>Eliminar</button>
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
    </li>
  );
}
