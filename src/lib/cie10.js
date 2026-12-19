// Lista CIE-10 en español en el navegador (public/archivos/cie10.json, 14.212 códigos; la misma que usa
// Consulta IA). Se descarga una sola vez, recién cuando alguien busca. No usa la IA ni la base.
const normalizar = (s) =>
  String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const VACIAS = new Set(["de", "del", "la", "las", "el", "los", "en", "y", "o", "a", "con", "por", "para", "un", "una", "al"]);
// Plural y género: "fracturas" = "fractura", "agudo" = "aguda"
const raiz = (w) => {
  if (w.length < 5 || /\d/.test(w)) return w;
  const r = w.replace(/(es|s)$/, "").replace(/[aeo]$/, "");
  return r.length >= 4 ? r : w;
};

// Cómo se dice en la clínica -> cómo figura en la CIE-10. Cada opción es un grupo de palabras.
const SINONIMOS = {
  cancer: ["tumor maligno", "carcinoma"],
  ca: ["tumor maligno", "carcinoma"],
  litiasis: ["litiasis", "calculo", "colelitiasis"],
  vesicular: ["vesicula", "colelitiasis"],
  acv: ["accidente vascular", "infarto cerebral"],
  hta: ["hipertension"],
  cadera: ["cadera", "cuello femur", "coxartrosis", "pertrocanteriana"],
  lca: ["ligamento cruzado"],
  menisco: ["menisco", "meniscos"],
  itu: ["infeccion vias urinarias"],
  epoc: ["pulmonar obstructiva cronica"],
  iam: ["infarto agudo miocardio"],
  rotador: ["rotador", "rotatorio"],
};
// Frases enteras con un nombre propio en la CIE-10
const FRASES = [
  [/\bartrosis (de )?(la )?rodillas?\b/, "gonartrosis"],
  [/\bartrosis (de )?(la )?caderas?\b/, "coxartrosis"],
];

let promesa = null;
export function cargarCie10() {
  promesa ||= fetch("/archivos/cie10.json")
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((d) => d.codigos.map(([codigo, descripcion]) => ({
      codigo, descripcion, clave: codigo.replace(".", "").toLowerCase(), texto: ` ${normalizar(descripcion)}`,
    })))
    .catch((e) => { promesa = null; throw e; }); // el próximo intento vuelve a descargar
  return promesa;
}

/** Busca por código ("M17.0", "m17") o por palabras, en cualquier orden. Devuelve { total, filas }. */
export function buscarCie10(lista, consulta, limite = 8) {
  const q = normalizar(consulta);
  if (!q) return { total: 0, filas: [] };
  const codigo = q.replace(/ /g, "");
  if (/^[a-z]\d{1,3}$/.test(codigo)) {
    const filas = lista.filter((x) => x.clave.startsWith(codigo));
    return { total: filas.length, filas: filas.slice(0, limite) };
  }
  const frase = FRASES.reduce((t, [de, a]) => t.replace(de, a), q);
  const grupos = frase.split(" ").filter((w) => !VACIAS.has(w))
    .map((w) => (SINONIMOS[w] || [w]).map((o) => o.split(" ").map(raiz)));
  if (!grupos.length) return { total: 0, filas: [] };
  const tiene = (t, p) => t.includes(` ${p}`);
  const primera = grupos[0];
  const halladas = [];
  for (const x of lista) {
    if (!grupos.every((opciones) => opciones.some((ps) => ps.every((p) => tiene(x.texto, p))))) continue;
    // Arriba lo que empieza con lo buscado y lo más corto (más general)
    const empieza = primera.some((ps) => x.texto.startsWith(` ${ps[0]}`));
    halladas.push([x, (empieza ? 0 : 1000) + x.texto.length]);
  }
  halladas.sort((a, b) => a[1] - b[1]);
  return { total: halladas.length, filas: halladas.slice(0, limite).map(([x]) => x) };
}

/** Texto que queda en el campo Diagnóstico. */
export const textoCie10 = (x) => `${x.codigo} - ${x.descripcion}`;
