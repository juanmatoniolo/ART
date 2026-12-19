// Búsqueda en los nomencladores de la clínica para Consulta IA (solo servidor).
// Los archivos se leen una vez y quedan en memoria. En Vercel se incluyen con
// outputFileTracingIncludes (next.config.mjs).
import "server-only";
import fs from "node:fs";
import path from "node:path";

const leer = (...p) => JSON.parse(fs.readFileSync(path.join(process.cwd(), ...p), "utf8"));
const archivo = (n) => leer("public", "archivos", n);

const normalizar = (s) =>
  String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const limpiarCodigo = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const VACIAS = new Set(["de", "del", "la", "las", "el", "los", "en", "y", "o", "a", "con", "sin", "por", "para", "un", "una", "al", "codigo", "practica"]);
// Raíz simple: alcanza para plural y género ("flexores" = "flexor", "cerrada" = "cerrado").
const raiz = (w) => {
  if (w.length < 5 || /\d/.test(w)) return w;
  const r = w.replace(/(es|s)$/, "").replace(/[aeo]$/, "");
  return r.length >= 4 ? r : w;
};

// Cada nomenclador nombra lo mismo de otra forma. Cada palabra se cambia por sus equivalentes.
const SINONIMOS = [
  ["tenorrafia", "sutura tendon", "reparacion tendon", "seccion tendon", "tenorrafia"],
  ["reemplazo", "artroplastia", "protesis", "reemplazo"],
  ["artroplastia", "reemplazo", "protesis", "artroplastia"],
  ["osteosintesis", "reduccion", "fijacion", "osteosintesis"],
  ["extraccion", "retiro", "remocion", "extraccion"],
  ["retiro", "extraccion", "remocion", "retiro"],
  ["cesarea", "operacion cesarea", "cesarea"],
  ["radiografia", "rx", "radiologia", "radiografia"],
  ["rx", "radiografia", "radiologia", "rx"],
  ["ecografia", "ultrasonido", "ecografia"],
  ["tac", "tomografia", "tac"],
  ["rmn", "resonancia", "rmn"],
  ["yeso", "enyesado", "enyesada", "inmovilizacion", "yeso"],
  ["apendicectomia", "apendice", "apendicectomia"],
  ["hernioplastia", "hernia", "hernioplastia"],
  ["neurorrafia", "sutura nervio", "reparacion nervio", "neurorrafia"],
  ["dedo", "falange", "digital", "dedo"],
  ["menisco", "meniscectomia", "meniscal", "menisco"],
  ["lca", "ligamento cruzado", "lca"],
].map(([palabra, ...equivalentes]) => [raiz(palabra), equivalentes.map((e) => e.split(" ").map(raiz))]);
const equivalentesDe = (r) => SINONIMOS.find(([p]) => p === r)?.[1] || [[r]];
/** ¿El texto tiene la palabra o alguno de sus equivalentes? */
const tiene = (t, grupo) => grupo.some((palabras) => palabras.every((p) => t.includes(` ${p}`)));

const preparar = (codigo, descripcion, extra, salida) => ({
  codigo,
  clave: limpiarCodigo(codigo),
  // " palabra palabra": permite buscar el comienzo de cada palabra
  titulo: ` ${normalizar(descripcion)}`,
  texto: ` ${normalizar(`${descripcion} ${extra}`)}`,
  salida,
});

