// Buscador general de pacientes: une el padrón de pacientes generales (`personas`) con las
// historias clínicas de piso y UTI. Un resultado por persona (agrupado por DNI canónico).
// No dice a qué cobertura pertenece: eso se elige en cada ingreso (un siniestro u obra social
// puede cerrarse o cambiar).
import { getShared } from "./dbCache";
import { dniCanon, onlyDigits } from "./dni";
import { normalizarFecha, partesFecha } from "./fechas";

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const dniValido = (c) => c.length >= 6 && c.length <= 9 && !/^(\d)\1+$/.test(c);

const HC_NODOS = [
  { tipo: "piso", path: "historias-clinicas", nombre: (v) => v.nombre_apellido || v.nombre, dni: (v) => v.dni || v.documento, numero: (v) => v.historia_clinica ?? v.historiaClinica ?? v.hc },
  { tipo: "uti", path: "historias-clinica-uti", nombre: (v) => v.nombre || v.nombre_apellido, dni: (v) => v.documento || v.dni, numero: (v) => v.historia_clinica_1 ?? v.historia_clinica ?? v.historiaClinica },
];

/** "PEREZ JUAN CARLOS" -> { apellido: "PEREZ", nombre: "JUAN CARLOS" } (mismo criterio que Admisión). */
export function partirNombre(completo) {
  const partes = String(completo || "").trim().toUpperCase().split(/\s+/).filter(Boolean);
  return { apellido: partes[0] || "", nombre: partes.slice(1).join(" ") };
}

async function leerTodo() {
  const [personas, ...hcs] = await Promise.all([
    getShared("personas").then((s) => s.val() || {}).catch(() => ({})),
    ...HC_NODOS.map((n) => getShared(n.path).then((s) => s.val() || {}).catch(() => ({}))),
  ]);
  return { personas, hcs };
}

/**
 * Agrupa personas + HC en fichas { id, apellido, nombre, dni, hcPiso: [], hcUti: [], persona, updatedAt }.
 * `filtro(texto nombre, dni canónico, números de HC)` decide qué entra (así no se arman las 35.000).
 */
function agrupar({ personas, hcs }, filtro) {
  const mapa = new Map();
  const ficha = (id) => {
    if (!mapa.has(id)) mapa.set(id, { id, apellido: "", nombre: "", dni: "", hcPiso: [], hcUti: [], persona: null, updatedAt: 0 });
    return mapa.get(id);
  };

  for (const [id, p] of Object.entries(personas)) {
    if (!p || typeof p !== "object") continue;
    const dni = dniCanon(p.dni || (id.startsWith("SD-") ? "" : id));
    const nombre = `${p.apellido || ""} ${p.nombre || ""}`;
    const hcs = [p.hcPiso, p.hcUti].filter(Boolean).map(String);
    if (!filtro(nombre, dni, hcs)) continue;
    const f = ficha(dniValido(dni) ? dni : `P-${id}`);
    Object.assign(f, { apellido: p.apellido || "", nombre: p.nombre || "", dni: dniValido(dni) ? dni : "", persona: { id, ...p } });
    f.updatedAt = Math.max(f.updatedAt, Number(p.updatedAt || 0));
    if (p.hcPiso) f.hcPiso.push(String(p.hcPiso));
    if (p.hcUti) f.hcUti.push(String(p.hcUti));
  }

  HC_NODOS.forEach((n, i) => {
    for (const [key, v] of Object.entries(hcs[i])) {
      if (!v || typeof v !== "object") continue;
      const numero = onlyDigits(n.numero(v));
      const nombre = String(n.nombre(v) || "");
      const dni = dniCanon(n.dni(v));
      if (!filtro(nombre, dni, numero ? [numero] : [])) continue;
      const f = ficha(dniValido(dni) ? dni : `HC-${n.tipo}-${key}`);
      if (!f.apellido && !f.nombre) Object.assign(f, partirNombre(nombre));
      if (!f.dni && dniValido(dni)) f.dni = dni;
      const lista = n.tipo === "piso" ? f.hcPiso : f.hcUti;
      if (numero && !lista.includes(numero)) lista.push(numero);
      f.updatedAt = Math.max(f.updatedAt, Number(v.modifiedAt || v.createdAt || 0));
    }
  });
  return [...mapa.values()];
}

/**
 * Busca por apellido y nombre (palabras en cualquier orden), DNI (con o sin puntos, CUIL, sin el 0)
 * o número de HC. Sin texto: los últimos `max` pacientes generales modificados.
 */
