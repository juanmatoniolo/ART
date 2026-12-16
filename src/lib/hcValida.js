// Verificación de que un N° de HC corresponde al paciente (por DNI).
// Motivo (2026-12-15): un ingreso viejo tenía escrita a mano la HC de OTRO paciente y, al abrirlo,
// el formulario la mostraba como si fuera suya. Antes de mostrar o reutilizar una HC guardada en
// un ingreso se controla contra el registro de historias clínicas.
import { getShared } from "./dbCache";
import { mismoDni } from "./dni";

const FUENTES = {
  PISO: { path: "historias-clinicas", numero: (v) => v.historia_clinica, dni: (v) => v.dni || v.documento },
  UTI: { path: "historias-clinica-uti", numero: (v) => v.historia_clinica_1 || v.historia_clinica, dni: (v) => v.documento || v.dni },
};

const numeroCanon = (n) => String(n ?? "").replace(/\D/g, "").replace(/^0+/, "");

/**
 * Estado de la HC `numero` para el DNI `dni` (tipo "UTI" o cualquier otro = piso):
 *   { estado: "vacia" }        no hay número
 *   { estado: "ok" }           existe y es de este DNI
 *   { estado: "sinDni" }       existe pero la HC no tiene DNI cargado (no se puede confirmar)
 *   { estado: "otro", nombre } existe y es de OTRO paciente
 *   { estado: "noExiste" }     no está en el registro de historias clínicas
 *   { estado: "error" }        no se pudo leer (sin permiso o sin conexión)
 */
export async function verificarHC(numero, dni, tipo = "PISO") {
  const n = numeroCanon(numero);
  if (!n) return { estado: "vacia" };
  const f = FUENTES[tipo === "UTI" ? "UTI" : "PISO"];
  try {
    const snap = await getShared(f.path);
    const hallados = Object.values(snap.val() || {}).filter((v) => v && numeroCanon(f.numero(v)) === n);
    if (!hallados.length) return { estado: "noExiste" };
    if (hallados.some((v) => mismoDni(f.dni(v), dni))) return { estado: "ok" };
    const ajeno = hallados.find((v) => String(f.dni(v) || "").trim());
    if (ajeno) return { estado: "otro", nombre: ajeno.nombre_apellido || ajeno.nombre || "" };
    return { estado: "sinDni" };
  } catch {
    return { estado: "error" };
  }
}
