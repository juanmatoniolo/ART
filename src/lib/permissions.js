// Matriz de permisos sobre los DATOS (nodos de la Realtime Database).
// La usan: scripts/build-rules.mjs (genera database.rules.json) y el dashboard ROOT.
// ROOT y ADM tienen acceso a todos los nodos; acá se listan los demás roles.

const FARMACIA = ["FARMACIA"];
// Roles que trabajan en Admisión (Mesa de entrada y Recepción)
const ADMISION = ["MESA_ENTRADA", "RECEPCION"];
// Quienes cargan pacientes desde el formulario único de ingreso (Admisión + Enfermería)
const CARGA = [...ADMISION, "ENFERMERO"];
export const ANY = "*"; // cualquier usuario activo
// Cada cobertura solo la ve su rol (pedido del usuario, 2026-12-15): ART (id ADMINISTRADOR) solo ART,
// PAMI solo PAMI, OS solo obras sociales. Admisión y Enfermería (CARGA) ven y cargan todas.
// Lo compartido entre coberturas (personas, historias clínicas, ingresos, camas) lo filtran las
// pantallas con lib/coberturaRol.js.
const CLINICOS = ["ADMINISTRADOR", "PAMI"]; // trabajan con HC e ingresos de su cobertura

// nodo: { label, rw: roles que leen y escriben, r: roles que solo leen, publicCreate,
//         indexOn: campos indexados para consultas (orderBy/equalTo),
//         children: { subnodo: { rw, r } } permisos EXTRA en un hijo (se suman a los del padre) }
export const DATA_NODES = {
  // publicCreate: la pantalla pública /Siniestro crea pacientes sin login (no puede leer ni editar)
  pacientes: { label: "Pacientes ART", rw: ["ADMINISTRADOR", ...CARGA], publicCreate: true },
  // Pacientes generales: un registro por persona (clave = DNI canónico, lib/dni.js) con los datos
  // que sirven para todas las coberturas. Ver lib/personas.js.
  // publicCreate: /Siniestro sin login crea la persona si no existe (no puede leer ni editar).
  // Padrón para no duplicar (nombre, DNI, HC): lo usan las altas de todas las coberturas.
  personas: { label: "Pacientes generales", rw: [...CLINICOS, "OS", ...CARGA], publicCreate: true },
  // Atenciones por cobertura (lo propio de ART, PAMI, OS o privado + personaId).
  // Separadas por cobertura para mantener los permisos por rol. El id es la clave del registro viejo.
  atenciones: {
    label: "Atenciones por cobertura",
    rw: [],
    children: {
      ART: { rw: ["ADMINISTRADOR", ...CARGA], publicCreate: true, indexOn: ["personaId"] },
      PAMI: { rw: ["PAMI", ...CARGA], indexOn: ["personaId"] },
      OS: { rw: ["OS", ...CARGA], indexOn: ["personaId"] },
      PRIVADO: { rw: CARGA, indexOn: ["personaId"] },
    },
  },
  "historias-clinicas": { label: "Historias clínicas (piso)", rw: [...CLINICOS, ...CARGA] },
  "historias-clinica-uti": { label: "Historias clínicas (UTI)", rw: [...CLINICOS, ...CARGA] },
  counters: { label: "Numeradores de HC", rw: [...CLINICOS, ...CARGA] },
  // publicCreate: la pantalla pública /ingresos crea ingresos sin login
  "ingresos-pacientes": { label: "Ingresos de pacientes", rw: [...CLINICOS, ...CARGA], publicCreate: true },
  UTI: { label: "UTI", rw: ["UTI"] },
  // Croquis de habitaciones y camas (Admisión). ART, PAMI, Obras sociales, UTI y Médicos lo ven sin editar.
  // Enfermería: lee todo y escribe solo camas e historial (ocupar, trasladar, egreso), no la estructura.
  habitaciones: {
    label: "Habitaciones y camas",
    rw: ADMISION,
    r: [...CLINICOS, "OS", "UTI", "ENFERMERO", "MEDICO"],
    children: { camas: { rw: ["ENFERMERO"] }, historial: { rw: ["ENFERMERO"] } },
  },
  // Movimientos de camas: ingresos, egresos, traslados (piso <-> UTI), cambios de estado y de HC.
  // Nodo aparte para que el croquis en vivo no descargue todo el historial.
  // Trae pacientes de todas las coberturas: ART, PAMI y OS no lo leen (ven el croquis filtrado).
  "movimientos-camas": { label: "Movimientos de camas", rw: CARGA, r: ["UTI"], indexOn: ["at"] },
  // Pacientes privados (particulares). Clave = DNI, o "SD-..." si no tiene documento.
  "pacientes-privados": { label: "Pacientes privados", rw: CARGA },
  // publicCreate: la pantalla pública /foja crea fojas sin login (las plantillas no: ya existen)
  // porDueno (2026-12-16): cada médico lee y edita SOLO las fojas con creadoPor/uid = su uid, y solo
  // con la consulta orderByChild("creadoPor/uid").equalTo(uid). No puede borrar fojas (sí sus plantillas).
  // Hijos con la misma regla: plantilla (plantillas de /foja). Ver scripts/build-rules.mjs y
  // scripts/asignar-fojas.mjs (asigna las fojas viejas a cada médico por el nombre del cirujano).
  fojaqx: {
    label: "Fojas quirúrgicas",
    rw: ["ADMINISTRADOR"],
    porDueno: { roles: ["MEDICO"], hijos: ["plantilla"] },
    publicCreate: true,
  },
  plantillas_qx: { label: "Plantillas de fojas", rw: ["MEDICO"] },
  cirugias: { label: "Cirugías programadas", rw: ["ADMINISTRADOR"], r: ["MEDICO"] },
  "solicitudes-cirugia": {
    label: "Solicitudes de cirugía",
    rw: ["ADMINISTRADOR"],
    r: ["MEDICO"],
    publicCreate: true,
  },
  // Rol PAMI: todo PAMI. Admisión y Enfermería: solo PAMI/pacientes (alta y edición)
  PAMI: { label: "PAMI", rw: ["PAMI"], children: { pacientes: { rw: CARGA } } },
  "ART-MAILS": { label: "Comunicador ART", rw: ["ADMINISTRADOR"] },
  Facturacion: { label: "Facturación", rw: ["ADMINISTRADOR", "OS"], indexOn: ["estado"] },
  // Mesa de entrada: solo OS/pacientes
  OS: { label: "Obras sociales", rw: ["OS"], children: { pacientes: { rw: CARGA } } },
  facturacionOS: { label: "Facturación OS", rw: ["OS"] },
  laboratorios: { label: "Laboratorios", rw: ["OS"] },
  nomencladores: { label: "Nomencladores", rw: ["OS"] },
  convenios: { label: "Convenios", rw: ["ADMINISTRADOR", "OS"], r: ANY },
  medicos: { label: "Médicos", rw: ["OS", "ADMINISTRADOR"] },
  medydescartables: { label: "Medicación y descartables", rw: [...FARMACIA, "ADMINISTRADOR", "OS"], r: ["PAMI"] },
  movimientos: { label: "Movimientos de farmacia", rw: FARMACIA },
  auditoria_movimientos: { label: "Auditoría de farmacia", rw: FARMACIA },
  listas_precios: { label: "Listas de precios", rw: FARMACIA },
  // Plantillas del Comunicador (components/Comunicador), una por cobertura: cada rol edita las suyas
  // y Admisión (ve todos los pacientes) usa y crea las de todas. El resto de WHATSAPP: solo ROOT/ADM.
  WHATSAPP: {
    label: "WhatsApp",
    rw: [],
    children: {
      mensajes: { rw: ["ADMINISTRADOR", ...ADMISION] },
      mensajesPAMI: { rw: ["PAMI", ...ADMISION] },
      mensajesOS: { rw: ["OS", ...ADMISION] },
      mensajesPRIVADO: { rw: ADMISION },
    },
  },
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
  // Solo lo propio (fojaqx: cada médico sus fojas)
  if (n.porDueno?.roles?.includes(roleId)) return "parcial";
  if (n.r === ANY || n.r?.includes(roleId)) return "r";
  // Permiso solo en algunos hijos (ej. PAMI/pacientes): se informa como parcial
  const hijos = Object.values(n.children || {});
  if (hijos.some((c) => c.rw?.includes(roleId) || c.r?.includes(roleId))) return "parcial";
  return null;
}
