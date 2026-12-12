// Normalización de documentos para comparar pacientes (HC, CX, ingresos, PAMI, OS, privados).
//
// El mismo paciente puede estar cargado de varias formas:
//   "12.345.678"   "12345678"   "20-12345678-3"   "20123456783"   (CUIL completo)
//   "01.234.567"   "1234567"    "20-01234567-3"   "20-1234567-3"  (DNI de 7 dígitos, con o sin 0)
// dniCanon() las lleva todas al mismo valor: solo los dígitos del DNI, sin ceros a la izquierda.

export const onlyDigits = (v) => String(v ?? "").replace(/\D/g, "");

const PREFIJOS_CUIL = /^(20|23|24|27|30|33|34)/;

/** DNI canónico: dígitos del DNI (sacando prefijo y verificador del CUIL), sin ceros adelante. */
export function dniCanon(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  let d = "";
  // Formato con separadores: XX-NNNNNNNN-X (el del medio es el DNI)
  const partes = s.split(/[-\s/]+/).map(onlyDigits).filter(Boolean);
  if (partes.length === 3 && partes[0].length === 2 && partes[2].length === 1 && partes[1].length >= 6) {
    d = partes[1];
  } else {
    d = onlyDigits(s);
    if (d.length === 11) d = d.slice(2, 10); // CUIL completo
    else if (d.length === 10 && PREFIJOS_CUIL.test(d)) d = d.slice(2, 9); // CUIL con DNI de 7 sin el 0
  }
  return d.replace(/^0+/, "");
}

/** ¿Los dos documentos son del mismo DNI? (acepta CUIL, puntos, guiones y ceros adelante) */
export function mismoDni(a, b) {
  const x = dniCanon(a);
  return x.length >= 6 && x === dniCanon(b);
}

/** Alcanza para buscar: DNI de 6 a 8 dígitos o CUIL. */
export const dniBuscable = (raw) => dniCanon(raw).length >= 6;

/** Variantes de clave con las que pudo guardarse el DNI (con y sin 0 adelante). */
export function clavesDni(raw) {
  const c = dniCanon(raw);
  if (!c) return [];
  return [...new Set([c, c.padStart(8, "0")])];
}
