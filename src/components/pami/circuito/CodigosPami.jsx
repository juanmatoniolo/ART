"use client";
// Códigos del nomenclador PAMI de un pedido (buscar y agregar, con cantidad). Lo usan la OP y los atajos.
import { useState } from "react";
import { notify } from "@/lib/notify";
import s from "./circuito.module.css";

const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function CodigosPami({ codigos, onChange }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState("");
  const cargar = (e) => {
    if (!e.currentTarget.open || items) return;
    fetch("/archivos/pami-nomenclador.json").then((r) => r.json()).then((j) => setItems(j.items || [])).catch(() => notify.error("No se pudo leer el nomenclador de PAMI."));
  };
  const t = sinTildes(q).trim();
  const soloCod = t.replace(/[.\s]/g, "");
  const palabras = t.split(/\s+/);
  const hallados = t.length < 2 ? [] : (items || []).filter((i) =>
    String(i.codigo).replace(/\./g, "").startsWith(soloCod) || palabras.every((p) => sinTildes(i.descripcion).includes(p))).slice(0, 10);
  const agregar = (i) => {
    if (!codigos.some((c) => c.codigo === i.codigo)) onChange([...codigos, { codigo: i.codigo, descripcion: i.descripcion, cantidad: 1 }]);
    setQ("");
  };
  return (
    <details className={`${s.plegable} ${s.ancho}`} onToggle={cargar}>
      <summary>Códigos del nomenclador PAMI {codigos.length > 0 && <b>({codigos.length})</b>} <small>opcional</small></summary>
      <input className={s.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={items ? "Código o palabras de la descripción" : "Cargando nomenclador…"} aria-label="Buscar código del nomenclador"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (hallados[0]) agregar(hallados[0]); } }} />
      {hallados.length > 0 && <ul className={s.sugerencias}>{hallados.map((i, n) => <li key={`${i.codigo}-${n}`}><button type="button" onClick={() => agregar(i)}><b>{i.codigo}</b> {i.descripcion}</button></li>)}</ul>}
      <ul className={s.codigos}>
        {codigos.map((c) => (
          <li key={c.codigo}>
            <span><b>{c.codigo}</b> {c.descripcion}</span>
            <input className={s.input} inputMode="numeric" aria-label={`Cantidad de ${c.codigo}`} value={c.cantidad ?? 1} onChange={(e) => onChange(codigos.map((x) => (x === c ? { ...x, cantidad: e.target.value.replace(/\D/g, "") } : x)))} />
            <button type="button" className={s.btn} aria-label={`Quitar ${c.codigo}`} onClick={() => onChange(codigos.filter((x) => x !== c))}>✕</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
