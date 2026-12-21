"use client";
// Atajos de pedidos guardados en "Mis anotaciones" (tipo "op" o "material"): al tocar uno se
// completan los campos del formulario (después se pueden cambiar). También permite guardar lo
// escrito como atajo nuevo para la próxima vez.
import { useMemo, useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { coincide, esAtajo, guardarAnotacion, ruta, terminos, textoBuscable } from "@/lib/pami/anotaciones";
import s from "./circuito.module.css";

/** Nombre corto del atajo. */
export const nombreAtajo = (a) => a.titulo || a.descripcion || a.material || "Sin nombre";

/**
 * para: "op" | "material". onUsar(atajo) completa el formulario.
 * actual(): datos escritos para guardarlos como atajo ({ descripcion, diagnostico, medico, codigos, material }).
 */
export default function Atajos({ para, onUsar, actual }) {
  const { usuario } = useSession();
  const uid = usuario?.uid || "";
  const { data } = useLiveNode(uid ? ruta(uid) : null);
  const [q, setQ] = useState("");
  const [usado, setUsado] = useState("");
  const [nombre, setNombre] = useState("");
  const [guardando, setGuardando] = useState(false);

  const atajos = useMemo(() => Object.entries(data || {}).map(([id, a]) => ({ ...a, id })).filter((a) => esAtajo(a, para))
    .sort((a, b) => (b.fijada ? 1 : 0) - (a.fijada ? 1 : 0) || nombreAtajo(a).localeCompare(nombreAtajo(b))), [data, para]);
  const terms = terminos(q);
  const visibles = terms.length ? atajos.filter((a) => coincide(textoBuscable(a), terms)) : atajos;

  const usar = (a) => {
    onUsar(a);
    setUsado(a.id);
    notify.info(`Se completó con "${nombreAtajo(a)}". Revisá y cambiá lo que haga falta.`);
  };

  const guardar = singleFlight(`pami-atajo-${para}`, async () => {
    const datos = actual?.() || {};
    if (!nombre.trim()) return notify.warning("Poné un nombre para el atajo (ej.: Artroscopia de rodilla).");
    if (!String(datos.descripcion || datos.material || "").trim()) return notify.warning(para === "op" ? "Escribí qué se pidió antes de guardarlo como atajo." : "Escribí qué material se pidió antes de guardarlo como atajo.");
    setGuardando(true);
    try {
      await guardarAnotacion(uid, { ...datos, tipo: para, titulo: nombre });
      notify.success("Atajo guardado en Mis anotaciones.");
      setNombre("");
    } catch (e) {
      notify.error("No se pudo guardar el atajo: " + e.message);
    } finally {
      setGuardando(false);
    }
  });

  if (!uid) return null;
  return (
    <div className={`${s.atajos} ${s.ancho}`}>
      <div className={s.atajosCabeza}>
        <strong>⚡ Atajos</strong>
        <span className={s.tenue}>{atajos.length ? "Tocá uno para completar el formulario." : `Todavía no tenés atajos de ${para === "op" ? "OP" : "material"}: guardá este pedido abajo o cargalos en Mis anotaciones.`}</span>
      </div>
      {atajos.length > 6 && <input type="search" className={s.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar atajo" aria-label="Buscar atajo" />}
      {visibles.length > 0 && (
        <div className={s.atajosLista} role="group" aria-label="Atajos">
          {visibles.map((a) => (
            <button key={a.id} type="button" aria-pressed={usado === a.id} onClick={() => usar(a)} title={[a.descripcion, a.diagnostico, a.material].filter(Boolean).join(" · ")}>
              {nombreAtajo(a)}{para === "material" && a.tipo === "op" ? " (de OP)" : ""}
            </button>
          ))}
        </div>
      )}
      {actual && (
        <details className={s.atajosGuardar}>
          <summary>Guardar lo escrito como atajo</summary>
          <div className={s.mailNuevo}>
            <input className={s.input} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre del atajo (ej.: Artroscopia de rodilla)" aria-label="Nombre del atajo"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); guardar(); } }} />
            <button type="button" className={s.btn} onClick={guardar} disabled={guardando}>{guardando ? "Guardando…" : "Guardar atajo"}</button>
          </div>
        </details>
      )}
    </div>
  );
}
