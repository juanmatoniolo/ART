"use client";
// Fecha de la cirugía en un solo campo (calendario del navegador) con atajos Hoy / Ayer.
// Guarda día, mes (nombre, como siempre en fojaqx) y año por separado.
import s from "./FechaCirugia.module.css";

export const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const p2 = (n) => String(n).padStart(2, "0");

/** { dia, mes, anio } -> "2026-12-21" (vacío si falta algo). Acepta el mes como nombre o número. */
export function isoDeFecha({ dia, mes, anio }) {
  const d = parseInt(dia, 10);
  const y = parseInt(anio, 10);
  let m = parseInt(mes, 10);
  if (!m) {
    const t = String(mes || "").toLowerCase().slice(0, 3);
    m = MESES.findIndex((x) => x.toLowerCase().startsWith(t)) + 1;
  }
  if (!d || !m || !y || y < 1900) return "";
  return `${y}-${p2(m)}-${p2(d)}`;
}

export function fechaDeIso(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return { dia: "", mes: "", anio: "" };
  return { dia: String(d), mes: MESES[m - 1], anio: String(y) };
}

const isoLocal = (dt) => `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** value: { dia, mes, anio }; onChange recibe { dia, mes, anio }. */
export default function FechaCirugia({ value, onChange, inputClassName = "", id }) {
  const iso = isoDeFecha(value || {});
  const ahora = new Date();
  const hoy = isoLocal(ahora);
  const ayer = isoLocal(new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - 1));
  const elegir = (v) => onChange(fechaDeIso(v));
  const dt = iso ? new Date(`${iso}T12:00:00`) : null;
  return (
    <div className={s.fecha}>
      <input id={id} type="date" className={inputClassName} value={iso} max={hoy} onChange={(e) => elegir(e.target.value)} aria-label="Fecha de la cirugía" />
      <div className={s.atajos}>
        <button type="button" aria-pressed={iso === hoy} onClick={() => elegir(hoy)}>Hoy</button>
        <button type="button" aria-pressed={iso === ayer} onClick={() => elegir(ayer)}>Ayer</button>
      </div>
      {dt && <span className={s.texto}>{DIAS[dt.getDay()]} {dt.getDate()} de {MESES[dt.getMonth()].toLowerCase()} de {dt.getFullYear()}</span>}
    </div>
  );
}
