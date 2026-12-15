// Datos de pacientes siempre en MAYÚSCULAS (pedido del usuario, 2026-12-15).
// Se aplica en un solo lugar: lib/firebaseDatabaseAuditada.js (todas las escrituras del navegador
// pasan por ahí) y en scripts/mayusculas.mjs (convierte lo que ya estaba cargado).
//
// Solo toca los campos de texto de la lista CAMPOS dentro de los nodos de pacientes (NODOS).
// No toca claves, ids, estados, códigos, fechas, emails, URLs ni documentación adjunta.

const NODOS = [
  /^pacientes\//,
  /^personas\//,
  /^atenciones\//,
  /^PAMI\/pacientes\//,
  /^OS\/pacientes\//,
  /^pacientes-privados\//,
  /^ingresos-pacientes\//,
  /^historias-clinicas\//,
  /^historias-clinica-uti\//,
  /^habitaciones\/(camas|historial)\/.+\/paciente\//,
  /^movimientos-camas\/[^/]+\/paciente\//,
];

// Partes que no se tocan aunque estén dentro de un paciente
const EXCLUIR = new Set(["medicamentos", "documentacion", "prestador", "presupuestos", "alertas", "claves", "auditoria"]);

export const CAMPOS = new Set([
  "apellido", "nombre", "nombres", "nombreCompleto", "nombre_apellido", "apellidoNombre",
  "calle", "domicilio", "direccion", "localidad", "provincia", "ciudad", "barrio", "piso", "depto",
  "obraSocial", "OS", "os", "obra_social", "coberturaNombre",
  "afiliado", "afiliadoPaciente", "nroSiniestro",
  "lugarNacimiento", "nacimiento-paciente", "nacimientoPaciente",
  "parentezco", "parentesco",
  "diagnostico", "medico", "medicoSolicitante",
]);

const aplica = (ruta) => NODOS.some((re) => re.test(ruta)) && !ruta.split("/").some((seg) => EXCLUIR.has(seg));
const esObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Devuelve el valor a escribir en `ruta` (sin "/" adelante) con los campos de texto de pacientes
 * en mayúsculas. Lo demás queda igual (mismo objeto si no hay nada que cambiar).
 */
export function aMayusculas(ruta, valor) {
  const r = String(ruta || "").replace(/^\/+|\/+$/g, "");
  if (typeof valor === "string") {
    const campo = r.slice(r.lastIndexOf("/") + 1);
    if (!CAMPOS.has(campo) || !aplica(r)) return valor;
    const up = valor.toLocaleUpperCase("es-AR");
    return up === valor ? valor : up;
  }
  if (!esObjeto(valor)) return valor;
  let cambio = false;
  const out = {};
  for (const [k, v] of Object.entries(valor)) {
    const nv = aMayusculas(r ? `${r}/${k}` : k, v);
    if (nv !== v) cambio = true;
    out[k] = nv;
  }
  return cambio ? out : valor;
}

/** Igual para un update multi-ruta: { "a/b": v, ... } relativo a `ruta`. */
export function aMayusculasUpdate(ruta, valores) {
  if (!esObjeto(valores)) return valores;
  const base = String(ruta || "").replace(/^\/+|\/+$/g, "");
  let cambio = false;
  const out = {};
  for (const [k, v] of Object.entries(valores)) {
    const full = [base, String(k).replace(/^\/+|\/+$/g, "")].filter(Boolean).join("/");
    const nv = aMayusculas(full, v);
    if (nv !== v) cambio = true;
    out[k] = nv;
  }
  return cambio ? out : valores;
}
