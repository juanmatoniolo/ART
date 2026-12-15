// Pasa a MAYÚSCULAS los datos de texto de los pacientes ya cargados (pedido del usuario, 2026-12-15).
// Usa las mismas reglas que las pantallas: src/lib/mayusculas.js (qué nodos y qué campos).
//
//   node scripts/mayusculas.mjs           simula: cuenta qué cambiaría por nodo y muestra ejemplos
//   node scripts/mayusculas.mjs --apply   guarda un backup en .migracion/ (ignorado por git) y escribe
//
// Solo cambia los textos que no estaban en mayúsculas. No borra nada.
import fs from "node:fs";
import { db } from "./_admin.mjs";
import { aMayusculas } from "../src/lib/mayusculas.js";

const APPLY = process.argv.includes("--apply");
const NODOS = [
  "pacientes",
  "personas",
  "atenciones",
  "PAMI/pacientes",
  "OS/pacientes",
  "pacientes-privados",
  "ingresos-pacientes",
  "historias-clinicas",
  "historias-clinica-uti",
  "habitaciones/camas",
  "habitaciones/historial",
  "movimientos-camas",
];
const LOTE = 500;

/** Hojas que cambian: [{ ruta, antes, despues }] */
function diferencias(ruta, antes, despues, out) {
  if (antes === despues) return out;
  if (typeof antes === "string") {
    out.push({ ruta, antes, despues });
    return out;
  }
  if (antes && typeof antes === "object") {
    for (const k of Object.keys(antes)) diferencias(`${ruta}/${k}`, antes[k], despues[k], out);
  }
  return out;
}

const backup = {};
const cambios = [];
for (const nodo of NODOS) {
  const val = (await db.ref(nodo).get()).val();
  if (!val) {
    console.log(`${nodo}: vacío`);
    continue;
  }
  const nuevo = aMayusculas(nodo, val);
  const dif = diferencias(nodo, val, nuevo, []);
  // atenciones/{cobertura}/{id} y habitaciones/historial/{cama}/{id}: el registro está un nivel más abajo
  const nivel = nodo.split("/").length + (["atenciones", "habitaciones/historial"].includes(nodo) ? 2 : 1);
  const registros = new Set(dif.map((d) => d.ruta.split("/").slice(0, nivel).join("/")));
  console.log(`${nodo}: ${dif.length} campos en ${registros.size} registros`);
  for (const d of dif.slice(0, 3)) console.log(`   ej. ${d.ruta.split("/").slice(-2).join("/")}: "${d.antes}" -> "${d.despues}"`);
  if (dif.length) backup[nodo] = val;
  cambios.push(...dif);
}

console.log(`\nTotal: ${cambios.length} campos.`);
if (!APPLY) {
  console.log("Simulación: no se escribió nada. Para aplicar: node scripts/mayusculas.mjs --apply");
  process.exit(0);
}
if (!cambios.length) process.exit(0);

fs.mkdirSync(".migracion", { recursive: true });
const archivo = `.migracion/backup-mayusculas-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(archivo, JSON.stringify(backup));
console.log(`Backup: ${archivo}`);

for (let i = 0; i < cambios.length; i += LOTE) {
  const lote = Object.fromEntries(cambios.slice(i, i + LOTE).map((d) => [d.ruta, d.despues]));
  await db.ref().update(lote);
  console.log(`Escritos ${Math.min(i + LOTE, cambios.length)} / ${cambios.length}`);
}
console.log("Listo.");
process.exit(0);
