// Circuito de un paciente PAMI (pedido 2026-12-17). Solo cálculos: no lee ni escribe la base.
//
//   Paciente cargado -> OP solicitada -> OP preactivada ("Adjuntar FOJA": se puede operar, plazo de 30 días)
//   -> se opera y se sube la foja -> OP activada -> circuito cerrado ("P", pasar) -> facturar
//
// La cirugía o la internación se pueden cargar antes que la OP (urgencia) y vincularse después.
// Las pantallas usan tres estados de OP; en la base siguen los ids de siempre (ESTADOS_OP).
import { mismoDni } from "../dni";
import { normalizarFecha, fechaTexto, edadTexto } from "../fechas";

const lista = (obj) => Object.entries(obj || {}).filter(([, v]) => v && typeof v === "object").map(([id, v]) => ({ id, ...v }));
const DIA = 86400000;

export const hoyISO = () => normalizarFecha(new Date());

/** Días entre dos fechas AAAA-MM-DD (null si falta alguna). Usa UTC para no depender del huso. */
export function diasEntre(desde, hasta) {
  const a = normalizarFecha(desde), b = normalizarFecha(hasta);
  if (!a || !b) return null;
  const ms = (iso) => Date.UTC(...iso.split("-").map((n, i) => Number(n) - (i === 1 ? 1 : 0)));
  return Math.round((ms(b) - ms(a)) / DIA);
}

export const diasTexto = (n) => (n === null || n < 0 ? "" : n === 0 ? "hoy" : n === 1 ? "1 día" : `${n} días`);

/* ───────────── OP ───────────── */

export const ESTADO_OP_VISIBLE = {
  pendiente: { label: "Solicitada, sin autorizar", tono: "espera" },
  preactivada: { label: "Preactivada (adjuntar foja)", tono: "info" },
  activada: { label: "Activada", tono: "ok" },
  rechazada: { label: "Rechazada", tono: "mal" },
};

/** Días que da PAMI para operar desde la preactivación ("Adjuntar FOJA"). */
export const PLAZO_PREACTIVACION = 30;

/**
 * "pendiente" | "preactivada" | "activada" | "rechazada".
 * Preactivada (estado "preactivado", desde 2026-12-23): PAMI la autorizó con "Adjuntar FOJA"; el médico
 * puede operar dentro de los 30 días y, con la foja subida, se activa del todo.
 * "pasado" es un caso viejo: antes el sistema lo ponía solo al cargar la cirugía o la internación,
 * sin que nadie registrara la autorización. Esas OP siguen pendientes hasta que se marquen activadas.
 */
export function estadoOP(op = {}) {
  if (op.estado === "rechazado") return "rechazada";
  if (op.estado === "aceptado" || op.estado === "culminado" || op.fechaAutorizacion) return "activada";
  if (op.estado === "preactivado") return "preactivada";
  if (op.estado === "pasado") {
    const h = Object.values(op.historial || {});
    if (h.some((x) => x?.estado === "aceptado")) return "activada";
    const ultimo = h.filter((x) => x?.estado === "pasado").pop();
    const automatico = !ultimo || /cirug[ií]a realizada|internaci[oó]n iniciada/i.test(ultimo.nota || "");
    return automatico ? "pendiente" : "activada";
  }
  return "pendiente";
}

export const fechaOP = (op) => normalizarFecha(op?.fechaSolicitud) || normalizarFecha(Number(op?.createdAt)) || "";
export const textoOP = (op) => String(op?.descripcion || op?.diagnostico || "").trim();
export const codigosOP = (op) => Object.values(op?.codigosSolicitados || {}).filter(Boolean);

/** Fecha en que se activó. Si no se cargó, la del cambio de estado en el historial. */
export function fechaActivacion(op) {
  if (estadoOP(op) !== "activada") return "";
  const cambio = Object.values(op.historial || {}).find((h) => h?.estado === "aceptado");
  return normalizarFecha(op.fechaAutorizacion) || normalizarFecha(Number(cambio?.fecha)) || "";
}

