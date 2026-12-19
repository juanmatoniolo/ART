// Búsqueda en los nomencladores locales para la Consulta IA (solo servidor).
// Los JSON se leen una vez por instancia y se indexan en memoria.
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

const ARCHIVOS = path.join(process.cwd(), "public", "archivos");
const ASISTENTE = path.join(process.cwd(), "asistente");

export const NOMENCLADORES = ["pami", "nn", "aoter", "nbu", "cie10"];

const norm = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const soloDigitos = (s) => String(s ?? "").replace(/[^0-9a-z]/gi, "").toLowerCase();

async function leerJson(dir, nombre) {
  return JSON.parse(await fs.readFile(path.join(dir, nombre), "utf8"));
}

function entrada(codigo, descripcion, datos, textoExtra = "") {
  return {
    codigo: String(codigo ?? ""),
    descripcion: String(descripcion ?? ""),
    datos,
    _codigo: soloDigitos(codigo),
    _texto: norm(`${codigo} ${descripcion} ${textoExtra}`),
  };
}

async function construirIndice() {
  const [pami, nn, aoter, nbu, cie10] = await Promise.all([
    leerJson(ARCHIVOS, "pami-nomenclador.json"),
    leerJson(ARCHIVOS, "NomecladorNacional.json"),
    leerJson(ARCHIVOS, "Nomeclador_AOTER.json"),
    leerJson(ARCHIVOS, "NomecladorBioquimica.json"),
    leerJson(ASISTENTE, "cie10_pami_abreviado.json"),
  ]);

  const indice = {
    pami: [
      ...pami.items.map((i) =>
        entrada(
          i.codigo,
          i.descripcion,
          {
            seccion: [i.seccion, i.subseccion, i.subsubseccion].filter(Boolean).join(" > "),
            pagina: i.pagina,
            ...(i.detalle ? { detalle: i.detalle } : {}),
          },
          `${i.subseccion || ""} ${i.subsubseccion || ""} ${(i.detalle?.practicas || []).join(" ")}`
        )
      ),
      ...(pami.modulosSinListado || []).map((m) =>
        entrada(
          m.codigo,
          m.titulo,
          { pagina: m.pagina, detalle: { practicas: m.practicas, incluye: m.incluye, excluye: m.excluye, notas: m.notas } },
          (m.practicas || []).join(" ")
        )
      ),
    ],
    nn: nn.flatMap((cap) =>
      cap.practicas.map((p) =>
        entrada(
          p.codigo,
          p.descripcion,
          {
            capitulo: p.capitulo_descripcion || cap.descripcion,
            subcapitulo: p.subcapitulo_descripcion,
            galenos_honorarios: p.q_gal,
            unidades_gasto: p.gto,
          },
          p.subcapitulo_descripcion
        )
      )
    ),
    aoter: aoter.practicas.flatMap((g) =>
      g.practicas.map((p) =>
        entrada(p.codigo, p.descripcion, { region: g.region_nombre, complejidad: g.complejidad }, g.region_nombre)
      )
    ),
    nbu: nbu.practicas.map((p) =>
      entrada(p.codigo, p.practica_bioquimica, {
        unidad_bioquimica: p.unidad_bioquimica,
        urgencia: p.urgencia,
        ...(p.nota_N_I ? { nota: p.nota_N_I } : {}),
      })
    ),
    cie10: cie10.diagnosticos.map((d) =>
      entrada(d.codigo, d.descripcion, { capitulo: d.capitulo, ...(d.corregido ? { nota: d.corregido } : {}) }, d.capitulo)
    ),
  };

  const reglasPami = {
    fuente: pami.meta?.fuente,
    inclusionesGenerales: pami.meta?.inclusionesGenerales || [],
    exclusionesGenerales: pami.meta?.exclusionesGenerales || [],
  };

  const fuentes = {
    pami: pami.meta?.fuente,
    nn: "Nomenclador Nacional de Prestaciones Médicas",
    aoter: `${aoter.nomenclador?.nombre} (${aoter.nomenclador?.edicion}, ${aoter.nomenclador?.["año"]})`,
    nbu: nbu.metadata?.version,
    cie10: cie10.fuente,
  };

  return { indice, reglasPami, fuentes };
}

let cache = null;
function datos() {
  if (!cache) cache = construirIndice().catch((err) => ((cache = null), Promise.reject(err)));
  return cache;
}

/**
 * Busca por código o por palabras (sin importar tildes ni mayúsculas).
 * Un resultado suma un punto por palabra encontrada; el código exacto va primero.
 */
export async function buscarEnNomenclador(nomenclador, consulta, max = 15) {
  const { indice, fuentes } = await datos();
  const lista = indice[nomenclador];
  if (!lista) throw new Error(`Nomenclador desconocido: ${nomenclador}`);

  const q = norm(consulta).trim();
  const qCodigo = soloDigitos(consulta);
  const palabras = q.split(/[^a-z0-9.]+/).filter((p) => p.length >= 3 || /\d/.test(p));
  if (!palabras.length && !qCodigo) return { fuente: fuentes[nomenclador], resultados: [] };

  const puntuados = [];
  for (const e of lista) {
    let puntos = 0;
    if (qCodigo && e._codigo === qCodigo) puntos += 100;
    else if (qCodigo.length >= 3 && e._codigo.startsWith(qCodigo)) puntos += 20;
    for (const p of palabras) if (e._texto.includes(p)) puntos += 1;
    if (puntos > 0) puntuados.push([puntos, e]);
  }
  puntuados.sort((a, b) => b[0] - a[0]);

  const limite = Math.min(Math.max(Number(max) || 15, 1), 30);
  return {
    fuente: fuentes[nomenclador],
    total_coincidencias: puntuados.length,
    resultados: puntuados.slice(0, limite).map(([, e]) => ({
      codigo: e.codigo,
      descripcion: e.descripcion,
      ...e.datos,
    })),
  };
}

export async function reglasGeneralesPami() {
  return (await datos()).reglasPami;
}
