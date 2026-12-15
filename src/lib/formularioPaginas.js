// Formulario único de internación: src/templates/INT-UIT-FOJA.pdf (decisión del usuario, 2026-12-15).
// Tiene las 3 posibilidades (internación en piso, UTI y cirugía). Este archivo dice qué hojas van
// en cada caso y cuáles tienen dorso impreso. Lo usan las API (servidor) y las pantallas (cliente).
//
// Hojas de INT-UIT-FOJA.pdf:
//   1 Identificación y diagnóstico          8 Hoja de enfermería
//   2 Consentimiento general de internación 9 Ingreso UTI
//   3 Anamnesis y examen físico             10 Evolución UTI
//   4 Evolución                             11 Epicrisis UTI
//   5 Epicrisis                             12 Indicaciones UTI
//   6 Indicaciones médicas                  13 Consentimiento para intervenciones quirúrgicas
//   7 Signos vitales                        14 Foja quirúrgica

export const PAGINAS_FORMULARIO = {
  PISO: [1, 2, 3, 4, 5, 6, 7, 8],
  UTI: [1, 2, 9, 10, 11, 12],
  // Mismo orden que tenía FRENTE-CX.pdf (que era una copia de estas hojas)
  CX: [1, 13, 2, 3, 4, 5, 6, 14, 7, 8],
};

// Hojas del frente que tienen dorso impreso -> índice (desde 0) de la página en DORSO-CX.pdf.
// El resto lleva la hoja "No evolucionar aquí".
export const DORSO_DE_HOJA = {
  1: 0, // compromiso de pago del responsable
  13: 1, // puntos 8 y 9 del consentimiento quirúrgico
};

/** Número de HC con separador de miles para el PDF: "12345" -> "12.345". Si tiene letras, queda igual. */
export function formatoHC(v) {
  const s = String(v ?? "").trim();
  const dig = s.replace(/\./g, "");
  if (!/^\d+$/.test(dig)) return s;
  return String(Number(dig)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

// Otros nombres con los que se guarda el tipo (PAMI guarda las cirugías como "CIRUGIA").
const ALIAS = { CIRUGIA: "CX", "CIRUGÍA": "CX", QUIROFANO: "CX", "QUIRÓFANO": "CX" };

/** Hojas para un tipo de ingreso (PISO, UTI o CX/CIRUGIA). Cualquier otro valor -> PISO. */
export function paginasPorTipo(tipo) {
  const t = String(tipo || "").trim().toUpperCase();
  return PAGINAS_FORMULARIO[ALIAS[t] || t] || PAGINAS_FORMULARIO.PISO;
}
