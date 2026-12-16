// Asigna las fojas quirúrgicas y plantillas viejas (sin creadoPor) al médico que las hizo,
// comparando el cirujano con el nombre de los usuarios con rol MEDICO (lib/fojaDueno.js).
// Desde 2026-12-16 las reglas solo dejan a cada médico leer lo que tiene su uid en creadoPor/uid:
// correr este script cada vez que se crea el usuario de un médico nuevo (o se corrige su nombre).
//
// Uso: node scripts/asignar-fojas.mjs            (simula, no escribe)
//      node scripts/asignar-fojas.mjs --apply    (escribe; backup en .migracion/)
import fs from "node:fs";
import { db } from "./_admin.mjs";
import { coincideCirujano } from "../src/lib/fojaDueno.js";

const APPLY = process.argv.includes("--apply");
const RESERVADOS = new Set(["plantilla", "plantillas", "registros"]);

const [fojaqx, usuarios] = await Promise.all([
  db.ref("fojaqx").get().then((s) => s.val() || {}),
  db.ref("usuarios").get().then((s) => s.val() || {}),
]);

const medicos = Object.entries(usuarios)
  .filter(([, u]) => u?.roles?.MEDICO === true)
  .map(([uid, u]) => ({ uid, nombre: u.nombre || u.user || "" }));
console.log(`Usuarios con rol Médico: ${medicos.length}`);

const items = [
  ...Object.entries(fojaqx)
    .filter(([k, v]) => !RESERVADOS.has(k) && v && typeof v === "object")
    .map(([k, v]) => ({ path: `fojaqx/${k}`, tipo: "foja", v, cirujano: v.equipo?.cirujano || v.cirujano })),
  ...Object.entries(fojaqx.plantilla || {}).map(([k, v]) => ({
    path: `fojaqx/plantilla/${k}`, tipo: "plantilla", v, cirujano: v?.cirujano || v?.templateData?.cirujano,
  })),
];

const cambios = {};
const resumen = { yaAsignadas: 0, sinDueno: {}, ambiguas: 0 };
const porMedico = {};
for (const it of items) {
  if (it.v?.creadoPor?.uid) { resumen.yaAsignadas++; continue; }
  const candidatos = medicos.filter((m) => coincideCirujano(m.nombre, it.cirujano));
  if (candidatos.length === 1) {
    const m = candidatos[0];
    cambios[`${it.path}/creadoPor`] = { uid: m.uid, nombre: m.nombre, asignadoPor: "scripts/asignar-fojas.mjs" };
    porMedico[m.nombre] ||= { foja: 0, plantilla: 0 };
    porMedico[m.nombre][it.tipo]++;
  } else if (candidatos.length > 1) {
    resumen.ambiguas++;
  } else {
    const c = String(it.cirujano || "(sin cirujano)").trim().toUpperCase();
    resumen.sinDueno[c] = (resumen.sinDueno[c] || 0) + 1;
  }
}

console.log(`Ya asignadas: ${resumen.yaAsignadas}`);
console.log("A asignar:", JSON.stringify(porMedico));
console.log("Sin médico con ese nombre (solo las ven ROOT y SUPERROOT):", JSON.stringify(resumen.sinDueno));
if (resumen.ambiguas) console.log(`Coinciden con más de un médico (no se asignan): ${resumen.ambiguas}`);

if (!APPLY) {
  console.log(`\nSimulación: ${Object.keys(cambios).length} cambios. Corré con --apply para escribir.`);
  process.exit(0);
}
if (Object.keys(cambios).length === 0) { console.log("Nada para escribir."); process.exit(0); }
fs.mkdirSync(".migracion", { recursive: true });
const backup = `.migracion/fojaqx-antes-de-asignar-${Date.now()}.json`;
fs.writeFileSync(backup, JSON.stringify(fojaqx));
await db.ref().update(cambios);
console.log(`\nEscritos ${Object.keys(cambios).length} cambios. Backup: ${backup}`);
process.exit(0);
