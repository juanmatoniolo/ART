// Días de internación que se cobran (regla de la clínica, 2026-12-14):
// el primer día va desde el ingreso hasta las 10:00 del día siguiente; cada vez que se pasan
// las 10:00 (aunque sea por minutos) se cobra un día más. Mínimo: 1 día.
// Ej.: ingresa el lunes 22:00 -> hasta el martes 10:00 es 1 día; el martes 10:30 ya son 2.

export const HORA_CORTE = 10;
const DIA = 24 * 60 * 60 * 1000;

/** Primer corte: las 10:00 del día siguiente al ingreso (hora local). */
function primerCorte(desde) {
  const d = new Date(desde);
  d.setDate(d.getDate() + 1);
  d.setHours(HORA_CORTE, 0, 0, 0);
  return d.getTime();
}

/** Días a cobrar entre `desde` y `hasta` (timestamps en ms). Sin `desde` devuelve 0. */
export function diasInternacion(desde, hasta) {
  const ini = Number(desde);
  const fin = Number(hasta);
  if (!ini || !fin) return 0;
  const corte = primerCorte(ini);
  if (fin <= corte) return 1;
  return 1 + Math.ceil((fin - corte) / DIA);
}

/** Próximo corte de las 10:00 en que se suma un día (para avisar "si sigue después de..."). */
export function proximoCorte(desde, ahora) {
  const corte = primerCorte(desde);
  if (ahora <= corte) return corte;
  return corte + Math.ceil((ahora - corte) / DIA) * DIA;
}

/** "1 día" / "5 días" */
export const textoDias = (n) => `${n} ${n === 1 ? "día" : "días"}`;

// Días corridos (lo que se muestra en cada cama, pedido del usuario 2026-12-14): cambios de fecha
// entre la entrada y la salida. Ej.: entra el 14 a las 22:00 y sale el 16 a las 9:00 -> 2 días.
// Es aditivo entre estadías seguidas (traslados), así los días de piso + UTI suman el total.
function inicioDia(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Días corridos entre dos momentos (sin mínimo: un traslado el mismo día da 0). */
export function diasCorridosExactos(desde, hasta) {
  if (!desde || !hasta) return 0;
  return Math.max(0, Math.round((inicioDia(hasta) - inicioDia(desde)) / DIA));
}

/** Días corridos de una estadía completa: mínimo 1. */
export const diasCorridos = (desde, hasta) => (desde && hasta ? Math.max(1, diasCorridosExactos(desde, hasta)) : 0);

/**
 * Reparte los días corridos de una internación (estadías seguidas, ordenadas) en piso y UTI.
 * estadias: [{ tipo: "PISO" | "UTI", desde, hasta }]. Devuelve { piso, uti, total }.
 */
export function diasPorTipo(estadias) {
  const r = { piso: 0, uti: 0, total: 0 };
  if (!estadias?.length) return r;
  for (const e of estadias) {
    const n = diasCorridosExactos(e.desde, e.hasta);
    if (e.tipo === "UTI") r.uti += n;
    else r.piso += n;
  }
  r.total = r.piso + r.uti;
  if (r.total === 0) {
    // Internación de un solo día: va al tipo de la última estadía
    if (estadias[estadias.length - 1].tipo === "UTI") r.uti = 1;
    else r.piso = 1;
    r.total = 1;
  }
  return r;
}

/** Clave del paciente para unir las estadías de una misma internación (traslados). */
export const clavePaciente = (p) =>
  String(p?.ingresoId || p?.dni || p?.documento || p?.nombre || "").trim().toUpperCase() || null;

/** Margen para considerar seguidas dos estadías (egreso de una cama e ingreso a la otra). */
export const UNION_MS = 10 * 60 * 1000;
