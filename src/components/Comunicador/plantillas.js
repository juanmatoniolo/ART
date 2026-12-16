// Plantillas de mensajes de WhatsApp del Comunicador, por cobertura.
// Las de ART son las de siempre (se guardan además en WHATSAPP/mensajes). Las de PAMI, obras sociales
// y privados no hablan de ART ni siniestros. Las plantillas nuevas que crea cada sector se guardan en
// su nodo (NODO_PLANTILLAS) y se suman a estas.
//
// Variables: {name}, {dia}, {hora}, {art}, {siniestro}, {datosArt} (solo ART), {datosCobertura}
// (datos de la cobertura del paciente: ART y siniestro, PAMI y afiliado, obra social y afiliado),
// {bioquimico}, {cardiologo}.

export const NODO_PLANTILLAS = {
  ART: "WHATSAPP/mensajes",
  PAMI: "WHATSAPP/mensajesPAMI",
  OS: "WHATSAPP/mensajesOS",
  PRIVADO: "WHATSAPP/mensajesPRIVADO",
};

export const BIOQUIMICOS = [
  { id: "tabeni", label: "Tabeni" },
  { id: "marmol", label: "Mármol" },
  { id: "confalonieri", label: "Confalonieri" },
];

export const CARDIOLOGOS = [
  { id: "capovilla", label: "Dr. Capovilla" },
  { id: "percara", label: "Dr. Percara" },
];

