// Qué coberturas de pacientes ve cada rol (pedido del usuario, 2026-12-15):
//   - ART (id ADMINISTRADOR): solo pacientes ART.
//   - PAMI: solo pacientes PAMI.
//   - Obras sociales (id OS): solo pacientes de obra social.
//   - Admisión (MESA_ENTRADA, RECEPCION), Enfermería, UTI, Médicos, ROOT y SUPERROOT: todas.
// Las reglas de la base (lib/permissions.js) cierran los nodos propios de cada cobertura;
// esto filtra en pantalla lo que vive en nodos compartidos (camas, ingresos).
// Coberturas: "ART" | "PAMI" | "OS" | "PRIVADO".

import { siglaCobertura } from "./ingresoUnico";

const TODAS = ["ART", "PAMI", "OS", "PRIVADO"];
const VEN_TODO = ["ROOT", "ADM", "MESA_ENTRADA", "RECEPCION", "ENFERMERO", "UTI", "MEDICO"];
const POR_ROL = { ADMINISTRADOR: "ART", PAMI: "PAMI", OS: "OS" };

/** Coberturas que pueden ver los roles (lista; las 4 si alguno ve todo). */
export function coberturasPermitidas(roles = []) {
  if (roles.some((r) => VEN_TODO.includes(r))) return TODAS;
  return TODAS.filter((c) => roles.some((r) => POR_ROL[r] === c));
}

/** Cobertura ("ART" | "PAMI" | "OS" | "PRIVADO" | "") de una cama, ingreso o registro con origen/cobertura/OS. */
export function coberturaDe(p) {
  if (!p) return "";
  const sigla = siglaCobertura({ origen: p.origen?.cobertura || p.origen, cobertura: p.cobertura || p.OS });
  return sigla === "P" ? "PRIVADO" : sigla;
}

/** ¿Los roles pueden ver un paciente de esta cobertura? Sin cobertura conocida: solo quien ve todo. */
export function puedeVerPaciente(roles, p) {
  const permitidas = coberturasPermitidas(roles);
  if (permitidas.length === TODAS.length) return true;
  const c = coberturaDe(p);
  return Boolean(c) && permitidas.includes(c);
}

/** ¿Ve los valores y convenios de ART en Nomencladores? PAMI, OS y el resto no los usan. */
export const veConveniosArt = (roles = []) => roles.some((r) => ["ROOT", "ADM", "ADMINISTRADOR"].includes(r));
