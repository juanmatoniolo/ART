// Matriz de permisos sobre los DATOS (nodos de la Realtime Database).
// La usan: scripts/build-rules.mjs (genera database.rules.json) y el dashboard ROOT.
// ROOT y ADM tienen acceso a todos los nodos; acá se listan los demás roles.

const FARMACIA = ["FARMACIA"];
// Roles que trabajan en Admisión (Mesa de entrada y Recepción)
const ADMISION = ["MESA_ENTRADA", "RECEPCION"];
// Quienes cargan pacientes desde el formulario único de ingreso (Admisión + Enfermería)
const CARGA = [...ADMISION, "ENFERMERO"];
export const ANY = "*"; // cualquier usuario activo

// nodo: { label, rw: roles que leen y escriben, r: roles que solo leen, publicCreate,
//         indexOn: campos indexados para consultas (orderBy/equalTo),
//         children: { subnodo: { rw, r } } permisos EXTRA en un hijo (se suman a los del padre) }
export const DATA_NODES = {
  // publicCreate: la pantalla pública /Siniestro crea pacientes sin login (no puede leer ni editar)
  pacientes: { label: "Pacientes", rw: ["ADMINISTRADOR", "OS", ...CARGA], publicCreate: true },
  // Pacientes generales: un registro por persona (clave = DNI canónico, lib/dni.js) con los datos
  // que sirven para todas las coberturas. Ver lib/personas.js.
  // publicCreate: /Siniestro sin login crea la persona si no existe (no puede leer ni editar).
  personas: { label: "Pacientes generales", rw: ["ADMINISTRADOR", "OS", ...CARGA], publicCreate: true },
  // Atenciones por cobertura (lo propio de ART, PAMI, OS o privado + personaId).
  // Separadas por cobertura para mantener los permisos por rol. El id es la clave del registro viejo.
  atenciones: {
    label: "Atenciones por cobertura",
    rw: [],
    children: {
      ART: { rw: ["ADMINISTRADOR", "OS", ...CARGA], publicCreate: true, indexOn: ["personaId"] },
      PAMI: { rw: ["ADMINISTRADOR", ...CARGA], indexOn: ["personaId"] },
      OS: { rw: ["OS", ...CARGA], r: ["ADMINISTRADOR"], indexOn: ["personaId"] },
      PRIVADO: { rw: CARGA, r: ["ADMINISTRADOR"], indexOn: ["personaId"] },
    },
  },
  "historias-clinicas": { label: "Historias clínicas (piso)", rw: ["ADMINISTRADOR", ...CARGA] },
  "historias-clinica-uti": { label: "Historias clínicas (UTI)", rw: ["ADMINISTRADOR", ...CARGA] },
  counters: { label: "Numeradores de HC", rw: ["ADMINISTRADOR", ...CARGA] },
  // publicCreate: la pantalla pública /ingresos crea ingresos sin login
  "ingresos-pacientes": { label: "Ingresos de pacientes", rw: ["ADMINISTRADOR", ...CARGA], publicCreate: true },
  UTI: { label: "UTI", rw: ["UTI"] },
  // Croquis de habitaciones y camas (Admisión). ART (incluye PAMI), Obras sociales y UTI lo ven sin editar.
  // Enfermería: lee todo y escribe solo camas e historial (ocupar, trasladar, egreso), no la estructura.
  habitaciones: {
    label: "Habitaciones y camas",
    rw: ADMISION,
    r: ["ADMINISTRADOR", "OS", "UTI", "ENFERMERO"],
    children: { camas: { rw: ["ENFERMERO"] }, historial: { rw: ["ENFERMERO"] } },
  },
  // Movimientos de camas: ingresos, egresos, traslados (piso <-> UTI), cambios de estado y de HC.
  // Nodo aparte para que el croquis en vivo no descargue todo el historial.
  "movimientos-camas": { label: "Movimientos de camas", rw: CARGA, r: ["ADMINISTRADOR", "OS", "UTI"], indexOn: ["at"] },
  // Pacientes privados (particulares). Clave = DNI, o "SD-..." si no tiene documento.
  // ADMINISTRADOR (ART) los lee para el selector de pacientes de CX.
  "pacientes-privados": { label: "Pacientes privados", rw: CARGA, r: ["ADMINISTRADOR"] },
  // publicCreate: la pantalla pública /foja crea fojas sin login (las plantillas no: ya existen)
  fojaqx: { label: "Fojas quirúrgicas", rw: ["MEDICO", "ADMINISTRADOR"], publicCreate: true },
  plantillas_qx: { label: "Plantillas de fojas", rw: ["MEDICO"] },
  cirugias: { label: "Cirugías programadas", rw: ["ADMINISTRADOR"], r: ["MEDICO"] },
  "solicitudes-cirugia": {
    label: "Solicitudes de cirugía",
    rw: ["ADMINISTRADOR"],
    r: ["MEDICO"],
    publicCreate: true,
  },
  // Mesa de entrada: solo PAMI/pacientes (alta y edición desde Admisión e Ingresos)
  PAMI: { label: "PAMI", rw: ["ADMINISTRADOR"], children: { pacientes: { rw: CARGA } } },
  "ART-MAILS": { label: "Comunicador ART", rw: ["ADMINISTRADOR"] },
  Facturacion: { label: "Facturación", rw: ["ADMINISTRADOR", "OS"], indexOn: ["estado"] },
  // Mesa de entrada: solo OS/pacientes
  OS: { label: "Obras sociales", rw: ["OS"], children: { pacientes: { rw: CARGA, r: ["ADMINISTRADOR"] } } },
  facturacionOS: { label: "Facturación OS", rw: ["OS"] },
  laboratorios: { label: "Laboratorios", rw: ["OS"] },
  nomencladores: { label: "Nomencladores", rw: ["OS"] },
  convenios: { label: "Convenios", rw: ["ADMINISTRADOR", "OS"], r: ANY },
  medicos: { label: "Médicos", rw: ["OS", "ADMINISTRADOR"] },
  medydescartables: { label: "Medicación y descartables", rw: [...FARMACIA, "ADMINISTRADOR", "OS"] },
  movimientos: { label: "Movimientos de farmacia", rw: FARMACIA },
  auditoria_movimientos: { label: "Auditoría de farmacia", rw: FARMACIA },
  listas_precios: { label: "Listas de precios", rw: FARMACIA },
  WHATSAPP: { label: "WhatsApp", rw: [] },
  rp: { label: "Recetas (RP)", rw: [] },
  snippets: { label: "Snippets", rw: [] },
  users: { label: "Usuarios (sistema viejo)", rw: [] },
};

/** Acceso de un rol a un nodo: "rw" | "r" | null. ROOT y ADM: "rw" en todo. */
export function accessOf(roleId, node) {
  if (roleId === "ROOT" || roleId === "ADM") return "rw";
  const n = DATA_NODES[node];
  if (!n) return null;
  if (n.rw.includes(roleId)) return "rw";
  if (n.r === ANY || n.r?.includes(roleId)) return "r";
  // Permiso solo en algunos hijos (ej. PAMI/pacientes): se informa como parcial
  const hijos = Object.values(n.children || {});
  if (hijos.some((c) => c.rw?.includes(roleId) || c.r?.includes(roleId))) return "parcial";
  return null;
}
