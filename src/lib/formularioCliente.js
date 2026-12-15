// Pedidos del formulario único de internación desde el navegador (ver lib/formularioPaginas.js).
import { paginasPorTipo } from "./formularioPaginas";

/**
 * Dorso del formulario de un ingreso: misma cantidad de hojas que el frente.
 * `pages` (opcional) = las mismas hojas que se pidieron para el frente; si no, las del tipo.
 */
export async function pedirDorsoIngreso({ payload, tipoIngreso, pages, fileName = "DORSO.pdf" }) {
  const datos = { ...(payload || {}) };
  delete datos.documentacion; // no hace falta para el PDF y puede ser pesado
  const res = await fetch("/api/ingresos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      payload: datos,
      pages: Array.isArray(pages) && pages.length ? pages : paginasPorTipo(tipoIngreso || datos.tipoIngreso),
      cara: "dorso",
      fileName,
    }),
  });
  const ct = res.headers.get("content-type") || "";
  if (!res.ok || !ct.includes("application/pdf")) throw new Error(`No se pudo generar el dorso (${res.status})`);
  return res.blob();
}

/** Descarga un blob: URL con el nombre indicado. */
export function descargarUrl(url, nombre) {
  if (!url) return;
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre || "documento.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