const CARGADORES = {
  pami() {
    const { items, modulosSinListado = [] } = archivo("pami-nomenclador.json");
    const modulos = modulosSinListado.map((m) => ({
      codigo: m.codigo, descripcion: m.titulo, pagina: m.pagina, seccion: m.area, detalle: m,
    }));
    return [...items, ...modulos].map((i) => {
      const d = i.detalle || {};
      const seccion = [i.seccion, i.subseccion, i.subsubseccion].filter(Boolean).join(" > ");
      return preparar(i.codigo, i.descripcion, `${(d.practicas || []).join(" ")} ${seccion}`, {
        codigo: i.codigo, descripcion: i.descripcion, pagina: i.pagina, seccion,
        ...(d.paginaDetalle ? { pagina_detalle: d.paginaDetalle } : {}),
        ...(d.practicas?.length ? { practicas: d.practicas } : {}),
        ...(d.incluye?.length ? { incluye: d.incluye } : {}),
        ...(d.excluye?.length ? { excluye: d.excluye } : {}),
        ...(d.notas?.length ? { notas: d.notas } : {}),
      });
    });
  },
  nn: () =>
    archivo("NomecladorNacional.json").flatMap((c) =>
      c.practicas.map((p) =>
        preparar(p.codigo, p.descripcion, `${p.subcapitulo_descripcion || ""} ${c.descripcion || ""}`, {
          codigo: p.codigo, descripcion: p.descripcion, unidades_gasto: p.gto, galenos_honorarios: p.q_gal,
          capitulo: `${c.capitulo} ${c.descripcion}`, subcapitulo: p.subcapitulo_descripcion,
        })
      )
    ),
  aoter: () =>
    archivo("Nomeclador_AOTER.json").practicas.flatMap((g) =>
      g.practicas.map((p) =>
        preparar(p.codigo, p.descripcion, g.region_nombre, {
          codigo: p.codigo, descripcion: p.descripcion, region: g.region_nombre, complejidad: g.complejidad,
        })
      )
    ),
  nbu: () =>
    archivo("NomecladorBioquimica.json").practicas.map((p) =>
      preparar(p.codigo, p.practica_bioquimica, "", {
        codigo: p.codigo, descripcion: p.practica_bioquimica, unidad_bioquimica: p.unidad_bioquimica,
        ...(p.urgencia ? { urgencia: true } : {}), ...(p.nota_N_I ? { nota: p.nota_N_I } : {}),
      })
    ),
  cie10: () =>
    leer("src", "data", "cie10.json").codigos.map(([c, d]) => preparar(c, d, "", { codigo: c, descripcion: d })),
};

export const FUENTES = {
  pami: "Nomenclador de Prácticas Médicas PAMI (INSSJP), octubre 2026",
  nn: "Nomenclador Nacional",
  aoter: "Nomenclador AOTER, 6° edición (2022)",
  nbu: "Nomenclador Bioquímico Único",
  cie10: "Lista CIE-10 de la clínica",
};

const memoria = {};
const datos = (n) => (memoria[n] ||= CARGADORES[n]());
const indices = {};
const porClave = (n) =>
  (indices[n] ||= datos(n).reduce((m, i) => (m.has(i.clave) ? m : m.set(i.clave, i)), new Map()));

/** Ítem de un nomenclador por código exacto (con o sin puntos), o undefined. */
export const porCodigo = (n, codigo) => (CARGADORES[n] ? porClave(n).get(limpiarCodigo(codigo)) : undefined);

/** Deja primero las prácticas del módulo que coinciden y recorta el resto. */
function recortar(salida, raices, completo) {
  const lista = salida.practicas;
  if (completo || !lista || lista.length <= 8) return salida;
  const puntos = (t) => { const n = ` ${normalizar(t)}`; return raices.filter((g) => tiene(n, g)).length; };
  const orden = lista.map((t) => [t, puntos(t)]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);
  return { ...salida, practicas: orden, practicas_omitidas: lista.length - 8 };
}

export function buscarNomenclador(nomenclador, consulta) {
  const n = String(nomenclador || "").toLowerCase().trim();
  if (!CARGADORES[n]) return { error: `Nomenclador desconocido. Usá uno de: ${Object.keys(CARGADORES).join(", ")}.` };
  const texto = String(consulta || "").trim().slice(0, 200);
  if (!texto) return { error: "Falta la consulta." };
  const fuente = FUENTES[n];

  const clave = limpiarCodigo(texto);
  const pareceCodigo = /\d/.test(clave) && /^[A-Z]{0,2}\d{2,8}$/.test(clave);
  if (pareceCodigo) {
    const exacto = porClave(n).get(clave);
    const otros = datos(n).filter((i) => i !== exacto && i.clave.startsWith(clave)).slice(0, exacto ? 10 : 15);
    if (exacto || otros.length) {
      return {
        fuente, coincidencia: exacto ? "codigo exacto" : "codigos que empiezan igual",
        resultados: [...(exacto ? [exacto.salida] : []), ...otros.map((i) => recortar(i.salida, [], false))],
      };
    }
    return { fuente, resultados: [], mensaje: `El código ${texto} NO existe en ${fuente}.` };
  }

  const raices = [...new Set(normalizar(texto).split(" ").filter((w) => w && !VACIAS.has(w)).map(raiz))].map(equivalentesDe);
  if (!raices.length) return { fuente, resultados: [], mensaje: "Usá palabras más específicas." };

  const lista = datos(n);
  // Las palabras raras pesan más que las comunes ("tenorrafia" más que "mano").
  const peso = raices.map((r) => {
    const c = lista.reduce((s, i) => s + (tiene(i.texto, r) ? 1 : 0), 0);
    return c ? Math.log(1 + lista.length / c) : 0;
  });
  const total = peso.reduce((a, b) => a + b, 0);
  if (!total) return { fuente, resultados: [], mensaje: "Sin resultados. Probá sinónimos o palabras sueltas." };

  const puntuados = [];
  for (const i of lista) {
    let p = 0, aciertos = 0;
    raices.forEach((r, k) => {
      if (!tiene(i.texto, r)) return;
      aciertos += 1;
      p += peso[k] * (tiene(i.titulo, r) ? 1.3 : 1);
    });
    if (aciertos) puntuados.push({ i, p: p - i.titulo.length / 2000, aciertos });
  }
  puntuados.sort((a, b) => b.p - a.p);
  const conTodas = puntuados.filter((x) => x.aciertos === raices.length);
  const elegidos = (conTodas.length ? conTodas : puntuados).slice(0, n === "pami" ? 12 : 20);
  return {
    fuente,
    coincidencia: conTodas.length ? "todas las palabras" : "parcial: ninguna entrada tiene todas las palabras, probá también sinónimos",
    total: conTodas.length || puntuados.length,
    resultados: elegidos.map((x) => recortar(x.i.salida, raices, false)),
  };
}

