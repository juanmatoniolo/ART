// Solicitud de material quirúrgico a PAMI (pedido 2026-12-19). Va aparte de la OP: PAMI puede autorizar
// una y la otra no, o mandar el material con la cirugía sin autorizar.
// Datos en PAMI/pacientes/{dni}/materiales/{id}: nroSolicitud, descripcion, fechaSolicitud (ISO),
// medicoSolicitante, opId (OP de la cirugía, opcional), fechaAutorizacion, rechazado,
// llegadas/{push} { fecha, que, completo, at, por } e historial/{push} { fecha (ms), nota, usuario }.
// El estado se calcula con estadoMaterial (lib/pami/circuito.js): no se guarda.
import { db } from "@/lib/firebase";
import { push, ref, remove, update } from "firebase/database";
import { normalizarFecha } from "@/lib/fechas";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";
import { reabrirSiCerrado } from "./ficha";

const base = (dni) => `PAMI/pacientes/${dni}/materiales`;
const texto = (v) => String(v || "").trim();

async function escribir(dni, id, cambios, nota, usuario) {
  const at = Date.now();
  const ruta = `${base(dni)}/${id}`;
  const hist = push(ref(db, `${ruta}/historial`)).key;
  await update(ref(db, ruta), { ...cambios, [`historial/${hist}`]: { fecha: at, nota, usuario }, updatedAt: at, updatedBy: usuario });
  sincronizarPacienteCoberturaSilencioso("PAMI", dni);
}

const campos = (d) => ({
  nroSolicitud: texto(d.nroSolicitud),
  descripcion: texto(d.descripcion),
  fechaSolicitud: normalizarFecha(d.fechaSolicitud) || normalizarFecha(new Date()),
  medicoSolicitante: texto(d.medicoSolicitante) || null,
  opId: d.opId || null,
});

export async function crearMaterial(dni, datos, { usuario = "sistema" } = {}) {
  const id = push(ref(db, base(dni))).key;
  await escribir(dni, id, { ...campos(datos), createdAt: Date.now(), createdBy: usuario }, "Pedido de material cargado", usuario);
  await reabrirSiCerrado(dni, "Se pidió material quirúrgico", usuario);
  return id;
}

export function editarMaterial(dni, m, datos, { usuario = "sistema" } = {}) {
  const nro = texto(datos.nroSolicitud);
  const nota = nro !== texto(m.nroSolicitud) ? `N° de solicitud: ${nro || "sin número"}` : "Datos corregidos";
  return escribir(dni, m.id, campos(datos), nota, usuario);
}

export const autorizarMaterial = (dni, m, { fecha, nroSolicitud }, { usuario = "sistema", nota = "Material autorizado por PAMI" } = {}) =>
  escribir(dni, m.id, { fechaAutorizacion: normalizarFecha(fecha), rechazado: null, nroSolicitud: texto(nroSolicitud) }, nota, usuario);

export const rechazarMaterial = (dni, m, { usuario = "sistema" } = {}) =>
  escribir(dni, m.id, { rechazado: true, fechaAutorizacion: null }, "Material rechazado por PAMI", usuario);

export const materialAPendiente = (dni, m, { usuario = "sistema" } = {}) =>
  escribir(dni, m.id, { rechazado: null, fechaAutorizacion: null }, "Vuelve a sin autorizar", usuario);

/** completo: con esto ya está todo lo pedido. Si llega por partes se registra una llegada por entrega. */
export function registrarLlegada(dni, m, { fecha, que, completo }, { usuario = "sistema" } = {}) {
  const id = push(ref(db, `${base(dni)}/${m.id}/llegadas`)).key;
  return escribir(dni, m.id, {
    [`llegadas/${id}`]: { fecha: normalizarFecha(fecha), que: texto(que), completo: !!completo, at: Date.now(), por: usuario },
    rechazado: null,
  }, completo ? "Llegó todo el material" : "Llegó una parte del material", usuario);
}

/** Corrige una llegada ya cargada (día, qué llegó, si con eso está todo). */
export const editarLlegada = (dni, m, llegadaId, { fecha, que, completo }, { usuario = "sistema" } = {}) =>
  escribir(dni, m.id, {
    [`llegadas/${llegadaId}/fecha`]: normalizarFecha(fecha),
    [`llegadas/${llegadaId}/que`]: texto(que),
    [`llegadas/${llegadaId}/completo`]: !!completo,
  }, "Llegada corregida", usuario);

export const borrarLlegada = (dni, materialId, llegadaId, { usuario = "sistema" } = {}) =>
  escribir(dni, materialId, { [`llegadas/${llegadaId}`]: null }, "Se borró una llegada cargada por error", usuario);

export async function borrarMaterial(dni, id) {
  await remove(ref(db, `${base(dni)}/${id}`));
  sincronizarPacienteCoberturaSilencioso("PAMI", dni);
}

/** Devolución de insumos no usados: queda en devoluciones/{push} y el material pasa a "Devuelto". */
export function registrarDevolucion(dni, m, { insumos = [], destinatarios = [], cxCancelada = false }, { usuario = "sistema" } = {}) {
  const id = push(ref(db, `${base(dni)}/${m.id}/devoluciones`)).key;
  return escribir(dni, m.id, {
    [`devoluciones/${id}`]: { at: Date.now(), por: usuario, a: destinatarios.join(", "), insumos: insumos.map(texto).filter(Boolean), cxCancelada: !!cxCancelada },
    devuelto: true,
  }, cxCancelada ? "Material devuelto (cirugía cancelada)" : "Material devuelto", usuario);
}

export const deshacerDevolucion = (dni, m, { usuario = "sistema" } = {}) =>
  escribir(dni, m.id, { devuelto: null }, "Se deshizo la devolución (sigue en la línea de tiempo)", usuario);