/** Día de la preactivación (queda guardado aunque después se active). */
export function fechaPreactivacion(op) {
  if (!["preactivada", "activada"].includes(estadoOP(op))) return "";
  return normalizarFecha(op.fechaPreactivacion) || "";
}

/** Último día para operar: preactivación + 30 días. */
export function venceOP(op) {
  const f = fechaPreactivacion(op);
  if (!f) return "";
  const [a, m, d] = f.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + PLAZO_PREACTIVACION)).toISOString().slice(0, 10);
}

/** Días que quedan para operar (negativo si venció). Solo para preactivadas. */
export const diasParaVencer = (op, hoy = hoyISO()) => (estadoOP(op) === "preactivada" ? diasEntre(hoy, venceOP(op)) : null);

/** "Vence el 22/01/2027 · faltan 12 días", "Vence hoy", "Venció el ... (hace 3 días)". */
export function textoVencimiento(op, hoy = hoyISO()) {
  const v = venceOP(op);
  const n = diasParaVencer(op, hoy);
  if (!v || n === null) return "";
  if (n > 0) return `Vence el ${fechaTexto(v)} · ${n === 1 ? "falta 1 día" : `faltan ${n} días`}`;
  if (n === 0) return "Vence hoy";
  return `Venció el ${fechaTexto(v)} (hace ${diasTexto(-n)})`;
}

/** Días desde que se generó la OP hasta que se activó (o se preactivó, o hasta hoy si sigue pendiente). */
export function diasOP(op, hoy = hoyISO()) {
  const e = estadoOP(op);
  if (e === "pendiente") return diasEntre(fechaOP(op), hoy);
  if (e === "preactivada") return diasEntre(fechaOP(op), fechaPreactivacion(op));
  return e === "activada" ? diasEntre(fechaOP(op), fechaActivacion(op)) : null;
}

export const opsDe = (p) => lista(p?.ops);
/** Reclamos enviados a PAMI por una OP (PAMI/pacientes/{dni}/ops/{id}/reclamos/{push}: { at, por, a }), el último al final. */
export const reclamosOP = (op) => lista(op?.reclamos).sort((a, b) => (a.at || 0) - (b.at || 0));
/** OP solicitadas que PAMI todavía no autorizó (las que se reclaman y van al Excel). */
export const opsPendientes = (p) => opsDe(p).filter((o) => estadoOP(o) === "pendiente").sort((a, b) => fechaOP(a).localeCompare(fechaOP(b)));
/** OP preactivadas, la que vence primero arriba. */
export const opsPreactivadas = (p) => opsDe(p).filter((o) => estadoOP(o) === "preactivada").sort((a, b) => venceOP(a).localeCompare(venceOP(b)));
/** OP activadas, la activada hace más tiempo arriba. */
export const opsActivadas = (p) => opsDe(p).filter((o) => estadoOP(o) === "activada").sort((a, b) => fechaActivacion(a).localeCompare(fechaActivacion(b)));

/* ───────────── Material quirúrgico (aparte de la OP) ───────────── */

export const ESTADO_MATERIAL = {
  pendiente: { label: "Sin autorizar", tono: "espera" },
  autorizado: { label: "Autorizado, no llegó", tono: "info" },
  parcial: { label: "Llegó una parte", tono: "espera" },
  llegado: { label: "Llegó todo", tono: "ok" },
  rechazado: { label: "Rechazado", tono: "mal" },
  devuelto: { label: "Devuelto", tono: "neutro" },
};

/** Entregas recibidas, de la primera a la última. */
export const llegadasMaterial = (m) => lista(m?.llegadas).sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.at || 0) - (b.at || 0));

/** Si llegó manda lo que llegó, aunque nadie haya marcado la autorización. */
export function estadoMaterial(m = {}) {
  if (m.devuelto) return "devuelto";
  const l = llegadasMaterial(m);
  if (l.some((x) => x.completo)) return "llegado";
  if (l.length) return "parcial";
  if (m.rechazado) return "rechazado";
  return m.fechaAutorizacion ? "autorizado" : "pendiente";
}