export async function buscarGeneral(texto, max = 30) {
  const datos = await leerTodo();
  const q = String(texto || "").trim();
  if (!q) {
    return agrupar({ personas: datos.personas, hcs: HC_NODOS.map(() => ({})) }, () => true)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, max);
  }
  const soloNumeros = !/[a-zA-ZñÑ]/.test(q);
  const qDni = dniCanon(q);
  const qNum = onlyDigits(q);
  const palabras = sinTildes(q).split(/\s+/).filter(Boolean);

  const filtro = soloNumeros
    ? (_n, dni, hcs) => (qNum.length >= 3 && (dni.includes(qDni || qNum) || hcs.includes(qNum)))
    : (nombre) => {
      const n = sinTildes(nombre);
      return palabras.every((w) => n.includes(w));
    };
  if (soloNumeros && qNum.length < 3) return [];

  const exacta = (f) => {
    if (soloNumeros) return f.dni === qDni || f.hcPiso.includes(qNum) || f.hcUti.includes(qNum);
    const pal = sinTildes(`${f.apellido} ${f.nombre}`).split(/\s+/);
    return palabras.every((w) => pal.includes(w));
  };
  return agrupar(datos, filtro)
    .map((f) => ({ ...f, exacta: exacta(f) }))
    .sort((a, b) => Number(b.exacta) - Number(a.exacta) || Number(Boolean(b.persona)) - Number(Boolean(a.persona)) || `${a.apellido} ${a.nombre}`.localeCompare(`${b.apellido} ${b.nombre}`, "es"))
    .slice(0, max);
}

/** Ficha general de un DNI (padrón + HC) o null. Para completar la carga manual al escribir el DNI. */
export async function fichaPorDni(dni) {
  const c = dniCanon(dni);
  if (!dniValido(c)) return null;
  const lista = agrupar(await leerTodo(), (_n, d) => d === c);
  return lista.find((f) => f.dni === c) || null;
}

const sexoCorto = (s) => {
  const x = String(s || "").trim().toUpperCase()[0] || "";
  return ["M", "F", "X"].includes(x) ? x : "";
};

/**
 * Ficha general -> campos del formulario de ingreso. Solo devuelve los que tienen valor.
 * `tipoHC` (PISO | UTI) elige qué número de HC proponer.
 */
export function camposDesdeFicha(g, tipoHC = "PISO") {
  const p = g.persona || {};
  const fam = p.familiar || {};
  const hc = tipoHC === "UTI" ? g.hcUti[0] : g.hcPiso[0];
  const datos = {
    tipoDoc: g.dni ? "DNI" : "",
    documento: g.dni,
    apellido: g.apellido,
    nombre: g.nombre,
    sexo: sexoCorto(p.sexo),
    nacimiento: p.nacimiento || "",
    telefono: p.telefono || "",
    calle: p.calle || "",
    numero: p.numero || "",
    piso: p.piso || "",
    depto: p.depto || "",
    localidad: p.localidad || "",
    provincia: p.provincia || "",
    cp: p.cp || "",
    lugarNacimiento: p.lugarNacimiento || "",
    famNombre: fam.nombre || "",
    famParentezco: fam.parentesco || fam.parentezco || "",
    famTelefono: fam.telefono || "",
    historiaClinica: hc || "",
  };
  return Object.fromEntries(Object.entries(datos).filter(([, v]) => String(v ?? "").trim()));
}

/**
 * Ficha general -> cambios para el formulario de Internaciones (app/ingresos y sus copias de admin y
 * administrador: campos trabajador*, familiar*, historiaClinica). Solo pisa lo que la ficha trae.
 * `tipoIngreso` (PISO | UTI | CX) elige la HC: UTI usa la de UTI, el resto la de piso.
 */
export function camposIngresoDesdeFicha(g, tipoIngreso = "PISO") {
  const c = camposDesdeFicha(g, tipoIngreso === "UTI" ? "UTI" : "PISO");
  const nac = partesFecha(c.nacimiento);
  const doc = onlyDigits(c.documento);
  const dni = doc.length === 11 ? `${doc.slice(0, 2)}-${doc.slice(2, 10)}-${doc.slice(10)}`
    : doc ? doc.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "";
  const m = {
    trabajadorApellido: c.apellido, trabajadorNombre: c.nombre, trabajadorDni: dni, trabajadorSexo: c.sexo,
    trabajadorNacimiento: c.nacimiento ? normalizarFecha(c.nacimiento) : "",
    trabajadorNacimientoDia: c.nacimiento ? nac.dia : "", trabajadorNacimientoMes: c.nacimiento ? nac.mes : "",
    trabajadorNacimientoAnio: c.nacimiento ? nac.anio : "",
    trabajadorTelefono: c.telefono, trabajadorCalle: c.calle, trabajadorNumero: c.numero, trabajadorPiso: c.piso,
    trabajadorDepto: c.depto, trabajadorLocalidad: c.localidad, trabajadorProvincia: c.provincia, trabajadorCP: c.cp,
    trabajadorLugarNacimiento: c.lugarNacimiento,
    familiarNombre: c.famNombre, familiarParentezco: c.famParentezco, familiarTelefono: c.famTelefono,
    historiaClinica: c.historiaClinica,
  };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => String(v ?? "").trim()));
}
