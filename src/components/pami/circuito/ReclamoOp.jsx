"use client";
// Reclamo de OP pendientes a PAMI (pedido 2026-12-18). Se elige qué OP van, a quién (guardado para
// la próxima vez; por defecto ccoulleri@pami.org.ar), se descarga el Excel con las 10 columnas y se
// abre el mail armado en Gmail o en el programa de correo. Al confirmar el envío queda en cada OP.
import { useMemo, useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useLiveNode } from "@/lib/dbCache";
import { fechaTexto } from "@/lib/fechas";
import { COLUMNAS_RECLAMO, opsParaReclamo, textoReclamo } from "@/lib/pami/circuito";
import {
  DESTINATARIO_PAMI, RUTA_DESTINATARIOS, asuntoReclamo, descargarExcelReclamo, guardarDestinatarios,
  leerEmails, linkGmail, linkMailto, registrarReclamo,
} from "@/lib/pami/reclamo";
import { Ventana } from "./Dialogo";
import s from "./circuito.module.css";

export default function ReclamoOp({ pacientes, usuario, onCerrar }) {
  const filas = useMemo(() => opsParaReclamo(pacientes), [pacientes]);
  const [fuera, setFuera] = useState(() => new Set()); // OP que se sacaron del reclamo
  const { data: guardados, loaded } = useLiveNode(RUTA_DESTINATARIOS);
  const para = useMemo(() => (Array.isArray(guardados) && guardados.length ? guardados : guardados ? Object.values(guardados) : [DESTINATARIO_PAMI]), [guardados]);
  const [nuevo, setNuevo] = useState("");
  const [abierto, setAbierto] = useState(false); // ya se abrió el mail: falta confirmar que se envió

  const elegidas = filas.filter((f) => !fuera.has(f.id));
  const asunto = asuntoReclamo(elegidas.length);
  const cuerpo = textoReclamo(elegidas);

  const cambiarPara = singleFlight("pami-reclamo-para", async (lista) => {
    try {
      await guardarDestinatarios(lista);
    } catch (e) {
      notify.error("No se pudieron guardar los destinatarios: " + e.message);
    }
  });
  const agregar = () => {
    const { validos, invalidos } = leerEmails(nuevo);
    if (invalidos.length) return notify.warning(`Revisá el mail: ${invalidos.join(", ")}`);
    if (!validos.length) return;
    cambiarPara([...new Set([...para, ...validos])]);
    setNuevo("");
  };
  const quitar = (mail) => {
    if (para.length === 1) return notify.warning("Tiene que quedar al menos un destinatario.");
    cambiarPara(para.filter((x) => x !== mail));
  };
  const alternar = (id) => setFuera((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const listo = elegidas.length > 0 && para.length > 0;
  const excel = singleFlight("pami-reclamo-excel", async () => {
    try {
      await descargarExcelReclamo(elegidas);
    } catch (e) {
      notify.error("No se pudo generar el Excel: " + e.message);
    }
  });
  const abrirMail = (cliente) => {
    const url = (cliente === "gmail" ? linkGmail : linkMailto)({ para, asunto, cuerpo });
    if (cliente === "gmail") window.open(url, "_blank", "noopener,noreferrer");
    else window.location.assign(url);
    setAbierto(true);
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(`Para: ${para.join(", ")}\nAsunto: ${asunto}\n\n${cuerpo}`);
      notify.success("Texto del reclamo copiado.");
      setAbierto(true);
    } catch {
      notify.error("No se pudo copiar. Seleccioná el texto de la vista previa y copialo a mano.");
    }
  };
  const confirmar = singleFlight("pami-reclamo-registrar", async () => {
    try {
      await registrarReclamo(elegidas, { usuario, destinatarios: para });
      notify.success(`Reclamo registrado en ${elegidas.length} ${elegidas.length === 1 ? "OP" : "OP"}. Queda en la línea de tiempo de cada paciente.`);
      onCerrar();
    } catch (e) {
      notify.error("No se pudo registrar el reclamo: " + e.message);
    }
  });

  return (
    <Ventana titulo="Reclamar OP pendientes" ancho onCerrar={onCerrar}
      subtitulo={<p className={s.tenue}>{filas.length ? `${elegidas.length} de ${filas.length} OP pendientes de activación en el reclamo` : "No hay OP pendientes de activación."}</p>}>
      {filas.length > 0 && (
        <div className={s.reclamo}>
          <section className={s.reclamoPaso}>
            <h2 className={s.reclamoTitulo}><span>1</span> Para</h2>
            <ul className={s.mails} aria-label="Destinatarios">
              {!loaded ? <li className={s.tenue}>Cargando…</li> : para.map((m) => (
                <li key={m} className={s.mail}>{m}
                  <button type="button" onClick={() => quitar(m)} aria-label={`Quitar ${m}`} title="Quitar">✕</button>
                </li>
              ))}
            </ul>
            <div className={s.mailNuevo}>
              <input type="email" className={s.input} value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Agregar otro mail"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); agregar(); } }} aria-label="Agregar destinatario" />
              <button type="button" className={s.btn} onClick={agregar} disabled={!nuevo.trim()}>Agregar</button>
            </div>
            <p className={s.tenue}>Los destinatarios quedan guardados para el próximo reclamo.</p>
          </section>

          <section className={s.reclamoPaso}>
            <h2 className={s.reclamoTitulo}><span>2</span> OP que se reclaman</h2>
            <ol className={s.reclamoLista}>
              {filas.map((f) => {
                const ult = f.reclamos[f.reclamos.length - 1];
                return (
                  <li key={f.id} className={`${s.reclamoOp} ${fuera.has(f.id) ? s.reclamoFuera : ""}`}>
                    <label className={s.reclamoCabeza}>
                      <input type="checkbox" checked={!fuera.has(f.id)} onChange={() => alternar(f.id)} />
                      <b>{[f.valores[0], f.valores[1]].filter(Boolean).join(" ")}</b>
                      <span className={`${s.etiqueta} ${s.espera}`}>{f.valores[6] !== "" ? `hace ${f.valores[6]} ${f.valores[6] === "1" ? "día" : "días"}` : "sin fecha"}</span>
                      {ult && <span className={`${s.etiqueta} ${s.info}`}>Reclamada {f.reclamos.length === 1 ? "1 vez" : `${f.reclamos.length} veces`} · última {fechaTexto(ult.at)}</span>}
                    </label>
                    <dl className={s.reclamoDatos}>
                      {f.valores.map((v, i) => (i < 2 || i === 6 || (i >= 7 && !v) ? null : (
                        <div key={i} className={i >= 7 ? s.reclamoLargo : ""}><dt>{COLUMNAS_RECLAMO[i]}</dt><dd>{v || "-"}</dd></div>
                      )))}
                    </dl>
                  </li>
                );
              })}
            </ol>
          </section>

          <section className={s.reclamoPaso}>
            <h2 className={s.reclamoTitulo}><span>3</span> Enviar</h2>
            <p className={s.reclamoAsunto}><b>Asunto:</b> {asunto}</p>
            <details className={s.plegable}>
              <summary>Ver el texto del mail</summary>
              <pre className={s.reclamoTexto}>{cuerpo}</pre>
            </details>
            <p className={s.cartel}>El navegador no puede adjuntar archivos solo: primero descargá el Excel y después adjuntalo en el mail que se abre.</p>
            <div className={s.reclamoAcciones}>
              <button type="button" className={s.btn} onClick={excel} disabled={!elegidas.length}>1. Descargar Excel</button>
              <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => abrirMail("gmail")} disabled={!listo}>2. Abrir en Gmail</button>
              <button type="button" className={s.btn} onClick={() => abrirMail("pc")} disabled={!listo}>Abrir en el correo de la PC</button>
              <button type="button" className={s.btn} onClick={copiar} disabled={!listo}>Copiar texto</button>
            </div>
            <div className={`${s.reclamoConfirmar} ${abierto ? s.reclamoConfirmarActivo : ""}`}>
              <span>{abierto ? "¿Ya lo enviaste? Registralo para que quede en la línea de tiempo de cada paciente." : "Después de enviarlo, registralo acá."}</span>
              <button type="button" className={`${s.btn} ${s.btnOk}`} onClick={confirmar} disabled={!elegidas.length}>3. Registrar reclamo enviado</button>
            </div>
          </section>
        </div>
      )}
    </Ventana>
  );
}