export const fechaMaterial = (m) => normalizarFecha(m?.fechaSolicitud) || normalizarFecha(Number(m?.createdAt)) || "";
export const materialesDe = (p) => lista(p?.materiales).sort((a, b) => fechaMaterial(a).localeCompare(fechaMaterial(b)));
/** Pedidos que todavía no llegaron completos (los rechazados no cuentan). */
export const materialesEnEspera = (p) => materialesDe(p).filter((m) => ["pendiente", "autorizado", "parcial"].includes(estadoMaterial(m)));
export const esperaMaterial = (p) => !circuitoCerrado(p) && materialesEnEspera(p).length > 0;

/* ───────────── Circuito ───────────── */

/** Motivos de cierre que se ofrecen. "cerrado" (circuito terminado) queda solo para los cierres viejos. */
export const MOTIVOS_CIERRE = [
  { id: "alta", label: "Egreso", ayuda: "Terminó el tratamiento o se fue de alta." },
  { id: "derivado", label: "Derivación", ayuda: "Se derivó a otro prestador o institución." },
  { id: "fallecido", label: "Óbito", ayuda: "El paciente falleció." },
];
const ETIQUETA_CIERRE = { cerrado: "Circuito terminado", ...Object.fromEntries(MOTIVOS_CIERRE.map((m) => [m.id, m.label])) };

/** Cerrado = egreso ("alta"), derivación, óbito ("fallecido") o "cerrado" (viejo). Sin estado (todos los viejos) = activo. */
export const circuitoCerrado = (p) => Object.hasOwn(ETIQUETA_CIERRE, p?.estado ?? "");
/** Texto del motivo de cierre ("Egreso", "Derivación", "Óbito"), o "" si está activo. */
export const motivoCierre = (p) => ETIQUETA_CIERRE[p?.estado] || "";
/** "Cerrado por egreso el 12/12/2026" */
export function textoCierre(p) {
  const m = motivoCierre(p);
  if (!m) return "";
  const f = p?.estadoCambiado?.fecha ? ` el ${fechaTexto(p.estadoCambiado.fecha)}` : "";
  return p.estado === "cerrado" ? `Circuito terminado${f}` : `Cerrado por ${m.toLowerCase()}${f}`;
}

/** Tiene una OP solicitada sin autorizar; los circuitos cerrados no cuentan. */
export const esperaActivacion = (p) => !circuitoCerrado(p) && opsPendientes(p).length > 0;
/** Tiene una OP preactivada (se opera y se sube la foja para activarla). */
export const esperaFoja = (p) => !circuitoCerrado(p) && opsPreactivadas(p).length > 0;
/** Tiene una OP activada y el circuito sigue abierto: falta pasarla (cerrar el circuito) para facturar. */
export const paraCerrar = (p) => !circuitoCerrado(p) && opsActivadas(p).length > 0;

/** Frase de la situación de las OP para la ficha y el modal. */
export function situacionOPs(p) {
  const pend = opsPendientes(p), pre = opsPreactivadas(p), act = opsActivadas(p);
  const partes = [];
  if (pend.length) {
    const espera = diasOP(pend[0]);
    partes.push(`${pend.length === 1 ? "1 OP solicitada" : `${pend.length} OP solicitadas`} sin autorizar${espera > 0 ? `${pend.length > 1 ? ", la más vieja" : ""} hace ${diasTexto(espera)}` : ""}`);
  }
  if (pre.length) partes.push(`${pre.length === 1 ? "1 OP preactivada" : `${pre.length} OP preactivadas`}: ${textoVencimiento(pre[0]).toLowerCase()}`);
  if (!partes.length && act.length) partes.push(`${act.length === 1 ? "OP activada" : `${act.length} OP activadas`}. Si ya terminó, cerrá el circuito para facturar`);
  return { texto: partes.join(" · "), espera: pend.length + pre.length > 0 };
}

/* ───────────── Línea de tiempo ───────────── */

const esCirugia = (t) => ["CX", "CIRUGIA", "CIRUGÍA"].includes(String(t || "").toUpperCase());
const esPami = (i) => i.cobertura === "PAMI" || (!i.cobertura && /PAMI/i.test(i.OS || "")) || !!i.pamiPacienteKey;

