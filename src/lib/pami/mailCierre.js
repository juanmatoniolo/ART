// Mail de cierre de circuito de un pedido de material QX a la droguería (pedido 2026-12-21).
// Destinatarios guardados en PAMI/config/cierreMaterial/destinatarios (por defecto pami@suizoargentina.com).
// Cada envío confirmado queda en PAMI/pacientes/{dni}/materiales/{id}/mailsCierre/{push} = { at, por, a }
// y sale en la línea de tiempo. El mail se abre armado en Gmail o en el correo de la PC: no hay envío automático.
import { ref, push, update } from "firebase/database";
import { db } from "@/lib/firebase";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";

export const DESTINATARIO_CIERRE = "pami@suizoargentina.com";
export const RUTA_DESTINATARIOS_CIERRE = "PAMI/config/cierreMaterial/destinatarios";

const limpio = (v) => String(v ?? "").trim();
export const nombrePaciente = (p) => [p?.apellido, p?.nombre].map(limpio).filter(Boolean).join(" ").toUpperCase();

const referencia = (p, m) => `${nombrePaciente(p)} DNI ${limpio(p?.dni)} AFILIADO ${limpio(p?.afiliado)} NUM SOL ${limpio(m?.nroSolicitud)}`;
/** CIERRE DE CIRCUITO BALBUENA ANTONIA NOELIA DNI 18086374 AFILIADO 150165680101/00 NUM SOL 2863907 */
export const asuntoCierre = (p, m) => `CIERRE DE CIRCUITO ${referencia(p, m)}`;
export const asuntoDevolucion = (p, m) => `RETIRO DE INSUMOS NO UTILIZADOS ${referencia(p, m)}`;

export const cuerpoCierre = (p, m) => [
  "Estimados:",
  "",
  "Por medio del presente, me dirijo a ustedes a fin de remitir la documentación correspondiente al cierre de circuito de la prestación en referencia.",
  "",
  `PTE: ${nombrePaciente(p)}`,
  `DNI: ${limpio(p?.dni)}`,
  `AFILIADO: ${limpio(p?.afiliado)}`,
  `NUM DE SOLICITUD: ${limpio(m?.nroSolicitud)}`,
  "",
  "Sin otro particular, y quedando a disposición por cualquier consulta, los saludo atte.",
  "",
  "Clínica de la Unión – Chajarí, Entre Ríos",
  "Sector PAMI",
].join("\n");

/** Pedido de retiro de insumos no usados. insumos: lista de texto; contacto: persona y teléfono de referencia. */
export const cuerpoDevolucion = (p, m, { insumos = [], contacto = "" } = {}) => {
  const lista = insumos.map(limpio).filter(Boolean);
  return [
    "Buenos días Estimada, mediante la presente, solicito el retiro de los insumos no utilizados para esta paciente en la cirugía.",
    "",
    `Paciente: ${nombrePaciente(p)} - DNI ${limpio(p?.dni)} - Afiliado ${limpio(p?.afiliado)}`,
    `Número de solicitud: ${limpio(m?.nroSolicitud)}`,
    "Domicilio completo: ROQUE SAENZ PEÑA 3335 - CLÍNICA DE LA UNIÓN - CHAJARÍ E.R",
    "Días y horarios de retiro: DE LUNES A VIERNES DE 8 HS A 12 HS",
    "Sector: ADMINISTRACION",
    `Persona y número de referencia: ${limpio(contacto)}`,
    "",
    ...(lista.length ? lista : [""]).map((x) => `- Insumo a retirar: ${x}`),
    "",
    "INSUMOS EN PERFECTO ESTADO SIN USO EN SUS RESPECTIVOS ENVASES",
    "",
    "Aguardo confirmación de retiro de insumos.",
    "",
    "Clínica de la Unión – Chajarí, Entre Ríos",
    "Sector PAMI",
  ].join("\n");
};

export const RUTA_DESTINATARIOS_DEVOLUCION = "PAMI/config/devolucionMaterial/destinatarios";

/** Datos que faltan para que el mail salga completo. */
export const faltanCierre = (p, m) => [
  !nombrePaciente(p) && "apellido y nombre",
  !limpio(p?.dni) && "DNI",
  !limpio(p?.afiliado) && "N° de afiliado",
  !limpio(m?.nroSolicitud) && "N° de solicitud",
].filter(Boolean);

export const mailsCierre = (m) => Object.entries(m?.mailsCierre || {}).map(([id, v]) => ({ ...v, id })).sort((a, b) => (a.at || 0) - (b.at || 0));

export async function registrarMailCierre(dni, m, { usuario = "sistema", destinatarios = [] } = {}) {
  const id = push(ref(db, `PAMI/pacientes/${dni}/materiales/${m.id}/mailsCierre`)).key;
  await update(ref(db, `PAMI/pacientes/${dni}/materiales/${m.id}`), {
    [`mailsCierre/${id}`]: { at: Date.now(), por: usuario, a: destinatarios.join(", ") },
    updatedAt: Date.now(),
    updatedBy: usuario,
  });
  sincronizarPacienteCoberturaSilencioso("PAMI", dni);
}