export function reglasGeneralesPami() {
  const { meta } = (memoria.metaPami ||= { meta: archivo("pami-nomenclador.json").meta });
  return {
    fuente: FUENTES.pami,
    inclusiones_generales: meta.inclusionesGenerales,
    exclusiones_generales: meta.exclusionesGenerales,
  };
}

/* ---------- Control de la respuesta: los códigos de la tabla tienen que existir ---------- */

const celdas = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/[*`]/g, "").trim());
const cualNomenclador = (t) => {
  const s = normalizar(t);
  if (/\baoter\b/.test(s)) return "aoter";
  if (/\bpami\b/.test(s)) return "pami";
  if (/\bnbu\b|bioquimic/.test(s)) return "nbu";
  if (/\bnn\b|nacional/.test(s)) return "nn";
  return /cie/.test(s) ? "cie10" : null;
};

/** Códigos de las tablas y de la línea "Diagnóstico" que no existen en el nomenclador que dicen. */
export function codigosInexistentes(respuesta) {
  const malos = new Map();
  const revisar = (n, codigo) => {
    if (!porCodigo(n, codigo)) malos.set(`${n}:${codigo}`, { codigo, nomenclador: FUENTES[n] });
  };
  let cols = null;
  for (const linea of String(respuesta).split("\n")) {
    if (!linea.trim().startsWith("|")) {
      cols = null;
      if (/diagn[oó]stico/i.test(linea)) {
        for (const c of linea.match(/\b[A-Z]\d{2}(?:\.?\d)?\b/g) || []) revisar("cie10", c);
      }
      continue;
    }
    const fila = celdas(linea);
    if (!cols) {
      const t = fila.map(normalizar);
      cols = { codigo: t.indexOf("codigo"), nom: t.indexOf("nomenclador") };
      continue;
    }
    if (cols.codigo < 0) continue;
    const n = cualNomenclador(cols.nom >= 0 ? fila[cols.nom] : "");
    if (!n) continue;
    for (const c of (fila[cols.codigo] || "").match(/\b(?:[A-Z]{2}\.?\d{2}\.?\d{2}|[A-Z]\d{2}(?:\.\d)?|\d{2}\.\d{2}\.\d{2}|\d{3,8})\b/g) || []) revisar(n, c);
  }
  return [...malos.values()];
}

/** Porcentajes de la respuesta que no están en lo que se consultó ni en lo que escribió el usuario. */
export function porcentajesSinFuente(respuesta, consultado) {
  const leer = (t) => (String(t).match(/\d+(?:[.,]\d+)?\s?%/g) || []).map((p) => p.replace(/\s/g, "").replace(",", "."));
  const vistos = new Set(leer(consultado));
  return [...new Set(leer(respuesta))].filter((p) => !vistos.has(p));
}

/** ¿El número es un código PAMI? (hay códigos de 8 dígitos que parecen un DNI) */
export const esCodigoPami = (numero) => Boolean(porCodigo("pami", numero));
