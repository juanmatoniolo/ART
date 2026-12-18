// ONCOPLAN: pedido de alta a PAMI y habilitación, desde la ficha del paciente.
// Datos en PAMI/pacientes/{dni}: oncoplan (bool), oncoplanEstado ("pendiente" | "habilitado"),
// diagnosticoOncologico, tipoCancer, fechaSolicitudOncoplán (ms, nombre heredado de la pantalla vieja),
// oncoplanHabilitado { fecha ISO, por, at } y oncoplanHistorial/{push} { at, por, accion }.
import { db } from "@/lib/firebase";
import { push, ref, update } from "firebase/database";
import { normalizarFecha } from "@/lib/fechas";
import { dniCanon as dniKey } from "@/lib/dni";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";

export const ONCOPLAN_EMAIL = "dcc@pami.org.ar";
const PATH = "PAMI/pacientes";

export const fechaPedidoOnco = (p) => normalizarFecha(Number(p?.fechaSolicitudOncoplán || p?.oncoplanConfirmado?.fecha) || "") || "";
export const fechaHabilitadoOnco = (p) => normalizarFecha(p?.oncoplanHabilitado?.fecha) || "";

/** "no" | "pendiente" | "habilitado" */
export function estadoOnco(p) {
  if (!p?.oncoplan) return "no";
  return p.oncoplanEstado === "habilitado" ? "habilitado" : "pendiente";
}

async function escribir(dni, cambios, usuario, accion) {
  const key = dniKey(dni);
  const at = Date.now();
  const histKey = push(ref(db, `${PATH}/${key}/oncoplanHistorial`)).key;
  await update(ref(db, `${PATH}/${key}`), {
    ...cambios,
    [`oncoplanHistorial/${histKey}`]: { at, por: usuario, accion },
    updatedAt: at,
    modifiedBy: usuario,
  });
  sincronizarPacienteCoberturaSilencioso("PAMI", key);
}

/** Marca el pedido enviado (o por enviar) a PAMI: queda "pendiente" de habilitación. */
export function pedirOncoplan(dni, { diagnostico = "", tipoCancer = "", fecha = "" }, { usuario = "sistema" } = {}) {
  const ts = fecha ? new Date(`${normalizarFecha(fecha)}T12:00:00`).getTime() : Date.now();
  return escribir(dni, {
    oncoplan: true,
    oncoplanEstado: "pendiente",
    diagnosticoOncologico: diagnostico.trim() || null,
    tipoCancer: tipoCancer.trim() || null,
    "fechaSolicitudOncoplán": ts,
    oncoplanHabilitado: null,
  }, usuario, "Pedido de alta a PAMI");
}

export function habilitarOnco(dni, { fecha }, { usuario = "sistema" } = {}) {
  const f = normalizarFecha(fecha) || normalizarFecha(new Date());
  return escribir(dni, {
    oncoplan: true,
    oncoplanEstado: "habilitado",
    oncoplanHabilitado: { fecha: f, por: usuario, at: Date.now() },
  }, usuario, "Habilitado por PAMI");
}

export function deshacerHabilitacion(dni, { usuario = "sistema" } = {}) {
  return escribir(dni, { oncoplanEstado: "pendiente", oncoplanHabilitado: null }, usuario, "Vuelve a sin habilitar");
}

export function quitarOncoplan(dni, { usuario = "sistema" } = {}) {
  return escribir(dni, { oncoplan: false, oncoplanEstado: null, oncoplanHabilitado: null }, usuario, "Se quitó ONCOPLAN");
}

export function mailOncoplan(p, dni, { diagnostico, tipoCancer }) {
  const nombre = [p?.apellido, p?.nombre].filter(Boolean).join(", ");
  const asunto = `Solicitud de alta ONCOPLAN - ${nombre} - DNI ${dni} - Afil. ${p?.afiliado || ""}`.trim();
  const cuerpo = [
    "Estimados:",
    "",
    "Por medio del presente solicitamos el ALTA en el plan ONCOPLAN para el paciente:",
    "",
    `Nombre: ${nombre}`,
    `DNI: ${dni}`,
    `N° de afiliado: ${p?.afiliado || "-"}`,
    `Diagnóstico: ${diagnostico || "-"}`,
    `Tipo de cáncer / localización: ${tipoCancer || "-"}`,
    "",
    "Adjuntamos la documentación respaldatoria.",
    "Quedamos a la espera de su confirmación.",
    "",
    "Atentamente,",
    "Clínica de la Unión",
    "Chajarí, Entre Ríos",
  ].join("\n");
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(ONCOPLAN_EMAIL)}&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
  const mailto = `mailto:${ONCOPLAN_EMAIL}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
  return { asunto, cuerpo, gmail, mailto };
}