export const PLANTILLAS_ART = {
  "1": {
    id: "1", label: "FKT Aprobada", emoji: "🦵", requiresDate: false, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Sus *sesiones de kinesiología fueron aprobadas*.\n\n📌 Puede retirar la orden por Mesa de Entrada de *Clínica de la Unión*.\n\n🚪 *Ingreso:* Roque Sáenz Peña.\n\n🕒 *Horarios:*\n• Lunes a viernes: 8 a 12 hs y 16 a 20 hs\n• Sábados: 8 a 12 hs\n\n👩‍⚕️ Puede concurrir con:\n\n*Kinesióloga Avancini Natalia*\n📍 Rivadavia 2665\n📲 Contacto: https://wa.me/+5493456513866\n\n*Kinesióloga Rivas Daniela*\n📍 9 de Julio 1870\n📲 Contacto: https://wa.me/+5493456440878\n\n⚠️ *Importante:* Puede consultar con su ART o Seguro Personal la cartilla de todos sus prestadores de kinesiología.\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "2": {
    id: "2", label: "RMN Aprobada", emoji: "🧲", requiresDate: true, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Su *resonancia fue aprobada*.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n📍 *Lugar:* Imágenes Médicas - Av. Siburu 1085\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 15 minutos antes\n👕 Asistir con ropa cómoda\n⚖️ Peso máximo permitido: 140 kg\n\n🚨 *Aviso:* Informar al personal si posee:\n• Marcapasos\n• Prótesis metálicas\n• Implantes\n• Válvula cardíaca\n• Cirugías recientes\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "3": {
    id: "3", label: "Medicamentos", emoji: "💊", requiresDate: false, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Sus *medicamentos fueron aprobados*.\n\n📌 Puede retirar la orden por Mesa de Entrada de *Clínica de la Unión*.\n\n🚪 *Ingreso:* Roque Sáenz Peña.\n\n🕒 *Horarios:*\n• Lunes a viernes: 8 a 12 hs y 16 a 20 hs\n• Sábados: 8 a 12 hs\n\n💊 *Cómo retirar según ART:*\n\n🏥 *IAPS:* Orden en Farmacia Zordan o Farmacia de la Unión.\n\n🏥 *Federación Patronal:* Orden + denuncia → Farmacia Del Pueblo.\n\n🏥 *La Segunda:* Orden + copia de denuncia → Farmacia de la Unión.\n\n🏥 *Otras ART:* Orden + copia de denuncia → Farmacia Zordan o Farmacia de la Unión.\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "4": {
    id: "4", label: "Electrocardiograma", emoji: "❤️", requiresDate: true, hasBioquimico: false, hasCardiologo: true,
    text: `Hola *{name}* 👋\n\n✅ Su *electrocardiograma fue aprobado*.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 15 minutos antes\n\n{cardiologo}\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "5": {
    id: "5", label: "Laboratorio", emoji: "🧪", requiresDate: true, hasBioquimico: true, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Su *estudio de laboratorio fue aprobado*.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n⚠️ *Importante:*\n🥛 Debe asistir con 8 horas de AYUNO\n🪪 Traer DNI físico\n⏰ Llegar 10 minutos antes\n\n📍 *Lugar:* \n{bioquimico}\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "6": {
    id: "6", label: "Ecografía", emoji: "🩻", requiresDate: true, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Su *ecografía fue aprobada*.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n📍 *Lugar:* Sector BioImagen dentro de Clínica de la Unión.\n🛎️ Al ingresar, consultar en Mesa de Entrada.\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 10 minutos antes\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "7": {
    id: "7", label: "Cirugía", emoji: "🏥", requiresDate: true, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Su cirugía fue aprobada por la ART.\n\n📅 Fecha: {dia}\n🕒 Hora: {hora}\n\n⚠️ IMPORTANTE - LEER CON ATENCIÓN\n\n📝 Ahora debe completar el siguiente formulario:\nhttps://art-xi-six.vercel.app/cx\n\nCompletarlo con anticipación nos permitirá agilizar el trámite administrativo el día de la cirugía. De esta manera, al ingresar solo deberá presentar su DNI.\n\nEl día de la cirugía deberá:\n\n🕒 Presentarse en la fecha y horario indicados.\n🥛 Concurrir en ayunas de 8 hs minimo.\n🪪 Traer fotocopia del DNI, frente y dorso + DNI físico original. (Obligatorio para poder ingresar)\n🚪 Anunciarse en Mesa de Entrada al ingresar.\n\n🏥 Ese mismo día se realizará la cirugía.\n\n*Clínica de la Unión* 🏥`
  },
  "8": {
    id: "8", label: "Ortopedia", emoji: "🦴", requiresDate: false, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\n✅ Su *ortopedia fue aprobada*.\n\n📌 *Pasos a seguir:*\n\n1️⃣ *Retirar autorización*\n📍 *Lugar:* Mesa de Entrada de Clínica de la Unión\n🚪 *Ingreso:* Roque Sáenz Peña.\n🕒 *Horarios:*\n• Lunes a viernes: 8 a 12 hs y 16 a 20 hs\n• Sábados: 8 a 12 hs\n\n2️⃣ *Presentarse en Distrimed*\n📍 9 de Julio 3240 (frente a Farmacia Barbieri)\n\n📄 *Documentación requerida:*\n• Copia de la denuncia\n• Autorización ortopédica\n\n3️⃣ *Consultar cobertura*\n💰 Si la ART cubre el 100%, retira sin costo.\n🧾 Si debe pagar, guarde la factura para solicitar reintegro a la ART.\n{datosArt}\n\n*Clínica de la Unión* 🏥`
  },
  "9": {
    id: "9", label: "Alta otorgada por ART", emoji: "📄", requiresDate: false, hasBioquimico: false, hasCardiologo: false,
    text: `Hola *{name}* 👋\n\nBuen día.\n\nLe informamos que el alta fue otorgada por su *ART*, no por la *Clínica*. Por tal motivo, ya no debe concurrir a la *Clínica* por este siniestro, salvo que su *ART* emita una nueva autorización.\n\nSi no está de acuerdo con el alta o desea realizar un reclamo, deberá comunicarse directamente con su *ART*, ya que es la entidad responsable de esa decisión.\n{datosArt}\n\n💬 Si necesita más información, responda *INFO* y nos estaremos comunicando con usted.\n\n*Clínica de la Unión* 🏥`
  }
};

const PIE = "{datosCobertura}\n\n*Clínica de la Unión* 🏥";
const RETIRO = "📌 Puede retirar la orden por Mesa de Entrada de *Clínica de la Unión*.\n\n🚪 *Ingreso:* Roque Sáenz Peña.\n\n🕒 *Horarios:*\n• Lunes a viernes: 8 a 12 hs y 16 a 20 hs\n• Sábados: 8 a 12 hs";

/** Plantillas para pacientes de PAMI, obras sociales y privados ({quien} = "PAMI", "su obra social"...). */
function plantillasGenerales(quien) {
  return {
    g1: {
      id: "g1", label: "Turno", emoji: "📅", requiresDate: true,
      text: `Hola *{name}* 👋\n\n📅 Le recordamos su turno en *Clínica de la Unión*:\n\n• Día: {dia}\n• Hora: {hora}\n\n⚠️ *Importante:*\n🪪 Traer DNI físico${quien === "PAMI" ? " y credencial de PAMI" : quien ? " y credencial de la obra social" : ""}\n⏰ Llegar 10 minutos antes\n${PIE}`,
    },
    g2: {
      id: "g2", label: "Orden autorizada", emoji: "✅", requiresDate: false,
      text: `Hola *{name}* 👋\n\n✅ Su orden fue *autorizada*${quien ? ` por ${quien}` : ""}.\n\n${RETIRO}\n${PIE}`,
    },
    g3: {
      id: "g3", label: "Medicamentos", emoji: "💊", requiresDate: false,
      text: `Hola *{name}* 👋\n\n✅ Sus *medicamentos fueron aprobados*${quien ? ` por ${quien}` : ""}.\n\n${RETIRO}\n${PIE}`,
    },
    g4: {
      id: "g4", label: "Laboratorio", emoji: "🧪", requiresDate: true, hasBioquimico: true,
      text: `Hola *{name}* 👋\n\n✅ Su *estudio de laboratorio* tiene turno.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n⚠️ *Importante:*\n🥛 Debe asistir con 8 horas de AYUNO\n🪪 Traer DNI físico\n⏰ Llegar 10 minutos antes\n\n📍 *Lugar:* \n{bioquimico}\n${PIE}`,
    },
    g5: {
      id: "g5", label: "Ecografía", emoji: "🩻", requiresDate: true,
      text: `Hola *{name}* 👋\n\n✅ Su *ecografía* tiene turno.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n📍 *Lugar:* Sector BioImagen dentro de Clínica de la Unión.\n🛎️ Al ingresar, consultar en Mesa de Entrada.\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 10 minutos antes\n${PIE}`,
    },
    g6: {
      id: "g6", label: "Resonancia", emoji: "🧲", requiresDate: true,
      text: `Hola *{name}* 👋\n\n✅ Su *resonancia* tiene turno.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n📍 *Lugar:* Imágenes Médicas - Av. Siburu 1085\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 15 minutos antes\n👕 Asistir con ropa cómoda\n⚖️ Peso máximo permitido: 140 kg\n\n🚨 *Aviso:* Informar al personal si posee marcapasos, prótesis metálicas, implantes, válvula cardíaca o cirugías recientes.\n${PIE}`,
    },
    g7: {
      id: "g7", label: "Electrocardiograma", emoji: "❤️", requiresDate: true, hasCardiologo: true,
      text: `Hola *{name}* 👋\n\n✅ Su *electrocardiograma* tiene turno.\n\n📅 *Fecha del turno:* {dia} a las {hora}\n\n⚠️ *Importante:*\n🪪 Traer DNI físico\n⏰ Llegar 15 minutos antes\n\n{cardiologo}\n${PIE}`,
    },
    g8: {
      id: "g8", label: "Cirugía", emoji: "🏥", requiresDate: true,
      text: `Hola *{name}* 👋\n\n✅ Su cirugía fue programada${quien ? ` (autorizada por ${quien})` : ""}.\n\n📅 Fecha: {dia}\n🕒 Hora: {hora}\n\n⚠️ IMPORTANTE - LEER CON ATENCIÓN\n\nEl día de la cirugía deberá:\n\n🕒 Presentarse en la fecha y horario indicados.\n🥛 Concurrir en ayunas de 8 hs mínimo.\n🪪 Traer fotocopia del DNI, frente y dorso + DNI físico original.\n🚪 Anunciarse en Mesa de Entrada al ingresar.\n${PIE}`,
    },
  };
}

export const PLANTILLAS_DEFECTO = {
  ART: PLANTILLAS_ART,
  PAMI: plantillasGenerales("PAMI"),
  OS: plantillasGenerales("su obra social"),
  PRIVADO: plantillasGenerales(""),
};