/** Ingresos PAMI de Admisión / Internaciones de este DNI que no salieron de la ficha PAMI. */
export function ingresosDeOtrasPantallas(p, dni, ingresos) {
  const propios = new Set([...lista(p?.cirugias), ...lista(p?.internaciones)].map((x) => x.ingresosId).filter(Boolean));
  return lista(ingresos).filter((i) =>
    esPami(i) && !propios.has(i.id) && mismoDni(i.trabajador?.dni, dni) &&
    // Cargado desde la ficha y después borrado de ahí: no vuelve a aparecer
    !i.pamiCirugiaId && !i.pamiInternacionId);
}

/**
 * Todo lo que pasó con el paciente, de lo más nuevo a lo más viejo, por la fecha REAL del hecho
 * (no por cuándo se cargó). Cada evento: { key, tipo, fecha (ISO), orden, titulo, texto, estado, tono, raw }.
 * Tipos: op, activacion, reclamo, mailCierre, devolucion, material, matAutorizado, llegada, cirugia, internacion, nota, presupuesto, circuito, oncoplan, alta.
 */
export function lineaDeTiempo(p, dni, ingresos = {}) {
  const out = [];
  const poner = (ev) => out.push({ orden: 0, texto: "", ...ev });
  const opPor = new Map(opsDe(p).map((o) => [o.id, o]));
  // Una CX o internación puede apuntar a la OP, o la OP apuntar a ella
  const opDe = (x, campo) => opPor.get(x.opId) || [...opPor.values()].find((o) => o[campo] === x.id) || null;

  const materiales = materialesDe(p);
  const materialDe = (op) => (op ? materiales.filter((m) => m.opId === op.id) : []);
  for (const m of materiales) {
    const nro = m.nroSolicitud ? `N° ${m.nroSolicitud}` : "sin número";
    poner({ key: `mat:${m.id}`, tipo: "material", fecha: fechaMaterial(m), orden: m.createdAt, titulo: `Solicitud de material QX ${nro}`, texto: m.descripcion, detalle: m.medicoSolicitante ? `Solicitó: ${m.medicoSolicitante}` : "", estado: estadoMaterial(m), op: opPor.get(m.opId) || null, raw: m });
    if (m.fechaAutorizacion) poner({ key: `matAut:${m.id}`, tipo: "matAutorizado", fecha: normalizarFecha(m.fechaAutorizacion), orden: Number.MAX_SAFE_INTEGER - 2000, titulo: `Material QX ${nro} autorizado`, nroCopia: m.nroSolicitud, raw: m });
    Object.entries(m.mailsCierre || {}).forEach(([id, e]) => poner({ key: `mcie:${m.id}:${id}`, tipo: "mailCierre", fecha: normalizarFecha(e.at), orden: e.at, titulo: `Mail de cierre de circuito · material QX ${nro}`, nroCopia: m.nroSolicitud, texto: e.a ? `Enviado a ${e.a}` : "", detalle: e.por, raw: { ...e, id } }));
    Object.entries(m.devoluciones || {}).forEach(([id, d]) => poner({ key: `mdev:${m.id}:${id}`, tipo: "devolucion", fecha: normalizarFecha(d.at), orden: d.at, titulo: `Devolución de material QX ${nro}${d.cxCancelada ? " (cirugía cancelada)" : ""}`, nroCopia: m.nroSolicitud, texto: [d.insumos?.length ? `Insumos: ${d.insumos.join("; ")}` : "", d.a ? `Pedido de retiro a ${d.a}` : ""].filter(Boolean).join(" · "), detalle: d.por, raw: { ...d, id } }));
    llegadasMaterial(m).forEach((l, i) => poner({ key: `lle:${m.id}:${l.id}`, tipo: "llegada", fecha: normalizarFecha(l.fecha), orden: Number.MAX_SAFE_INTEGER - 1000 + i, titulo: l.completo ? `Llegó todo el material QX ${nro}` : `Llegó una parte del material QX ${nro}`, nroCopia: m.nroSolicitud, texto: l.que, detalle: l.por ? `Cargó: ${l.por}` : "", materialId: m.id, material: m, raw: l }));
  }

  for (const op of opPor.values()) {
    const e = estadoOP(op);
    poner({ key: `op:${op.id}`, tipo: "op", fecha: fechaOP(op), orden: op.createdAt, titulo: op.nroOP ? `OP ${op.nroOP}` : "OP sin número", texto: textoOP(op), estado: e, materiales: materialDe(op), raw: op });
    const fa = fechaActivacion(op);
    const fp = normalizarFecha(op.fechaPreactivacion);
    if (fp && ["preactivada", "activada"].includes(e)) poner({ key: `preact:${op.id}`, tipo: "preactivacion", fecha: fp, orden: Number.MAX_SAFE_INTEGER - 500, titulo: `OP ${op.nroOP || "sin número"} preactivada (adjuntar foja)`, nroCopia: op.nroOP, texto: e === "preactivada" ? textoVencimiento(op) : `Plazo para operar hasta el ${fechaTexto(venceOP(op))}`, estado: e, raw: op });
    for (const r of reclamosOP(op)) poner({ key: `rec:${op.id}:${r.id}`, tipo: "reclamo", fecha: normalizarFecha(r.at), orden: r.at, titulo: `Reclamo de la OP ${op.nroOP || "sin número"}`, nroCopia: op.nroOP, texto: r.a ? `Enviado a ${r.a}` : "", detalle: r.por, raw: r });
    if (fa) poner({ key: `act:${op.id}`, tipo: "activacion", fecha: fa, orden: Number.MAX_SAFE_INTEGER, titulo: `OP ${op.nroOP || "sin número"} activada`, nroCopia: op.nroOP, texto: diasOP(op) > 0 ? `Tardó ${diasTexto(diasOP(op))}` : "", raw: op });
  }
  for (const c of lista(p?.cirugias)) {
    poner({ key: `cx:${c.id}`, tipo: "cirugia", fecha: normalizarFecha(c.fechaCirugia) || normalizarFecha(c.createdAt), orden: c.createdAt, titulo: "Cirugía",
      texto: [...new Set([c.procedimiento, c.diagnostico].map((x) => String(x || "").trim()).filter(Boolean))].join(" · "),
      detalle: c.grupoMedico?.cirujano ? `Dr. ${c.grupoMedico.cirujano}` : "", estado: ["realizada", "cancelada"].includes(c.estado) ? c.estado : "programada", op: opDe(c, "cirugiaId"), materiales: materialDe(opDe(c, "cirugiaId")), ingresosId: c.ingresosId, raw: c });
  }
  for (const i of lista(p?.internaciones)) {
    poner({ key: `int:${i.id}`, tipo: "internacion", fecha: normalizarFecha(i.fechaIngreso) || normalizarFecha(i.createdAt), orden: i.createdAt, titulo: `Internación ${i.tipo || "PISO"}`,
      texto: i.diagnostico || "", detalle: [i.cama && `Cama ${i.cama}`, i.medicoTratante?.nombre].filter(Boolean).join(" · "),
      estado: i.estado === "cerrada" ? "cerrada" : "activa", egreso: normalizarFecha(i.fechaEgreso), op: opDe(i, "internacionId"), ingresosId: i.ingresosId, raw: i });
  }
  for (const i of ingresosDeOtrasPantallas(p, dni, ingresos)) {
    const cx = esCirugia(i.tipoIngreso);
    const cerrado = i.estado === "cerrado";
    poner({ key: `ing:${i.id}`, tipo: cx ? "cirugia" : "internacion", deAdmision: true, fecha: normalizarFecha(i.fechaIngreso) || normalizarFecha(i.createdAt), orden: i.createdAt,
      titulo: cx ? "Cirugía" : i.tipoIngreso === "AMBULATORIO" ? "Ingreso ambulatorio" : `Internación ${i.tipoIngreso || "PISO"}`,
      texto: i.diagnostico || "", detalle: [i.internacion?.habitacionCamaTexto, i.medicoSolicitante].filter(Boolean).join(" · "),
      estado: cx ? (cerrado ? "realizada" : "programada") : cerrado ? "cerrada" : "activa", egreso: normalizarFecha(i.egresoAt), op: opDe(i, "ingresosId"), ingresosId: i.id, raw: i });
  }
  for (const n of lista(p?.notas)) poner({ key: `nota:${n.id}`, tipo: "nota", fecha: normalizarFecha(n.fecha) || normalizarFecha(n.at), orden: n.at, titulo: "Nota", texto: n.texto, detalle: n.por, raw: n });
  for (const m of lista(p?.medicamentos)) {
    const items = Object.values(m.items || {}).length;
    poner({ key: `pre:${m.id}`, tipo: "presupuesto", fecha: normalizarFecha(m.createdAt || m.updatedAt), orden: m.createdAt, titulo: "Presupuesto de medicación", texto: `${items} ${items === 1 ? "ítem" : "ítems"}`, total: Number(m.total || 0), raw: m });
  }
  for (const c of lista(p?.circuito)) {
    const cierre = c.tipo === "cierre";
    poner({ key: `cir:${c.id}`, tipo: "circuito", fecha: normalizarFecha(c.at), orden: c.at, titulo: cierre ? "Circuito cerrado" : "Circuito reabierto", texto: [c.motivo, c.nota].filter(Boolean).join(" · "), detalle: c.por, raw: c });
  }
  if (p?.oncoplan) {
    const pedido = Number(p["fechaSolicitudOncoplán"]) || 0;
    if (pedido) poner({ key: "onco:pedido", tipo: "oncoplan", fecha: normalizarFecha(pedido), orden: pedido, titulo: "Pedido de alta ONCOPLAN", texto: [p.diagnosticoOncologico, p.tipoCancer].filter(Boolean).join(" · ") });
    const hab = p.oncoplanEstado === "habilitado" ? p.oncoplanHabilitado : null;
    if (hab?.fecha) poner({ key: "onco:habilitado", tipo: "oncoplan", fecha: normalizarFecha(hab.fecha), orden: hab.at, titulo: "ONCOPLAN habilitado por PAMI", detalle: hab.por });
  }
  if (p?.createdAt) poner({ key: "alta", tipo: "alta", fecha: normalizarFecha(p.createdAt), orden: p.createdAt, titulo: "Paciente cargado en PAMI", detalle: p.createdBy });

  for (const ev of out) if (ev.op && ev.tipo !== "material") ev.materiales = materialDe(ev.op);

  // Sin fecha reconocible: al final. Misma fecha: lo último cargado arriba.
  return out.sort((a, b) => (b.fecha || "").localeCompare(a.fecha || "") || (b.orden || 0) - (a.orden || 0));
}

