"use client";
// Lista de destinatarios de mail guardada en la base (se agregan o quitan y quedan para la próxima vez).
// La usan el reclamo de OP pendientes y el mail de cierre de material.
import { useMemo, useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useLiveNode } from "@/lib/dbCache";
import { guardarDestinatarios, leerEmails } from "@/lib/pami/reclamo";
import s from "./circuito.module.css";

/** Devuelve { para, loaded, ... } para pasarle a <Destinatarios />. */
export function useDestinatarios(ruta, porDefecto) {
  const { data, loaded } = useLiveNode(ruta);
  const para = useMemo(() => (Array.isArray(data) && data.length ? data.filter(Boolean) : data ? Object.values(data) : [porDefecto]), [data, porDefecto]);
  const guardar = singleFlight(`dest:${ruta}`, async (lista) => {
    try {
      await guardarDestinatarios(lista, ruta);
    } catch (e) {
      notify.error("No se pudieron guardar los destinatarios: " + e.message);
    }
  });
  return { para, loaded, guardar };
}

export default function Destinatarios({ d, ayuda = "Los destinatarios quedan guardados para la próxima vez." }) {
  const { para, loaded, guardar } = d;
  const [nuevo, setNuevo] = useState("");
  const agregar = () => {
    const { validos, invalidos } = leerEmails(nuevo);
    if (invalidos.length) return notify.warning(`Revisá el mail: ${invalidos.join(", ")}`);
    if (!validos.length) return;
    guardar([...new Set([...para, ...validos])]);
    setNuevo("");
  };
  const quitar = (mail) => {
    if (para.length === 1) return notify.warning("Tiene que quedar al menos un destinatario.");
    guardar(para.filter((x) => x !== mail));
  };
  return (
    <>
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
      <p className={s.tenue}>{ayuda}</p>
    </>
  );
}
