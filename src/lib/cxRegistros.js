// Cirugías guardadas (`cirugias`) y solicitudes del formulario público (`solicitudes-cirugia`):
// imprimir, marcar como realizada y volver a cargarlas en el formulario de CX.
// Lo usan admin/cx, administrador/cx (pestaña Solicitudes) y os/cx (solo imprimir).
import { ref, update } from "firebase/database";
import { db } from "./firebase";
import { creadoPorDe } from "./fojaDueno";
import { normalizarFecha } from "./fechas";
import { imprimirPdf } from "./imprimirPdf";

/** Pide el PDF de CX al servidor. type: "Frente" | "Dorso". Devuelve el Blob. */
export async function pdfCX(payload, type, fileName) {
  const res = await fetch("/api/cx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, type, fileName }),
  });
  if (!res.ok) {
    const detalle = await res.json().catch(() => ({}));
    throw new Error(detalle.error || `Error ${res.status}`);
  }
  return res.blob();
}

/** Genera el PDF y abre el cuadro de impresión (no lo descarga). */
export async function imprimirCX(payload, type, fileName) {
  imprimirPdf(await pdfCX(payload, type, fileName), fileName);
}

/** Datos para el PDF a partir de una cirugía guardada. */
export function payloadDeCirugia(cx) {
  const pd = cx?.pacienteDatos || {};
  return {
    pacienteDatos: { ...pd, fechaNacimiento: normalizarFecha(pd.fechaNacimiento) || "" },
    familiar: pd.familiar || {},
    formulario: cx?.formulario || {},
    fechaEstimada: cx?.fechaEstimada || "",
    fechaCirugia: cx?.fechaCirugia || null,
    servicio: "PISO",
    habitacionCama: pd.habitacionCama || "",
    lugarNacimiento: pd.lugarNacimiento || "",
  };
}

/** Datos para el PDF a partir de una solicitud del formulario público. */
export function payloadDeSolicitud(s) {
  return {
    pacienteDatos: {
      apellido: s.apellido || "",
      nombre: s.nombre || "",
      dni: s.dni || "",
      afiliadoPaciente: s.afiliadoPaciente || "",
      edad: s.edad ? String(s.edad) : "",
      sexo: s.sexo || "",
      fechaNacimiento: s.nacimiento || "",
      localidad: s.localidad || "",
      provincia: s.provincia || "",
      domicilio: s.domicilio || "",
      telefono: s.telefono || "",
      historiaClinica: s.historiaClinica || "",
      lugarNacimiento: s.lugarNacimiento || "",
    },
    familiar: {
      nombre: s.familiarNombre || "",
      parentezco: s.familiarParentezco || "",
      telefono: s.familiarTelefono || "",
    },
    formulario: {},
    fechaEstimada: "",
    servicio: "PISO",
    lugarNacimiento: s.lugarNacimiento || "",
  };
}

/** Todos los campos del formulario en blanco, para no mezclar datos del paciente anterior. */
export const formEnBlanco = (form) => Object.fromEntries(Object.keys(form || {}).map((k) => [k, ""]));

/** Campos del formulario de CX a partir de una cirugía guardada. */
export function formDeCirugia(cx) {
  const pd = cx?.pacienteDatos || {};
  const fam = pd.familiar || {};
  return {
    ...(cx?.formulario || {}),
    __hcExtra: pd.historiaClinica || "",
    __habitacionCama: pd.habitacionCama || "",
    __afiliadoPaciente: pd.afiliadoPaciente || "",
    __familiarNombre: fam.nombre || "",
    __familiarParentezco: fam.parentezco || "",
    __familiarTelefono: fam.telefono || "",
  };
}

const NODO = { cirugia: "cirugias", solicitud: "solicitudes-cirugia" };

/** Marca una cirugía o solicitud como realizada; con fecha vacía la vuelve a pendiente. */
export async function marcarRealizada(tipo, id, fecha, usuario) {
  await update(ref(db, `${NODO[tipo]}/${id}`), {
    realizada: Boolean(fecha),
    fechaRealizacion: fecha || null,
    realizadaPor: fecha ? creadoPorDe(usuario) : null,
    updatedAt: Date.now(),
  });
}
