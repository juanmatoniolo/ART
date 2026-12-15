// Migración a pacientes generales (`personas`) + atenciones por cobertura.
//
//   node scripts/migrate-personas.mjs                -> SIMULA: lee la base y genera el informe (no escribe)
//   node scripts/migrate-personas.mjs --apply        -> escribe personas/ y atenciones/ (antes guarda un backup)
//   node scripts/migrate-personas.mjs --out=carpeta  -> otra carpeta de salida (por defecto .migracion/)
//   node scripts/migrate-personas.mjs --desde=archivo.json  -> usa un export de Firebase en vez de la base
//   node scripts/migrate-personas.mjs --desde=a.json --escribir-en=b.json  -> prueba: aplica sobre una copia del export
//
// --apply NUNCA modifica ni borra los nodos viejos (pacientes, PAMI, OS, privados, HC): solo escribe en
// personas/ y atenciones/. Se puede correr las veces que haga falta (sirve de sincronización):
//   - persona que no existe: se crea completa.
//   - persona que ya existe: solo se completan los campos vacíos (no pisa lo editado en la app);
//     las coberturas se recalculan desde sus atenciones.
//   - atención que no existe o que difiere del registro viejo: se escribe desde el registro viejo
//     (durante la transición, el registro viejo es la fuente).
//   - atención cuyo registro viejo ya no existe: se marca eliminado: true (no se borra).
//
// Modelo propuesto:
//   personas/{dni}                 datos generales, uno por persona (sirven para ART, PAMI, OS y privado)
//     apellido, nombre, dni, nacimiento, sexo, telefono, calle, numero, piso, depto, localidad,
//     provincia, cp, lugarNacimiento, familiar { nombre, parentesco, telefono },
//     hcPiso, hcUti, hcAnteriores { piso: [...], uti: [...] },
//     coberturas { ART, PAMI, OS, PRIVADO }   -> true si tiene una atención abierta/vigente
//   atenciones/{ART|PAMI|OS|PRIVADO}/{id}      lo propio de cada cobertura + personaId
//     El id es la clave del registro viejo: las facturas (paciente.pacienteId) y los ingresos
//     (pacienteRef) siguen apuntando bien. Cada atención guarda `datosOriginales` (los datos
//     personales tal como estaban), así ningún dato se pierde aunque la persona tome otro valor.
//
// Fuentes de personas: pacientes (ART), PAMI/pacientes, OS/pacientes, pacientes-privados.
// Las historias clínicas NO se migran ni se tocan: solo se leen para traer el número por DNI.
//
// El informe tiene datos personales: queda en .migracion/ (excluida de git). No compartirlo.
import fs from "node:fs";
import path from "node:path";
import { dniCanon, onlyDigits } from "../src/lib/dni.js";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const OUT = path.resolve(arg("out") || ".migracion");
const DESDE = arg("desde");
const APPLY = process.argv.includes("--apply");
const ESCRIBIR_EN = arg("escribir-en");
if (APPLY && DESDE) {
  console.log("--apply escribe en la base: no se puede combinar con --desde (para probar usá --escribir-en).");
  process.exit(1);
}

const FUENTES = { ART: "pacientes", PAMI: "PAMI/pacientes", OS: "OS/pacientes", PRIVADO: "pacientes-privados" };
// personas y atenciones: lo que ya exista del modelo nuevo (para no pisarlo)
const NODOS = [...Object.values(FUENTES), "historias-clinicas", "historias-clinica-uti", "ingresos-pacientes", "Facturacion", "personas", "atenciones"];

/* ───────────── Lectura ───────────── */

async function leerNodos() {
  if (DESDE) {
    const root = JSON.parse(fs.readFileSync(path.resolve(DESDE), "utf8"));
    const at = (p) => p.split("/").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), root);
    return { ...Object.fromEntries(NODOS.map((n) => [n, at(n) || {}])), _root: root };
  }
  const { db } = await import("./_admin.mjs");
  const out = {};
  for (const n of NODOS) {
    process.stdout.write(`Leyendo ${n}... `);
    out[n] = (await db.ref(n).get()).val() || {};
    console.log(`${Object.keys(out[n]).length} registros`);
  }
  return out;
}