/* ───────────── Excel de OP pendientes ───────────── */

export const COLUMNAS_EXCEL = ["Apellido", "Nombre", "DNI", "N° de afiliado", "N° de OP", "Fecha de solicitud", "Días transcurridos", "Qué se pidió", "Códigos", "Diagnóstico", "Médico solicitante",
  "HC piso", "HC UTI", "Fecha de nacimiento", "Edad", "Sexo", "Teléfono", "Domicilio", "Localidad", "Provincia", "Familiar", "Parentesco", "Teléfono familiar", "ONCOPLAN"];

/** Número de serie de Excel: así la columna queda como fecha de verdad (se puede ordenar y filtrar). */
export const serieExcel = (iso) => {
  const d = diasEntre("1900-01-01", iso);
  return d === null ? "" : d + 2; // 01/01/1900 es 1 y Excel cuenta un 29/02/1900 que no existió
};

/**
 * Una fila por OP pendiente de activación de pacientes con el circuito activo, la más vieja primero.
 * hcPorDni(dni) -> { piso, uti } con los números de la base de historias clínicas.
 */
export function filasPendientes(pacientes, hcPorDni = () => ({}), hoy = hoyISO()) {
  return pacientes.filter(esperaActivacion).flatMap((p) => {
    const hc = hcPorDni(p.dni) || {};
    const f = p.familiar || {};
    return opsPendientes(p).map((op) => ({ p, op, hc, f }));
  }).sort((a, b) => fechaOP(a.op).localeCompare(fechaOP(b.op))).map(({ p, op, hc, f }) => [
    p.apellido, p.nombre, p.dni, p.afiliado, op.nroOP || "FALTA N°", serieExcel(fechaOP(op)), diasOP(op, hoy) ?? "", textoOP(op),
    codigosOP(op).map((c) => `${c.codigo} ${c.descripcion || ""}${Number(c.cantidad) > 1 ? ` x${c.cantidad}` : ""}`.trim()).join("; "),
    op.diagnostico, op.medicoSolicitante, hc.piso, hc.uti, fechaTexto(p.fechaNacimiento), edadTexto(p.fechaNacimiento), p.sexo, p.telefono, p.domicilio, p.localidad, p.provincia,
    f.nombre, f.parentezco || f.parentesco, f.telefono, p.oncoplan ? "SÍ" : "NO",
  ].map((v) => v ?? ""));
}

