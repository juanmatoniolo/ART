"use client";
// Atajos desde "Mis anotaciones": las anotaciones de código CIE-10 / PAMI. Al tocar una se completan
// los campos del formulario (diagnóstico con el CIE-10, qué se pide con la cirugía o práctica y las
// observaciones, códigos PAMI, material y médico; después se pueden cambiar). También permite guardar
// lo escrito en la OP como anotación de código nueva.
import { useMemo, useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { coincide, datosAtajo, esAtajo, guardarAnotacion, ruta, terminos, textoBuscable } from "@/lib/pami/anotaciones";
import s from "./circuito.module.css";

/** Nombre corto del atajo: "K35.8 · Apendicitis aguda". */
export const nombreAtajo = (a) => (a.tipo === "codigo"
  ? [a.cie10, a.diagnostico || a.practica || a.codigoPami].filter(Boolean).join(" · ")
  : a.titulo || a.descripcion || a.material) || "Sin nombre";

let nomencladorPami = null; // se descarga una vez, al usar el primer atajo
async function leerNomenclador() {
  if (!nomencladorPami) nomencladorPami = fetch("/archivos/pami-nomenclador.json").then((r) => r.json()).then((j) => j.items || []).catch(() => { nomencladorPami = null; return []; });
  return nomencladorPami;
}

/** "K35.8 - Apendicitis aguda" -> { cie10: "K35.8", diagnostico: "Apendicitis aguda" } */
function separarDiagnostico(texto) {
  const m = /^\s*([A-Z]\d{2}(?:\.\d{1,2})?)\s*-\s*(.*)$/i.exec(String(texto || ""));
  return m ? { cie10: m[1].toUpperCase(), diagnostico: m[2] } : { cie10: "", diagnostico: String(texto || "").trim() };
}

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

  const usar = async (a) => {
    const nom = a.tipo === "codigo" && a.codigoPami ? await leerNomenclador() : [];
    onUsar(datosAtajo(a, nom));
    setUsado(a.id);
    notify.info(`Se completó con "${nombreAtajo(a)}". Revisá y cambiá lo que haga falta.`);
  };

  const guardar = singleFlight(`pami-atajo-${para}`, async () => {
    const datos = actual?.() || {};
    const dx = separarDiagnostico(datos.diagnostico);
    if (!dx.cie10 && !dx.diagnostico && !(datos.codigos || []).length) return notify.warning("Cargá el diagnóstico o un código PAMI antes de guardarlo como anotación.");
    setGuardando(true);
    try {
      await guardarAnotacion(uid, {
        tipo: "codigo", ...dx,
        codigoPami: (datos.codigos || []).map((c) => c.codigo).join(", "),
        practica: String(datos.descripcion || "").trim() || nombre.trim() || (datos.codigos || []).map((c) => c.descripcion).join(", "),
        material: datos.material, medico: datos.medico, etiquetas: nombre,
      });
      notify.success("Guardado en Mis anotaciones como código CIE-10 / PAMI.");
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
        <span className={s.tenue}>{atajos.length ? `Tus códigos CIE-10 / PAMI de Mis anotaciones: tocá uno y se completa${para === "op" ? " la OP" : " el material"}.` : "Todavía no tenés códigos CIE-10 / PAMI en Mis anotaciones: guardá este pedido abajo o cargalos allá."}</span>
      </div>
      {atajos.length > 6 && <input type="search" className={s.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar atajo" aria-label="Buscar atajo" />}
      {visibles.length > 0 && (
        <div className={s.atajosLista} role="group" aria-label="Atajos">
          {visibles.map((a) => (
            <button key={a.id} type="button" aria-pressed={usado === a.id} onClick={() => usar(a)} title={[a.codigoPami && `PAMI ${a.codigoPami}`, a.practica || a.descripcion, a.material && `Material: ${a.material}`].filter(Boolean).join(" · ")}>
              {nombreAtajo(a)}{para === "material" && a.material ? " · con material" : ""}
            </button>
          ))}
        </div>
      )}
      {actual && (
        <details className={s.atajosGuardar}>
          <summary>Guardar lo escrito en Mis anotaciones</summary>
          <div className={s.mailNuevo}>
            <input className={s.input} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Palabra clave para encontrarlo (ej.: rodilla)" aria-label="Palabra clave"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); guardar(); } }} />
            <button type="button" className={s.btn} onClick={guardar} disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
          </div>
        </details>
      )}
    </div>
  );
}
