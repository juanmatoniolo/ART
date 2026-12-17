// Excel con las OP pendientes de activación: todos los datos del paciente y la fecha de solicitud.
// Los números de HC salen de la base de historias clínicas (no de la ficha, que puede estar vieja).
import { getShared } from "@/lib/dbCache";
import { dniCanon } from "@/lib/dni";
import { COLUMNAS_EXCEL, filasPendientes, hoyISO } from "./circuito";

async function mapaHC(path, numero, dni) {
  const mapa = new Map();
  for (const v of Object.values((await getShared(path)).val() || {})) {
    const d = dniCanon(dni(v || {}));
    if (d && !mapa.has(d)) mapa.set(d, String(numero(v) || ""));
  }
  return mapa;
}

/** Descarga el archivo y devuelve cuántas OP incluyó. */
export async function descargarPendientes(pacientes) {
  const [XLSX, piso, uti] = await Promise.all([
    import("xlsx"),
    mapaHC("historias-clinicas", (v) => v.historia_clinica, (v) => v.dni || v.documento),
    mapaHC("historias-clinica-uti", (v) => v.historia_clinica_1 || v.historia_clinica, (v) => v.documento || v.dni),
  ]);
  const filas = filasPendientes(pacientes, (dni) => ({ piso: piso.get(dniCanon(dni)), uti: uti.get(dniCanon(dni)) }));
  if (!filas.length) return 0;
  const ws = XLSX.utils.aoa_to_sheet([COLUMNAS_EXCEL, ...filas]);
  const colFecha = COLUMNAS_EXCEL.indexOf("Fecha de solicitud");
  filas.forEach((_, i) => {
    const celda = ws[XLSX.utils.encode_cell({ r: i + 1, c: colFecha })];
    if (celda?.t === "n") celda.z = "dd/mm/yyyy";
  });
  ws["!cols"] = COLUMNAS_EXCEL.map((t) => ({ wch: ["Qué se pidió", "Códigos", "Diagnóstico"].includes(t) ? 40 : Math.max(12, t.length + 2) }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: filas.length, c: COLUMNAS_EXCEL.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "OP pendientes");
  XLSX.writeFile(wb, `PAMI_OP_PENDIENTES_${hoyISO()}.xlsx`);
  return filas.length;
}
