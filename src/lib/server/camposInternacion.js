// Campos del formulario único de internación (INT-UIT-FOJA.pdf) para PISO, UTI y CX.
// Antes /api/ingresos y /api/cx armaban los campos cada una a su manera (distinto formato de DNI,
// médico, habitación y servicio). Desde 2026-12-15 (pedido del usuario: "mismo formulario con los
// mismos datos") las dos pasan sus datos a la forma común de `camposInternacion` y salen iguales.
//
// Forma común (todos opcionales):
// { tipo: "PISO"|"UTI"|"CX", apellido, nombre, dni, sexo, nacimiento, edad, lugarNacimiento,
//   domicilio, localidad, provincia, telefono, cobertura, afiliado, historiaClinica,
//   habitacion, camaNumero, camaLetra, fechaIngreso: { dia, mes, anio }, diagnostico, medico,
//   familiar: { nombre, parentezco, telefono } }

import { formatoHC } from "@/lib/formularioPaginas";
import { calcularEdad, normalizarFecha } from "@/lib/fechas";

const onlyDigits = (v) => String(v ?? "").replace(/\D/g, "");
const pad2 = (v) => String(v ?? "").padStart(2, "0");

/** Texto en mayúsculas; "-" y "n/a" cuentan como vacío. */
export function texto(v) {
  const s = String(v ?? "").trim();
  if (!s || s === "-" || s.toLowerCase() === "n/a") return "";
  return s.toLocaleUpperCase("es-AR");
}

function dosDigitos(v) {
  const d = onlyDigits(v);
  return d ? d.slice(-2).padStart(2, "0") : "";
}

function anio2(v) {
  const d = onlyDigits(v);
  if (!d) return "";
  return d.length >= 4 ? d.slice(-2) : d.padStart(2, "0").slice(-2);
}

function partesFecha(iso) {
  if (!iso) return { dia: "", mes: "", anio: "" };
  const [yyyy, mm, dd] = String(iso).split("-");
  return { dia: dd ? pad2(dd) : "", mes: mm ? pad2(mm) : "", anio: yyyy || "" };
}

