// Reclamo de OP pendientes a PAMI por mail (pedido 2026-12-18).
// Destinatarios guardados en PAMI/config/reclamo/destinatarios (lista). Cada reclamo enviado queda
// en la OP: PAMI/pacientes/{dni}/ops/{opId}/reclamos/{push} = { at, por, a } (sale en la línea de tiempo).
// El navegador no puede adjuntar archivos a un mail: se descarga el Excel y se adjunta a mano.
import { ref, push, set, update } from "firebase/database";
import { db } from "@/lib/firebase";
import { COLUMNAS_RECLAMO, hoyISO } from "./circuito";

export const DESTINATARIO_PAMI = "ccoulleri@pami.org.ar";
export const RUTA_DESTINATARIOS = "PAMI/config/reclamo/destinatarios";
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Separa lo escrito (comas, punto y coma o espacios) y devuelve { validos, invalidos } en minúsculas. */
export function leerEmails(texto) {
  const partes = String(texto || "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  return { validos: partes.filter((x) => EMAIL.test(x)), invalidos: partes.filter((x) => !EMAIL.test(x)) };
}

export const guardarDestinatarios = (lista, ruta = RUTA_DESTINATARIOS) => set(ref(db, ruta), lista.length ? lista : null);

/** Deja el reclamo registrado en cada OP (una sola escritura). */
export function registrarReclamo(filas, { usuario = "sistema", destinatarios = [] } = {}) {
  const at = Date.now();
  const a = destinatarios.join(", ");
  const cambios = {};
  for (const f of filas) {
    const id = push(ref(db, `PAMI/pacientes/${f.dni}/ops/${f.opId}/reclamos`)).key;
    cambios[`PAMI/pacientes/${f.dni}/ops/${f.opId}/reclamos/${id}`] = { at, por: usuario, a };
  }
  return update(ref(db), cambios);
}

export const asuntoReclamo = (n) => `Reclamo de ${n === 1 ? "OP pendiente" : `${n} OP pendientes`} de activación - Clínica de la Unión - ${hoyISO().split("-").reverse().join("/")}`;

export const linkGmail = ({ para, asunto, cuerpo }) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(para.join(","))}&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;

export const linkMailto = ({ para, asunto, cuerpo }) =>
  `mailto:${para.map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;

/** Excel con las 10 columnas del reclamo. */
export async function descargarExcelReclamo(filas) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet([COLUMNAS_RECLAMO, ...filas.map((f) => f.valores.map((v, i) => (i === 6 && v !== "" ? Number(v) : v)))]);
  ws["!cols"] = COLUMNAS_RECLAMO.map((t) => ({ wch: ["Qué se pidió", "Códigos", "Diagnóstico"].includes(t) ? 40 : Math.max(12, t.length + 2) }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: filas.length, c: COLUMNAS_RECLAMO.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "OP pendientes");
  XLSX.writeFile(wb, `PAMI_RECLAMO_OP_${hoyISO()}.xlsx`);
}
