// Genera database.rules.json a partir de la matriz de permisos por rol.
// Uso: node scripts/build-rules.mjs
//
// Reglas generales:
// - Hay que estar logueado y con el servicio activo (usuarios/{uid}/activo === true).
// - ROOT y ADM pueden leer/escribir todos los nodos de datos.
// - usuarios/ solo lo escribe el servidor (API con Admin SDK): nadie puede
//   darse roles a sí mismo desde el navegador.
// - Un permiso otorgado en un nodo padre no se puede quitar en un hijo,
//   por eso no hay permiso en la raíz: cada nodo se declara aparte.
import fs from "node:fs";

import { DATA_NODES as NODES, ANY } from "../src/lib/permissions.js";

const ACTIVE =
  "auth != null && root.child('usuarios').child(auth.uid).child('activo').val() === true";
const has = (role) => `root.child('usuarios').child(auth.uid).child('roles').child('${role}').val() === true`;

function allow(roles) {
  if (roles === ANY) return ACTIVE;
  const all = ["ROOT", "ADM", ...roles];
  return `${ACTIVE} && (${all.map(has).join(" || ")})`;
}

const PUBLIC_CREATE = { ".write": "!data.exists() && newData.exists() && newData.hasChildren()" };

function nodeRules({ rw, r, publicCreate, indexOn, children }) {
  const readRoles = r === ANY ? ANY : [...rw, ...(r || [])];
  const rules = { ".read": allow(readRoles), ".write": allow(rw) };
  // Permisos extra en hijos: RTDB suma permisos hacia abajo (no se pueden quitar)
  for (const [k, c] of Object.entries(children || {})) {
    const cr = [...(c.rw || []), ...(c.r || [])];
    rules[k] = { ".read": allow(cr), ".write": allow(c.rw || []) };
    if (c.indexOn?.length) rules[k][".indexOn"] = c.indexOn;
    if (c.publicCreate) rules[k].$id = PUBLIC_CREATE;
  }
  if (indexOn?.length) rules[".indexOn"] = indexOn;
  // Formulario público: solo puede CREAR registros nuevos (no leer, editar ni borrar)
  if (publicCreate) rules.$id = PUBLIC_CREATE;
  return rules;
}

const rules = {
  rules: {
    usuarios: {
      ".read": allow([]), // listado completo: ADM / ROOT
      ".write": false, // solo el servidor (Admin SDK)
      $uid: {
        ".read": "auth != null && auth.uid === $uid", // cada uno su propio perfil (aunque esté cortado)
      },
    },
    ...Object.fromEntries(Object.entries(NODES).map(([k, v]) => [k, nodeRules(v)])),
    // Historial de cambios (lib/auditoria.js): solo SUPERROOT (rol ROOT) lo lee. Cualquiera puede
    // AGREGAR una entrada, con la hora del servidor y su propio uid ("anonimo" sin sesión, para los
    // formularios públicos). Nadie puede editar ni borrar entradas (tampoco ROOT ni ADM).
    auditoria_cambios: {
      ".read": `${ACTIVE} && ${has("ROOT")}`,
      ".write": false,
      ".indexOn": ["ts", "uid"],
      $id: {
        ".write":
          "!data.exists() && newData.exists() && newData.child('ts').val() === now && " +
          "((auth != null && newData.child('uid').val() === auth.uid) || (auth == null && newData.child('uid').val() === 'anonimo'))",
      },
    },
    // Cualquier otro nodo: solo ADM / ROOT
    $other: { ".read": allow([]), ".write": allow([]) },
  },
};

const out = new URL("../database.rules.json", import.meta.url);
fs.writeFileSync(out, JSON.stringify(rules, null, 2) + "\n");
console.log(`database.rules.json generado: ${Object.keys(NODES).length + 2} nodos.`);
export default rules;