/* ───────────── Reclamo de OP pendientes (mail a PAMI) ───────────── */

/** Columnas del reclamo (pedido del usuario, 2026-12-18). Son las 10 primeras del Excel completo. */
export const COLUMNAS_RECLAMO = COLUMNAS_EXCEL.slice(0, 10);

/**
 * OP pendientes para reclamar, la más vieja primero: { id: "dni:opId", dni, opId, valores: [10 columnas],
 * fecha (ISO), dias, reclamos }. Los valores van como texto (la fecha dd/mm/aaaa).
 */
export function opsParaReclamo(pacientes, hoy = hoyISO()) {
  return pacientes.filter(esperaActivacion).flatMap((p) => opsPendientes(p).map((op) => {
    const fecha = fechaOP(op);
    const dias = diasOP(op, hoy);
    return {
      id: `${p.dni}:${op.id}`, dni: p.dni, opId: op.id, fecha, dias, reclamos: reclamosOP(op),
      valores: [p.apellido, p.nombre, p.dni, p.afiliado, op.nroOP || "FALTA N°", fechaTexto(fecha), dias ?? "", textoOP(op),
        codigosOP(op).map((c) => `${c.codigo} ${c.descripcion || ""}${Number(c.cantidad) > 1 ? ` x${c.cantidad}` : ""}`.trim()).join("; "), op.diagnostico]
        .map((v) => (v === null || v === undefined ? "" : String(v))),
    };
  })).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Texto del mail: un bloque por OP con las 10 columnas. */
export function textoReclamo(filas, { firma = "Clínica de la Unión S.A. - Chajarí, Entre Ríos" } = {}) {
  const bloques = filas.map((f, i) => {
    const [ape, nom, dni, afil, nro, fecha, dias, pedido, codigos, diag] = f.valores;
    return [
      `${i + 1}) ${[ape, nom].filter(Boolean).join(", ")} - DNI ${dni} - Afiliado ${afil || "sin dato"}`,
      `   OP: ${nro} - Solicitada el ${fecha || "sin fecha"}${dias !== "" ? ` (${diasTexto(Number(dias))})` : ""}`,
      pedido && `   Qué se pidió: ${pedido}`,
      codigos && `   Códigos: ${codigos}`,
      diag && `   Diagnóstico: ${diag}`,
    ].filter(Boolean).join("\n");
  });
  return [
    "Estimados:",
    "",
    `Por medio del presente solicitamos la activación de ${filas.length === 1 ? "la siguiente orden de prestación (OP), que se encuentra pendiente" : `las siguientes ${filas.length} órdenes de prestación (OP), que se encuentran pendientes`}:`,
    "",
    bloques.join("\n\n"),
    "",
    "Adjuntamos la planilla con el detalle.",
    "",
    "Saludos cordiales,",
    firma,
  ].join("\n");
}

/** Material que se puede devolver: llegó algo y todavía no se devolvió. */
export const materialDevolvible = (m) => ["parcial", "llegado"].includes(estadoMaterial(m));
/** Cirugía programada vinculada al material (por la OP), para cancelarla junto con la devolución. */
export function cirugiaDeMaterial(p, m) {
  if (!m?.opId) return null;
  const op = opsDe(p).find((o) => o.id === m.opId);
  return lista(p?.cirugias).find((c) => (c.opId === m.opId || (op && op.cirugiaId === c.id)) && !["realizada", "cancelada"].includes(c.estado)) || null;
}
