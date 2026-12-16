// De quién es una foja quirúrgica o una plantilla.
// Desde 2026-12-16 cada foja y plantilla guarda `creadoPor: { uid, nombre }` del usuario que la hizo.
// Las anteriores no lo tienen: se asignan al médico cuyo nombre de usuario coincide con el cirujano
// (cada palabra del nombre, de 3 letras o más, es el comienzo de una palabra del cirujano;
// "Ale Fresco" coincide con "DR. FRESCO ALEJANDRO").
// Es un filtro de pantalla: las reglas de la base dejan leer fojaqx a todo MEDICO.

const normalizar = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\bDRA?\b\.?/g, " ")
    .replace(/[^A-Z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Datos a guardar en `creadoPor` (null sin sesión). */
export function creadoPorDe(usuario) {
  if (!usuario?.uid) return null;
  return { uid: usuario.uid, nombre: usuario.nombre || usuario.user || "" };
}

/** ¿El nombre del usuario coincide con el texto del cirujano? */
export function coincideCirujano(nombreUsuario, cirujano) {
  const palabras = normalizar(nombreUsuario).filter((p) => p.length >= 3);
  if (palabras.length === 0) return false;
  const delCirujano = normalizar(cirujano);
  return palabras.every((p) => delCirujano.some((c) => c.startsWith(p)));
}

/** ¿La foja o plantilla es del usuario? `cirujano` = texto del cirujano del registro. */
export function esDelUsuario(item, usuario, cirujano) {
  if (!usuario?.uid || !item) return false;
  const duenio = item.creadoPor?.uid;
  if (duenio) return duenio === usuario.uid;
  return coincideCirujano(usuario.nombre, cirujano);
}
