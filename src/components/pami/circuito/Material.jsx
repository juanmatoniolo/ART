"use client";
// Solicitud de material quirúrgico (va aparte de la OP): recuadro con el estado y ventanas de pedido,
// autorización y llegada. Los usan la ficha, el modal de línea de tiempo y la lista de PAMI.
import { useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { fechaTexto } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";
import {
  diasEntre, diasTexto, estadoMaterial, estadoOP, ESTADO_MATERIAL, ESTADO_OP_VISIBLE, fechaMaterial, hoyISO, llegadasMaterial, materialesDe, opsDe, textoOP,
} from "@/lib/pami/circuito";
import { autorizarMaterial, crearMaterial, editarLlegada, editarMaterial, registrarLlegada } from "@/lib/pami/material";
import { DESTINATARIO_CIERRE, RUTA_DESTINATARIOS_CIERRE, asuntoCierre, cuerpoCierre, faltanCierre, mailsCierre, registrarMailCierre } from "@/lib/pami/mailCierre";
import { linkGmail, linkMailto } from "@/lib/pami/reclamo";
import Dialogo, { Campo, Ventana } from "./Dialogo";
import Destinatarios, { useDestinatarios } from "./Destinatarios";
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
      {e !== "rechazado" && <BotonMailCierre m={m} abrir={abrir} />}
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

/** "📧 Mail de cierre" (o "Mail de cierre enviado el ..." si ya se registró). */
export function BotonMailCierre({ m, abrir }) {
  const ult = mailsCierre(m).at(-1);
  return (
    <button type="button" className={`${s.btn} ${ult ? "" : s.btnPrimario}`} onClick={() => abrir({ tipo: "matMail", material: m })}>
      {ult ? `📧 Mail de cierre enviado el ${fechaTexto(ult.at)}` : "📧 Mail de cierre"}
    </button>
  );
}

/** Mail de cierre de circuito a la droguería (por defecto pami@suizoargentina.com). */
function MailCierreDialogo({ dni, p, material: m, usuario, onCerrar }) {
  const dest = useDestinatarios(RUTA_DESTINATARIOS_CIERRE, DESTINATARIO_CIERRE);
  const { para } = dest;
  const [abierto, setAbierto] = useState(false);
  const paciente = { ...p, dni: p?.dni || dni };
  const asunto = asuntoCierre(paciente, m);
  const cuerpo = cuerpoCierre(paciente, m);
  const faltan = faltanCierre(paciente, m);
  const enviados = mailsCierre(m);
  const listo = para.length > 0;
  const abrirMail = (cliente) => {
    const url = (cliente === "gmail" ? linkGmail : linkMailto)({ para, asunto, cuerpo });
    if (cliente === "gmail") window.open(url, "_blank", "noopener,noreferrer");
    else window.location.assign(url);
    setAbierto(true);
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(`Para: ${para.join(", ")}\nAsunto: ${asunto}\n\n${cuerpo}`);
      notify.success("Texto del mail copiado.");
      setAbierto(true);
    } catch {
      notify.error("No se pudo copiar. Seleccioná el texto de la vista previa y copialo a mano.");
    }
  };
  const confirmar = singleFlight("pami-mail-cierre", async () => {
    try {
      await registrarMailCierre(dni, m, { usuario, destinatarios: para });
      notify.success("Mail de cierre registrado. Queda en la línea de tiempo.");
      onCerrar();
    } catch (e) {
      notify.error("No se pudo registrar el mail: " + e.message);
    }
  });
  return (
    <Ventana titulo="Mail de cierre de circuito" ancho onCerrar={onCerrar}
      subtitulo={<p className={s.tenue}>Material QX {m.nroSolicitud ? `N° ${m.nroSolicitud}` : "sin número"} · {m.descripcion}</p>}>
      <div className={s.reclamo}>
        {faltan.length > 0 && <p className={`${s.cartel} ${s.espera}`}>Falta {faltan.join(", ")}: completalo en la ficha (o el N° con {"\"Corregir\""} en el material) antes de mandar el mail.</p>}
        {enviados.length > 0 && <p className={`${s.cartel} ${s.info}`}>Ya se registró {enviados.length === 1 ? "un mail de cierre" : `${enviados.length} mails de cierre`}; el último el {fechaTexto(enviados.at(-1).at)} a {enviados.at(-1).a || "-"}.</p>}
        <section className={s.reclamoPaso}>
          <h2 className={s.reclamoTitulo}><span>1</span> Para</h2>
          <Destinatarios d={dest} ayuda="Los destinatarios quedan guardados para el próximo mail de cierre." />
        </section>
        <section className={s.reclamoPaso}>
          <h2 className={s.reclamoTitulo}><span>2</span> Enviar</h2>
          <p className={s.reclamoAsunto}><b>Asunto:</b> {asunto}</p>
          <pre className={s.reclamoTexto}>{cuerpo}</pre>
          <p className={s.cartel}>Si hay que mandar documentación, adjuntala en el mail que se abre (el navegador no puede adjuntar archivos solo).</p>
          <div className={s.reclamoAcciones}>
            <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => abrirMail("gmail")} disabled={!listo}>Abrir en Gmail</button>
            <button type="button" className={s.btn} onClick={() => abrirMail("pc")} disabled={!listo}>Abrir en el correo de la PC</button>
            <button type="button" className={s.btn} onClick={copiar} disabled={!listo}>Copiar texto</button>
          </div>
          <div className={`${s.reclamoConfirmar} ${abierto ? s.reclamoConfirmarActivo : ""}`}>
            <span>{abierto ? "¿Ya lo enviaste? Registralo para que quede en la línea de tiempo." : "Después de enviarlo, registralo acá."}</span>
            <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={confirmar}>Registrar mail enviado</button>
          </div>
        </section>
      </div>
    </Ventana>
  );
}

const VENTANAS = { material: PedidoDialogo, matAutorizar: AutorizarDialogo, matLlegada: LlegadaDialogo, matMail: MailCierreDialogo };
export const esDialogoMaterial = (d) => !!VENTANAS[d?.tipo];

/** Abre la ventana que corresponda a dialogo = { tipo: "material" | "matAutorizar" | "matLlegada", material }. */
export function MaterialDialogos({ dialogo, ...props }) {
  const V = VENTANAS[dialogo?.tipo];
  return V ? <V {...props} material={dialogo.material} llegada={dialogo.llegada} /> : null;
}
