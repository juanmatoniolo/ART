"use client";
// Tablas sin scroll horizontal en toda la app (pedido del usuario: "toda la app full responsive").
// Marca cada <table> con data-rt-auto y pone en cada celda data-label = texto del encabezado de su
// columna. En pantallas angostas globals.css (sección "Tablas automáticas") apila cada fila como
// tarjeta "COLUMNA  valor". Se usan atributos (no clases) para que React no los borre al re-renderizar.
// Excluir una tabla: <table data-no-stack> (o dentro de un elemento con data-no-stack).
// Las tablas con .rt-stack ya tienen su diseño propio y no se tocan.
import { useEffect } from "react";

const SELECTOR = "table:not(.rt-stack):not([data-no-stack])";

function encabezados(table) {
  const fila = table.tHead?.rows?.[table.tHead.rows.length - 1];
  if (!fila) return null;
  const textos = [];
  for (const th of fila.cells) {
    const t = (th.getAttribute("aria-label") || th.textContent || "").replace(/\s+/g, " ").trim();
    for (let k = 0; k < (th.colSpan || 1); k++) textos.push(t);
  }
  return textos;
}

function prepararTabla(table) {
  if (table.closest("[data-no-stack]")) return;
  let maxCols = 0;
  for (const tb of table.tBodies) for (const tr of tb.rows) maxCols = Math.max(maxCols, tr.cells.length);
  // Tablas de 1 o 2 columnas ya entran en cualquier pantalla
  if (maxCols <= 2) return;
  if (!table.hasAttribute("data-rt-auto")) table.setAttribute("data-rt-auto", "");
  const heads = encabezados(table);
  if (!heads) return;
  for (const tb of table.tBodies) {
    for (const tr of tb.rows) {
      let col = 0;
      for (const td of tr.cells) {
        if (!td.hasAttribute("data-label") && heads[col]) td.setAttribute("data-label", heads[col]);
        col += td.colSpan || 1;
      }
    }
  }
}

export default function TablasResponsivas() {
  useEffect(() => {
    let pendiente = 0;
    const revisar = () => {
      pendiente = 0;
      document.querySelectorAll(SELECTOR).forEach(prepararTabla);
    };
    const programar = () => {
      if (!pendiente) pendiente = requestAnimationFrame(revisar);
    };
    revisar();
    const obs = new MutationObserver(programar);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => {
      obs.disconnect();
      if (pendiente) cancelAnimationFrame(pendiente);
    };
  }, []);
  return null;
}