/* ───────────── Normalización ───────────── */

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const normTexto = (s) => sinTildes(s).toUpperCase().replace(/[^A-Z0-9Ñ ]+/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s) => [...new Set(normTexto(s).split(" ").filter((t) => t.length > 1))];
const vacio = (v) => v === undefined || v === null || String(v).trim() === "" || String(v).trim() === "-";
const clean = (o) => JSON.parse(JSON.stringify(o, (k, v) => (vacio(v) ? undefined : v)));

function ts(...vals) {
  for (const v of vals) {
    if (vacio(v)) continue;
    const n = typeof v === "number" ? v : Date.parse(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function fechaISO(v) {
  if (vacio(v)) return "";
  if (typeof v === "object") {
    if (v.iso) return fechaISO(v.iso);
    if (v.anio && v.mes && v.dia) {
      const a = String(v.anio).length === 2 ? `20${v.anio}` : String(v.anio);
      return `${a}-${String(v.mes).padStart(2, "0")}-${String(v.dia).padStart(2, "0")}`;
    }
    return "";
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const a = m[3].length === 2 ? (Number(m[3]) > 30 ? `19${m[3]}` : `20${m[3]}`) : m[3];
    return `${a}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return s;
}

const sexoNorm = (v) => {
  const c = normTexto(v)[0] || "";
  return c === "M" || c === "F" || c === "X" ? c : normTexto(v);
};

/** DNI usable como clave de persona: 6 a 9 dígitos y que no sea un relleno. */
function dniClave(raw) {
  if (!onlyDigits(raw)) return { clave: "", motivo: vacio(raw) ? "sin DNI" : `sin DNI (${String(raw).trim()})` };
  const c = dniCanon(raw);
  if (c.length < 6 || c.length > 9) return { clave: "", motivo: `DNI inválido (${raw})` };
  if (/^(\d)\1+$/.test(c) || c === "12345678" || c === "123456789") return { clave: "", motivo: `DNI de relleno (${raw})` };
  return { clave: c };
}

function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const casiIgual = (a, b) =>
  a === b || (Math.min(a.length, b.length) >= 4 && distancia(a, b) <= (Math.min(a.length, b.length) >= 7 ? 2 : 1));

/** Mismo nombre tolerando tipeo, palabras de más (JUAN / JUAN CARLOS) y apellidos juntos o separados. */
function nombreParecido(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.length || !B.length) return true;
  if (casiIgual(normTexto(a).replace(/ /g, ""), normTexto(b).replace(/ /g, ""))) return true;
  const [chico, grande] = A.length <= B.length ? [A, B] : [B, A];
  return chico.every((t) => grande.some((g) => casiIgual(t, g)));
}

function iguales(campo, a, b) {
  if (campo === "telefono") return a.endsWith(b) || b.endsWith(a);
  if (campo === "sexo") return sexoNorm(a) === sexoNorm(b);
  if (campo === "nacimiento") return fechaISO(a) === fechaISO(b);
  if (campo === "apellido" || campo === "nombre") return nombreParecido(a, b);
  return normTexto(a) === normTexto(b);
}

/* ───────────── Datos generales de cada fuente ───────────── */

const CAMPOS = ["apellido", "nombre", "nacimiento", "sexo", "telefono", "calle", "numero", "piso", "depto", "localidad", "provincia", "cp", "lugarNacimiento"];
// Diferencias en estos campos se listan como conflicto (los de domicilio cambian con el tiempo y no se listan).
const CAMPOS_CONFLICTO = ["apellido", "nombre", "nacimiento", "sexo"];

function datosART(v) {
  const t = v.trabajador || {};
  return {
    dni: t.dni,
    persona: {
      apellido: t.apellido, nombre: t.nombre, nacimiento: fechaISO(t.nacimiento), sexo: t.sexo,
      telefono: onlyDigits(t.telefono), calle: t.calle, numero: t.numero, piso: t.piso, depto: t.depto,
      localidad: t.localidad, provincia: t.provincia, cp: onlyDigits(t.cp),
    },
  };
}

function datosPlano(v, key) {
  return {
    dni: !vacio(v.dni) ? v.dni : !vacio(v.documento) ? v.documento : key.startsWith("SD-") ? "" : key,
    persona: {
      apellido: v.apellido, nombre: v.nombre, nacimiento: fechaISO(v.fechaNacimiento || v.nacimiento), sexo: v.sexo,
      telefono: onlyDigits(v.telefono), calle: v.domicilio || v.calle, numero: v.numero, piso: v.piso, depto: v.depto,
      localidad: v.localidad, provincia: v.provincia, cp: onlyDigits(v.cp), lugarNacimiento: v.lugarNacimiento,
    },
    familiar: v.familiar,
    hc: v.historiaClinica,
  };
}

/** Lo que queda en la atención: todo lo que NO es dato general de la persona. */
function atencionDe(cobertura, key, v) {
  const comun = { legacy: `${FUENTES[cobertura]}/${key}`, createdAt: v.createdAt, updatedAt: v.updatedAt, createdBy: v.createdBy, modifiedBy: v.modifiedBy };
  if (cobertura === "ART") {
    const { trabajador, ...resto } = v; // trabajador pasa a la persona (copia en datosOriginales)
    return { ...resto, estado: v.estado === "cerrado" ? "cerrado" : "abierto", ...comun, datosOriginales: trabajador };
  }
  const generales = ["dni", "documento", "tipoDoc", "apellido", "nombre", "fechaNacimiento", "nacimiento", "sexo", "telefono",
    "domicilio", "calle", "numero", "piso", "depto", "localidad", "provincia", "cp", "lugarNacimiento", "familiar", "historiaClinica"];
  const propio = {}, originales = {};
  for (const [k, val] of Object.entries(v)) (generales.includes(k) ? originales : propio)[k] = val;
  // PAMI/OS/privados no tienen estado: se consideran vigentes
  return { ...propio, estado: v.estado || "vigente", ...comun, datosOriginales: originales };
}

/* ───────────── Historias clínicas (solo lectura, índice por DNI) ───────────── */

function indiceHC(nodo, campoNum, campoNombre) {
  const idx = {};
  for (const [key, v] of Object.entries(nodo || {})) {
    if (!v || typeof v !== "object") continue;
    const { clave } = dniClave(v.dni ?? v.documento);
    const numero = String(v[campoNum[0]] ?? v[campoNum[1]] ?? v.historiaClinica ?? "").trim();
    if (!clave || !onlyDigits(numero)) continue;
    (idx[clave] ||= []).push({
      numero,
      key,
      nombre: v[campoNombre[0]] || v[campoNombre[1]] || "",
      updated: ts(v.modifiedAt, v.updatedAt, v.createdAt),
    });
  }
  return idx;
}

/* ───────────── Simulación ───────────── */

function simular(datos) {
  const personas = {};
  const atenciones = { ART: {}, PAMI: {}, OS: {}, PRIVADO: {} };
  const valores = {}; // personaId -> campo -> [{ valor, origen, updated }]
  const sinDni = [];
  const leidos = {};

  for (const [cobertura, nodo] of Object.entries(FUENTES)) {
    leidos[nodo] = 0;
    for (const [key, v] of Object.entries(datos[nodo] || {})) {
      leidos[nodo]++;
      if (!v || typeof v !== "object") {
        sinDni.push({ origen: `${nodo}/${key}`, motivo: "registro vacío o roto", nombre: "", cobertura });
        continue;
      }
      const r = cobertura === "ART" ? datosART(v) : datosPlano(v, key);
      const { clave, motivo } = dniClave(r.dni);
      // Sin DNI: persona provisoria SD-<clave>, para no perder la atención. Se fusiona después a mano.
      const personaId = clave || `SD-${key.replace(/^SD-/, "")}`;
      if (!clave)
        sinDni.push({ origen: `${nodo}/${key}`, motivo, nombre: `${r.persona.apellido || ""} ${r.persona.nombre || ""}`.trim(), cobertura, personaId });

      const origen = `${nodo}/${key}`;
      const updated = ts(v.updatedAt, v.createdAt, v.fechaIngreso?.iso);
      const p = (personas[personaId] ||= { dni: clave, coberturas: {}, createdAt: Infinity });
      p.createdAt = Math.min(p.createdAt, ts(v.createdAt) || Infinity);
      if (!clave) p.sinDocumento = true;

      const vals = (valores[personaId] ||= {});
      for (const campo of CAMPOS) {
        const val = r.persona[campo];
        if (!vacio(val)) (vals[campo] ||= []).push({ valor: String(val).trim(), origen, updated });
      }
      if (r.familiar && ["nombre", "telefono"].some((k) => !vacio(r.familiar[k])))
        (vals.familiar ||= []).push({ valor: r.familiar, origen, updated });
      if (!vacio(r.hc)) (vals.hcFicha ||= []).push({ valor: String(r.hc).trim(), origen, updated });

      // Atención: se copia tal cual (solo se descartan undefined), para no perder ningún valor.
      const at = JSON.parse(JSON.stringify({ ...atencionDe(cobertura, key, v), personaId }));
      atenciones[cobertura][key] = at;
      if (at.estado !== "cerrado") p.coberturas[cobertura] = true;
      else p.coberturas[cobertura] ||= false;
    }
  }

  /* Datos generales: el valor más reciente; los distintos se listan como conflicto */
  const conflictos = [];
  for (const [id, vals] of Object.entries(valores)) {
    const p = personas[id];
    for (const [campo, lista] of Object.entries(vals)) {
      const orden = [...lista].sort((a, b) => b.updated - a.updated);
      if (campo === "familiar") {
        const f = orden[0].valor;
        p.familiar = clean({ nombre: f.nombre, parentesco: f.parentesco || f.parentezco, telefono: onlyDigits(f.telefono) });
        continue;
      }
      if (campo === "hcFicha") continue; // se usa abajo como respaldo si no hay HC por DNI
      p[campo] = orden[0].valor;
      if (!CAMPOS_CONFLICTO.includes(campo)) continue;
      const distintos = [];
      for (const v of orden) if (!distintos.some((d) => iguales(campo, d.valor, v.valor))) distintos.push(v);
      if (distintos.length > 1) conflictos.push({ id, campo, elegido: p[campo], valores: distintos.map((d) => `${d.valor} [${d.origen}]`) });
    }
    if (p.createdAt === Infinity) p.createdAt = Date.now();
    p.updatedAt = Date.now();
    if (!p.dni) p.sinDocumento = true;
    p.origen = "migración";
  }

  /* HC de piso y de UTI por DNI */
  const hcPiso = indiceHC(datos["historias-clinicas"], ["historia_clinica", "historia_clinica_1"], ["nombre_apellido", "nombre"]);
  const hcUti = indiceHC(datos["historias-clinica-uti"], ["historia_clinica_1", "historia_clinica"], ["nombre", "nombre_apellido"]);
  const hcRevisar = [];
  const hcStats = { piso: 0, uti: 0, varias: 0, nombreDistinto: 0, soloFicha: 0 };
  for (const [id, p] of Object.entries(personas)) {
    if (!p.dni) continue;
    const nombre = `${p.apellido || ""} ${p.nombre || ""}`;
    for (const [tipo, idx] of [["piso", hcPiso], ["uti", hcUti]]) {
      const lista = idx[p.dni];
      if (!lista?.length) continue;
      const numeros = [...new Map([...lista].sort((a, b) => b.updated - a.updated).map((h) => [onlyDigits(h.numero).replace(/^0+/, ""), h])).values()];
      p[tipo === "piso" ? "hcPiso" : "hcUti"] = numeros[0].numero;
      hcStats[tipo]++;
      if (numeros.length > 1) {
        (p.hcAnteriores ||= {})[tipo] = numeros.slice(1).map((h) => h.numero);
        hcStats.varias++;
      }
      const ajenos = lista.filter((h) => !nombreParecido(h.nombre, nombre));
      if (ajenos.length) hcStats.nombreDistinto++;
      if (numeros.length > 1 || ajenos.length)
        hcRevisar.push({
          id, nombre: nombre.trim(), tipo,
          elegida: numeros[0].numero,
          todas: lista.map((h) => `${h.numero} (${normTexto(h.nombre)})`).join(" | "),
          motivo: [numeros.length > 1 && "varias HC", ajenos.length && "la HC está a nombre de otra persona"].filter(Boolean).join(" + "),
        });
    }
    // Sin HC encontrada por DNI pero la ficha PAMI/OS tenía un número cargado: se conserva.
    const ficha = valores[id].hcFicha;
    if (!p.hcPiso && ficha?.length) {
      p.hcPiso = ficha.sort((a, b) => b.updated - a.updated)[0].valor;
      hcStats.soloFicha++;
    }
  }

  /* Vínculos que ya existen: facturas e ingresos */
  const facturas = { total: 0, porId: 0, porDni: 0, sinVincular: [] };
  for (const [id, f] of Object.entries(datos.Facturacion || {})) {
    if (id === "siniestros" || !f || typeof f !== "object") continue;
    facturas.total++;
    const pid = f.paciente?.pacienteId || f.pacienteId;
    const dni = dniClave(f.paciente?.dni || f.dni).clave;
    if (pid && atenciones.ART[pid]) facturas.porId++;
    else if (dni && personas[dni]) facturas.porDni++;
    else facturas.sinVincular.push({ origen: `Facturacion/${id}`, nombre: f.paciente?.nombre || "", dni: f.paciente?.dni || "", estado: f.estado || "" });
  }
  const ingresos = { total: 0, porRef: 0, porDni: 0, sinPersona: 0 };
  const COB_DE_NODO = Object.fromEntries(Object.entries(FUENTES).map(([c, n]) => [n, c]));
  for (const v of Object.values(datos["ingresos-pacientes"] || {})) {
    if (!v || typeof v !== "object") continue;
    ingresos.total++;
    const cob = COB_DE_NODO[v.pacienteRef?.nodo];
    if (cob && atenciones[cob][v.pacienteRef.key]) ingresos.porRef++;
    else if (personas[dniClave(v.trabajador?.dni).clave]) ingresos.porDni++;
    else ingresos.sinPersona++;
  }

  /* Verificación: cada registro de ART/PAMI/OS/privados es exactamente una atención */
  const totalFuentes = Object.values(leidos).reduce((a, b) => a + b, 0);
  const rotos = sinDni.filter((s) => s.motivo === "registro vacío o roto").length;
  const totalAtenciones = Object.values(atenciones).reduce((a, x) => a + Object.keys(x).length, 0);
  const cuadra = totalFuentes === totalAtenciones + rotos;

  return { personas, atenciones, conflictos, sinDni, hcRevisar, hcStats, facturas, ingresos, leidos, totalFuentes, totalAtenciones, rotos, cuadra };
}

/* ───────────── Informe ───────────── */

const csv = (filas) => "﻿" + filas.map((f) => f.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");

function escribirInforme(r) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const viejo of ["conflictos.csv", "sin-dni.csv", "duplicados-nodo.csv", "facturas-sin-vincular.csv", "personas-propuesta.json", "resumen.txt"])
    fs.rmSync(path.join(OUT, viejo), { force: true });

  const lista = Object.values(r.personas);
  const conDni = lista.filter((p) => p.dni).length;
  const combos = {};
  for (const p of lista) {
    const k = Object.keys(p.coberturas).sort().join(" + ");
    combos[k] = (combos[k] || 0) + 1;
  }
  const varias = lista.filter((p) => Object.keys(p.coberturas).length > 1).length;
  const activasVarias = lista.filter((p) => Object.values(p.coberturas).filter(Boolean).length > 1).length;
  const conFamiliar = lista.filter((p) => p.familiar).length;
  const porCampo = {};
  for (const c of r.conflictos) porCampo[c.campo] = (porCampo[c.campo] || 0) + 1;

  const L = [];
  L.push(`SIMULACIÓN: PACIENTES GENERALES (personas) + ATENCIONES POR COBERTURA  (${new Date().toLocaleString("es-AR")})`);
  L.push(`Fuente: ${r.fuente}`);
  L.push("No se escribió nada en la base. Las historias clínicas solo se leyeron.\n");
  L.push("REGISTROS LEÍDOS");
  for (const [n, c] of Object.entries(r.leidos)) L.push(`  ${n.padEnd(22)} ${c}`);
  L.push("");
  L.push("VERIFICACIÓN (ningún registro se pierde)");
  L.push(`  registros de pacientes: ${r.totalFuentes}  ·  atenciones creadas: ${r.totalAtenciones}  ·  registros rotos: ${r.rotos}`);
  L.push(`  ${r.cuadra ? "OK: cada registro queda como una atención, con sus datos originales." : "ERROR: no coincide. No migrar hasta revisar."}\n`);
  L.push("PERSONAS");
  L.push(`  total: ${lista.length}  (con DNI: ${conDni}  ·  provisorias sin DNI: ${lista.length - conDni})`);
  L.push(`  con más de una cobertura: ${varias}  ·  con más de una activa a la vez: ${activasVarias}`);
  L.push(`  con familiar cargado: ${conFamiliar}`);
  L.push("  coberturas:");
  for (const [k, c] of Object.entries(combos).sort((a, b) => b[1] - a[1])) L.push(`    ${String(c).padStart(5)}  ${k}`);
  L.push("");
  L.push("ATENCIONES");
  for (const [c, x] of Object.entries(r.atenciones)) {
    const est = {};
    for (const a of Object.values(x)) est[a.estado] = (est[a.estado] || 0) + 1;
    L.push(`  ${c.padEnd(8)} ${String(Object.keys(x).length).padStart(5)}  ${Object.entries(est).map(([e, n]) => `${e}: ${n}`).join(" · ")}`);
  }
  L.push("");
  L.push("HISTORIAS CLÍNICAS (buscadas por DNI, sin modificar)");
  L.push(`  con HC de piso: ${r.hcStats.piso}  ·  con HC de UTI: ${r.hcStats.uti}  ·  HC solo desde la ficha PAMI/OS: ${r.hcStats.soloFicha}`);
  L.push(`  con más de un número (se usa el más reciente, el resto en hcAnteriores): ${r.hcStats.varias}`);
  L.push(`  HC a nombre de otra persona con el mismo DNI: ${r.hcStats.nombreDistinto}`);
  L.push("");
  L.push("CONFLICTOS EN DATOS GENERALES (se toma el más reciente; los demás quedan en datosOriginales)");
  if (!r.conflictos.length) L.push("  ninguno");
  for (const [k, c] of Object.entries(porCampo)) L.push(`  ${k.padEnd(12)} ${c}`);
  L.push("");
  L.push("VÍNCULOS");
  L.push(`  facturas ART: ${r.facturas.total}  ·  por pacienteId (= id de la atención): ${r.facturas.porId}  ·  por DNI: ${r.facturas.porDni}  ·  sin vincular: ${r.facturas.sinVincular.length}`);
  L.push(`  ingresos: ${r.ingresos.total}  ·  por pacienteRef: ${r.ingresos.porRef}  ·  por DNI: ${r.ingresos.porDni}  ·  sin persona: ${r.ingresos.sinPersona}`);
  L.push("");
  L.push("QUÉ ESCRIBE --apply (solo en personas/ y atenciones/; los nodos viejos no se tocan)");
  const c = r.plan.cuenta;
  L.push(`  personas nuevas: ${c.personasNuevas}  ·  existentes completadas: ${c.personasCompletadas} (${c.camposCompletados} campos)  ·  coberturas actualizadas: ${c.coberturasActualizadas}`);
  L.push(`  atenciones nuevas: ${c.atencionesNuevas}  ·  actualizadas desde el registro viejo: ${c.atencionesActualizadas}  ·  marcadas eliminadas: ${c.atencionesEliminadas}`);
  L.push(`  total de escrituras: ${Object.keys(r.plan.cambios).length}`);
  L.push("");
  L.push("ARCHIVOS");
  L.push("  resumen.txt                 este resumen");
  L.push("  conflictos.csv              mismo DNI con nombre, nacimiento o sexo distintos");
  L.push("  sin-dni.csv                 atenciones sin DNI (persona provisoria, fusionar a mano)");
  L.push("  hc-a-revisar.csv            pacientes con varias HC o HC a nombre de otro");
  L.push("  facturas-sin-vincular.csv");
  L.push("  propuesta.json              { personas, atenciones } tal como se escribirían");
  L.push("\nContiene datos personales: no compartir ni subir a git.");
  const resumen = L.join("\n");

  fs.writeFileSync(path.join(OUT, "resumen.txt"), resumen);
  fs.writeFileSync(path.join(OUT, "conflictos.csv"), csv([["Persona", "Campo", "Valor elegido", "Valores encontrados [origen]"], ...r.conflictos.map((c) => [c.id, c.campo, c.elegido, c.valores.join(" | ")])]));
  fs.writeFileSync(path.join(OUT, "sin-dni.csv"), csv([["Origen", "Motivo", "Nombre", "Cobertura", "Persona provisoria"], ...r.sinDni.map((s) => [s.origen, s.motivo, s.nombre, s.cobertura, s.personaId || ""])]));
  fs.writeFileSync(path.join(OUT, "hc-a-revisar.csv"), csv([["DNI", "Paciente", "Tipo", "HC elegida", "HC encontradas (nombre en la HC)", "Motivo"], ...r.hcRevisar.map((h) => [h.id, h.nombre, h.tipo, h.elegida, h.todas, h.motivo])]));
  fs.writeFileSync(path.join(OUT, "facturas-sin-vincular.csv"), csv([["Factura", "Paciente", "DNI", "Estado"], ...r.facturas.sinVincular.map((f) => [f.origen, f.nombre, f.dni, f.estado])]));
  fs.writeFileSync(path.join(OUT, "propuesta.json"), JSON.stringify({ personas: r.personas, atenciones: r.atenciones }, null, 2));

  console.log("\n" + resumen);
  console.log(`\nInforme en: ${OUT}`);
}

/* ───────────── Plan de escritura (diferencia con lo que ya existe) ───────────── */

/** JSON comparable: claves ordenadas, sin null/undefined (RTDB no los guarda) y sin syncedAt. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (k === "syncedAt" || v[k] === null || v[k] === undefined) continue;
      o[k] = canon(v[k]);
    }
    return o;
  }
  return v;
}
const igualJSON = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const sinValor = (v) => vacio(v) || (typeof v === "object" && !Object.keys(v).length);

const CAMPOS_PERSONA = ["apellido", "nombre", "dni", "nacimiento", "sexo", "telefono", "calle", "numero", "piso", "depto",
  "localidad", "provincia", "cp", "lugarNacimiento", "familiar", "hcPiso", "hcUti", "hcAnteriores", "sinDocumento"];

function planificar(datos, r) {
  const cambios = {};
  const cuenta = { personasNuevas: 0, personasCompletadas: 0, camposCompletados: 0, coberturasActualizadas: 0,
    atencionesNuevas: 0, atencionesActualizadas: 0, atencionesEliminadas: 0 };
  const existentesP = datos.personas || {};
  const existentesA = datos.atenciones || {};
  const ahora = Date.now();

  // Atenciones
  const finales = {}; // cobertura -> key -> atención como quedará
  for (const [cob, lista] of Object.entries(r.atenciones)) {
    finales[cob] = { ...(existentesA[cob] || {}) };
    for (const [key, at] of Object.entries(lista)) {
      const prev = existentesA[cob]?.[key];
      if (prev && igualJSON(prev, at)) continue;
      cambios[`atenciones/${cob}/${key}`] = { ...at, syncedAt: ahora };
      finales[cob][key] = at;
      if (prev) cuenta.atencionesActualizadas++;
      else cuenta.atencionesNuevas++;
    }
    for (const [key, prev] of Object.entries(existentesA[cob] || {})) {
      if (lista[key] || prev?.eliminado) continue;
      cambios[`atenciones/${cob}/${key}/eliminado`] = true;
      cambios[`atenciones/${cob}/${key}/eliminadoAt`] = ahora;
      finales[cob][key] = { ...prev, eliminado: true };
      cuenta.atencionesEliminadas++;
    }
  }

  // Coberturas de cada persona según TODAS sus atenciones (existentes + nuevas)
  const coberturas = {};
  for (const [cob, lista] of Object.entries(finales))
    for (const at of Object.values(lista)) {
      if (!at?.personaId || at.eliminado) continue;
      const c = (coberturas[at.personaId] ||= {});
      c[cob] = c[cob] || at.estado !== "cerrado";
    }

  // Personas
  for (const [id, p] of Object.entries(r.personas)) {
    const prev = existentesP[id];
    const cob = coberturas[id] || p.coberturas;
    if (!prev) {
      cambios[`personas/${id}`] = JSON.parse(JSON.stringify({ ...p, coberturas: cob }));
      cuenta.personasNuevas++;
      continue;
    }
    let completados = 0;
    for (const campo of CAMPOS_PERSONA) {
      if (sinValor(p[campo]) || !sinValor(prev[campo])) continue;
      cambios[`personas/${id}/${campo}`] = p[campo];
      completados++;
    }
    const cambiaCob = !igualJSON(prev.coberturas || {}, cob);
    if (cambiaCob) {
      cambios[`personas/${id}/coberturas`] = cob;
      cuenta.coberturasActualizadas++;
    }
    if (completados) {
      cuenta.personasCompletadas++;
      cuenta.camposCompletados += completados;
    }
    if (completados || cambiaCob) cambios[`personas/${id}/updatedAt`] = ahora;
  }
  // Personas que ya existen sin registro viejo (creadas en la app o cuyo registro se borró):
  // solo se recalculan sus coberturas ({} si ya no les queda ninguna atención vigente)
  for (const [id, prev] of Object.entries(existentesP)) {
    const cob = coberturas[id] || {};
    if (r.personas[id] || igualJSON(prev?.coberturas || {}, cob)) continue;
    cambios[`personas/${id}/coberturas`] = cob;
    cuenta.coberturasActualizadas++;
  }
  return { cambios, cuenta };
}

function setPath(root, p, v) {
  const partes = p.split("/");
  let o = root;
  for (const k of partes.slice(0, -1)) o = o[k] && typeof o[k] === "object" ? o[k] : (o[k] = {});
  if (v === null || v === undefined) delete o[partes.at(-1)];
  else o[partes.at(-1)] = JSON.parse(JSON.stringify(v));
}

async function aplicar(datos, cambios) {
  const entradas = Object.entries(cambios);
  if (ESCRIBIR_EN) {
    for (const [p, v] of entradas) setPath(datos._root, p, v);
    fs.writeFileSync(path.resolve(ESCRIBIR_EN), JSON.stringify(datos._root, null, 2));
    console.log(`Prueba: ${entradas.length} cambios aplicados sobre la copia ${ESCRIBIR_EN}`);
    return;
  }
  const { db } = await import("./_admin.mjs");
  // Backup de las fuentes y de lo que ya había en personas/atenciones, antes de escribir
  fs.mkdirSync(OUT, { recursive: true });
  const backup = path.join(OUT, `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(backup, JSON.stringify(Object.fromEntries(NODOS.map((n) => [n, datos[n]]))));
  console.log(`Backup guardado: ${backup}`);
  const LOTE = 300;
  for (let i = 0; i < entradas.length; i += LOTE) {
    await db.ref().update(Object.fromEntries(entradas.slice(i, i + LOTE)));
    process.stdout.write(`\rEscritos ${Math.min(i + LOTE, entradas.length)}/${entradas.length}`);
  }
  console.log("\nListo.");
}

const datos = await leerNodos();
const r = simular(datos);
r.fuente = DESDE ? `backup ${DESDE}` : APPLY ? "base de producción" : "base de producción (solo lectura)";
r.plan = planificar(datos, r);
escribirInforme(r);

if (!r.cuadra) process.exit(1);
if (APPLY || ESCRIBIR_EN) {
  if (!Object.keys(r.plan.cambios).length) console.log("\nNo hay nada para escribir: personas/ y atenciones/ ya están al día.");
  else await aplicar(datos, r.plan.cambios);
} else {
  console.log("\nSimulación: no se escribió nada. Corré con --apply para escribir personas/ y atenciones/.");
}
process.exit(0);