/** DNI 12.345.678, CUIL 20-12.345.678-3; si tiene letras (pasaporte) queda en mayúsculas. */
export function formatoDocumento(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/[a-z]/i.test(s)) return texto(s);
  const d = onlyDigits(s);
  if (!d) return "";
  if (d.length > 8) {
    const p = d.padStart(11, "0").slice(-11);
    return `${p.slice(0, 2)}-${p.slice(2, 4)}.${p.slice(4, 7)}.${p.slice(7, 10)}-${p.slice(10)}`;
  }
  if (d.length === 7) return `${d.slice(0, 1)}.${d.slice(1, 4)}.${d.slice(4, 7)}`;
  if (d.length === 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}`;
  return d;
}

/** "PISO" | "UTI" | "CX" (PAMI guarda las cirugías como "CIRUGIA"). */
export function tipoNormalizado(t) {
  const s = texto(t);
  if (["CX", "CIRUGIA", "CIRUGÍA", "QUIROFANO", "QUIRÓFANO"].includes(s)) return "CX";
  return s === "UTI" ? "UTI" : "PISO";
}

/** Campos del PDF a partir de la forma común. */
export function camposInternacion(d = {}) {
  const tipo = tipoNormalizado(d.tipo);
  const apellido = texto(d.apellido);
  const nombre = texto(d.nombre);
  const nombreCompleto = `${apellido} ${nombre}`.trim();

  const nac = partesFecha(normalizarFecha(d.nacimiento));
  const nacimientoFecha = [nac.dia, nac.mes, nac.anio].filter(Boolean).join("/");
  const edadNum = onlyDigits(d.edad) || calcularEdad(d.nacimiento);
  const edad = edadNum ? `${edadNum} AÑOS` : "";

  const fi = d.fechaIngreso || {};
  const ingDia = dosDigitos(fi.dia);
  const ingMes = dosDigitos(fi.mes);
  const ingAnio = anio2(fi.anio);
  const ingresoFecha = [ingDia, ingMes, ingAnio].filter(Boolean).join("/");

  const dni = formatoDocumento(d.dni);
  const cobertura = texto(d.cobertura);
  const afiliado = texto(d.afiliado);
  const hc = formatoHC(texto(d.historiaClinica));
  const lugarNacimiento = texto(d.lugarNacimiento);
  const domicilio = texto(d.domicilio);
  const localidad = texto(d.localidad);
  const provincia = texto(d.provincia);
  const telefono = texto(d.telefono);
  const diagnostico = texto(d.diagnostico);
  const medicoRaw = texto(d.medico);
  const medico = medicoRaw && !/^DR(A)?\.?\s/.test(medicoRaw) ? `DR. ${medicoRaw}` : medicoRaw;

  // Habitación: "HAB.: 12A" en piso y CX, "CAMA: 3" en UTI (si ya viene con el prefijo, queda igual)
  const hab = texto(d.habitacion);
  const habitacion = !hab ? "" : /^(HAB|CAMA)/.test(hab) ? hab : `${tipo === "UTI" ? "CAMA" : "HAB."}: ${hab}`;

  const fam = d.familiar || {};
  const famNombre = texto(fam.nombre);
  const famParentezco = texto(fam.parentezco || fam.parentesco);
  const famTelefono = texto(fam.telefono);
  const sexo = texto(d.sexo);
  const esM = sexo === "M";
  const esF = sexo === "F";

  return {
    // Historia clínica
    "hc-paciente": hc, hc, "hc-n": hc, "hc-no": hc, "historia-clinica": hc, "nro-hc": hc,
    // Cobertura (ART, obra social, PAMI o particular)
    os: cobertura, "o-s": cobertura, "o.s": cobertura, "obra-social": cobertura, "o-social": cobertura,
    obrasocial: cobertura, mutual: cobertura, "mutual-paciente": cobertura, art: cobertura, "a-r-t": cobertura, art_os: cobertura,
    // Afiliado
    "afiliado-paciente": afiliado, "afiliado-no": afiliado, afiliado, "nro-afiliado": afiliado, "n-afiliado": afiliado,
    // Paciente
    "apellido-paciente": apellido, "paciente-apellido": apellido, apellido,
    "nombre-paciente": nombre, "paciente-nombre": nombre, nombre,
    "nombres-paciente": nombreCompleto, "paciente-nombre-completo": nombreCompleto, "nombre-completo": nombreCompleto,
    "apellido-nombre": nombreCompleto, nombres: nombreCompleto,
    // Sexo
    "masculino-paciente": esM, "femenino-paciente": esF, masculino: esM, femenino: esF, "sexo-m": esM, "sexo-f": esF,
    "paciente-sexo": sexo, sexo,
    // Documento
    "dni-paciente": dni, dni, documento: dni, "paciente-dni": dni, "nro-documento": dni, "n-documento": dni,
    // Fecha de nacimiento
    dia: nac.dia, día: nac.dia, mes: nac.mes, año: nac.anio, anio: nac.anio,
    "fecha-nacimiento": nacimientoFecha, "paciente-nacimiento": nacimientoFecha,
    "paciente-dia": nac.dia, "paciente-mes": nac.mes, "paciente-anio": nac.anio, "paciente-año": nac.anio,
    // Lugar de nacimiento: el PDF tiene el campo mal escrito "nacmiento-paciente" (es el que existe)
    "nacmiento-paciente": lugarNacimiento, "nacimiento-paciente": lugarNacimiento, "lugar-nacimiento": lugarNacimiento,
    nacimientoPaciente: lugarNacimiento, lugarNacimiento,
    // Fecha de ingreso (en CX, la de la cirugía)
    "dia-int": ingDia, "día-int": ingDia, "mes-int": ingMes, "año-int": ingAnio, "anio-int": ingAnio,
    "dia-ingreso": ingDia, "mes-ingreso": ingMes, "año-ingreso": ingAnio, "anio-ingreso": ingAnio,
    ingreso: ingresoFecha, "fecha-ingreso": ingresoFecha,
    // Edad
    edad, "edad-paciente": edad, "paciente-edad": edad, "edad-anios": edad, "edad-años": edad,
    // Domicilio y contacto
    "localidad-paciente": localidad, localidad, "paciente-localidad": localidad,
    "provincia-paciente": provincia, provincia, "paciente-provincia": provincia,
    "domicilio-paciente": domicilio, domicilio, "paciente-domicilio": domicilio, "domicilio-habitual": domicilio,
    "domicilio-habitual-paciente": domicilio,
    "telefono-paciente": telefono, telefono, "paciente-telefono": telefono, celular: telefono,
    // Familiar responsable
    "familiar-nombre": famNombre, "nombre-familiar": famNombre, familiar: famNombre,
    "familiar-telefono": famTelefono, "telefono-familiar": famTelefono,
    "familiar-parenteszco": famParentezco, "familiar-parentezco": famParentezco, "familiar-parentesco": famParentezco,
    parenteszco: famParentezco, parentezco: famParentezco, parentesco: famParentezco,
    "parentezco-familiar": famParentezco, "parentesco-familiar": famParentezco,
    // Internación
    // Servicio: siempre PISO (también en CX); solo la carpeta de UTI dice UTI (pedido del usuario)
    servicio: tipo === "UTI" ? "UTI" : "PISO", "tipo-ingreso": tipo === "UTI" ? "UTI" : "PISO",
    "habitacion-cama": habitacion, habitacion, cama: habitacion,
    "cama-numero": texto(d.camaNumero), "cama-letra": texto(d.camaLetra),
    // Diagnóstico (en CX, la cirugía)
    cx: diagnostico, "cx-0": diagnostico, diagnostico, "diagnostico-ingreso": diagnostico, "diagnostico-al-ingreso": diagnostico,
    // Médico
    "nombre-dr": medico, "medico-solicitante": medico, medico, doctor: medico, "medico-cabecera": medico, "medico-de-cabecera": medico,
    // Egreso (se completa a mano)
    e: "", "fecha-egreso": "", egreso: "",
  };
}

/**
 * Textos que van en lugares de la plantilla SIN campo de formulario (se dibujan sobre la hoja).
 * Hojas numeradas como en INT-UIT-FOJA.pdf; x/y en puntos desde ARRIBA a la izquierda (como se
 * leen en un visor), y = línea base. Medidos sobre la plantilla el 2026-12-15:
 *   hoja 3  (Anamnesis)        "DIAGNÓSTICO AL INGRESO:"
 *   hoja 13 (Consentimiento X) "realizará el día ..../..../...."
 *   hoja 14 (Foja quirúrgica)  "1. Diagnóstico preoperatorio" y "3. Procedimiento quirúrgico"
 */
export function textosInternacion(d = {}) {
  const tipo = tipoNormalizado(d.tipo);
  const diagnostico = texto(d.diagnostico);
  // El procedimiento solo se escribe si es distinto del diagnóstico (pedido del usuario 2026-12-18:
  // el diagnóstico no tiene que repetirse en "3. Procedimiento quirúrgico").
  const proc = texto(d.procedimiento);
  const procedimiento = proc && proc !== diagnostico ? proc : "";
  const fi = d.fechaIngreso || {};
  const dia = dosDigitos(fi.dia);
  const mes = dosDigitos(fi.mes);
  const a2 = anio2(fi.anio);
  const anio = a2 ? `20${a2}` : "";

  const t = [];
  if (diagnostico) t.push({ hoja: 3, x: 392, y: 333, texto: diagnostico, size: 10, ancho: 185, renglon: 13, xSiguiente: 250 });
  if (tipo === "CX") {
    if (dia) t.push({ hoja: 13, x: 120, y: 263, texto: dia, size: 10 });
    if (mes) t.push({ hoja: 13, x: 149, y: 263, texto: mes, size: 10 });
    if (anio) t.push({ hoja: 13, x: 180, y: 263, texto: anio, size: 10 });
    if (diagnostico) t.push({ hoja: 14, x: 145, y: 304, texto: diagnostico, size: 10, ancho: 400, renglon: 12 });
    if (procedimiento) t.push({ hoja: 14, x: 145, y: 370, texto: procedimiento, size: 10, ancho: 400, renglon: 12 });
  }
  return t;
}
