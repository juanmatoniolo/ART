// Historial de cambios de toda la base (lo ve solo SUPERROOT en /admin/root#historial).
//
// Cada escritura desde el navegador (SDK de Firebase o REST con fetch) deja una entrada en
// `auditoria_cambios/{pushId}`: quién (uid, nombre, roles), cuándo (hora del servidor), desde qué
// pantalla, qué registro y, campo por campo, el valor de antes y el de después.
//
// Cómo se engancha (no hace falta tocar las pantallas):
//   - SDK: next.config.mjs reemplaza "firebase/database" por lib/firebaseDatabaseAuditada.js,
//     que envuelve set / update / push / remove / runTransaction y llama a auditar().
//   - REST: lib/dbRestAuth.js (interceptor de fetch) llama a auditar() en PUT / PATCH / POST / DELETE.
// Las escrituras del servidor (API de usuarios) registran con lib/server/auditoriaServidor.js.
//
// Las reglas de la base (scripts/build-rules.mjs) dejan CREAR entradas (con la hora del servidor y el
// uid de quien escribe, no se puede falsear) y no dejan editarlas ni borrarlas. Solo ROOT las lee.
// Límite: es un registro hecho por el navegador; quien manipule su propio navegador podría evitarlo.
import * as RTDB from "@firebase/database";
import { getApps } from "firebase/app";
import { getAuth } from "firebase/auth";

export const NODO_AUDITORIA = "auditoria_cambios";

// Nodos que no se registran: el propio historial y los que son copia automática de otros
// (personas / atenciones se derivan de pacientes, PAMI, OS y privados, que sí se registran).
const EXCLUIDOS = new Set([NODO_AUDITORIA, "auditoria_root", "personas", "atenciones"]);

const MAX_CAMPOS = 150; // campos por entrada
const MAX_TEXTO = 400; // caracteres por valor
const MAX_LECTURAS = 40; // rutas que se leen para saber el valor anterior
const ESPERA_LECTURA_MS = 2500;
const SIN_DATO = Symbol("sin-dato");

export const raizDe = (ruta) => String(ruta || "").split("/")[0];
const unir = (a, b) => [a, b].filter((x) => x !== "" && x != null).join("/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");

/** Ruta ("pacientes/-Nx1/trabajador") de una referencia del SDK. */
export function rutaDeRef(r) {
  try {
    return decodeURIComponent(new URL(r.toString()).pathname).replace(/^\/+|\/+$/g, "");
  } catch {
    return "";
  }
}

export const seAudita = (ruta) => !EXCLUIDOS.has(raizDe(ruta));

/** Valor para mostrar: texto corto. null si no hay valor. */
function texto(v) {
  if (v === SIN_DATO) return "(sin dato)";
  if (v === null || v === undefined) return null;
  if (typeof v === "object" && v[".sv"] !== undefined) return "(hora del servidor)";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > MAX_TEXTO ? `${s.slice(0, MAX_TEXTO)}…` : s;
}

/** { a: { b: 1 } } -> { "a/b": 1 }. Hojas: valores simples, objetos vacíos o sentinelas del servidor. */
function aplanar(v, base, out) {
  if (v && typeof v === "object" && v[".sv"] === undefined && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) aplanar(x, unir(base, k), out);
  } else {
    out[base] = v === undefined ? null : v;
  }
  return out;
}

/** Diferencias campo por campo entre antes y después (rutas completas). */
export function diferencias(ruta, antes, despues) {
  if (antes === SIN_DATO) {
    const d = aplanar(despues, ruta, {});
    return Object.entries(d).map(([r, v]) => ({ ruta: r, antes: texto(SIN_DATO), despues: texto(v) }));
  }
  const a = aplanar(antes ?? null, ruta, {});
  const d = aplanar(despues ?? null, ruta, {});
  const out = [];
  for (const r of new Set([...Object.keys(a), ...Object.keys(d)])) {
    const va = a[r] ?? null, vd = d[r] ?? null;
    // Un objeto que pasa a tener hijos aparece como hoja null en el otro lado: se omite esa hoja vacía
    if (va === null && vd === null) continue;
    if (JSON.stringify(va) === JSON.stringify(vd)) continue;
    out.push({ ruta: r, antes: texto(va), despues: texto(vd) });
  }
  return out;
}

function quien() {
  let uid = "anonimo", email = "";
  try {
    const u = getApps().length ? getAuth().currentUser : null;
    if (u) { uid = u.uid; email = u.email || ""; }
  } catch { /* sin Auth */ }
  let ses = null, imp = null;
  try {
    ses = JSON.parse(localStorage.getItem("userSession") || "null");
    imp = JSON.parse(sessionStorage.getItem("impersonation") || "null");
  } catch { /* sin almacenamiento */ }
  const propia = ses && ses.uid === uid ? ses : null;
  return {
    uid,
    usuario: propia?.nombre || propia?.user || (email ? email.split("@")[0] : uid === "anonimo" ? "Sin sesión (formulario público)" : uid),
    email: email && !email.endsWith(".internal") ? email : "",
    roles: propia?.roles || [],
    ...(imp?.actorNombre ? { impersonadoPor: imp.actorNombre } : {}),
  };
}

async function leer(raiz, ruta) {
  try {
    const snap = await Promise.race([
      RTDB.get(ruta ? RTDB.child(raiz, ruta) : raiz),
      new Promise((_, rej) => setTimeout(() => rej(new Error("tiempo")), ESPERA_LECTURA_MS)),
    ]);
    return snap.val();
  } catch {
    return SIN_DATO; // sin permiso de lectura o sin conexión
  }
}

/** Guarda la entrada (no corta la escritura del usuario si falla). */
function registrar(raiz, entrada) {
  const limpia = JSON.parse(JSON.stringify(entrada));
  return RTDB.push(RTDB.child(raiz, NODO_AUDITORIA), { ...limpia, ts: RTDB.serverTimestamp() })
    .catch((e) => console.warn("Historial de cambios: no se pudo registrar", e?.message || e));
}

/**
 * Ejecuta una escritura y la registra.
 *   raiz:     referencia a la raíz de la base
 *   accion:   "editar" | "reemplazar" | "alta" | "borrar" | "transaccion"
 *   ruta:     ruta base de la operación
 *   cambios:  [{ ruta, valor }] lo que se escribe (valor null = borrar)
 *   ejecutar: () => Promise (la escritura real)
 *   leerAntes: si hay que leer el valor anterior (no hace falta en altas)
 *   exito:    (resultado) => boolean (para fetch: res.ok)
 *   rutaFinal: (resultado) => ruta real cuando se conoce después (POST por REST)
 */
export async function auditar({ raiz, accion, ruta, cambios, ejecutar, leerAntes = true, exito, rutaFinal, origen = "sdk" }) {
  const auditables = (cambios || []).filter((c) => seAudita(c.ruta));
  if (!raiz || !auditables.length || typeof window === "undefined") return ejecutar();

  const antes = leerAntes && auditables.length <= MAX_LECTURAS
    ? await Promise.all(auditables.map((c) => leer(raiz, c.ruta)))
    : auditables.map(() => (leerAntes ? SIN_DATO : null));

  const resultado = await ejecutar();
  try {
    if (exito && !exito(resultado)) return resultado;
    let fin = auditables;
    if (rutaFinal) {
      const r = await rutaFinal(resultado);
      if (r) fin = auditables.map((c) => ({ ...c, ruta: r }));
    }
    const campos = fin.flatMap((c, i) => diferencias(c.ruta, antes[i], c.valor));
    if (campos.length) {
      registrar(raiz, {
        ...quien(),
        accion,
        origen,
        ruta: rutaFinal && fin[0] ? fin[0].ruta : ruta,
        pantalla: window.location.pathname,
        tsCliente: Date.now(),
        totalCampos: campos.length,
        cambios: campos.slice(0, MAX_CAMPOS),
      });
    }
  } catch (e) {
    console.warn("Historial de cambios:", e?.message || e);
  }
  return resultado;
}

/** Para transacciones: el valor anterior se conoce dentro de la función de actualización. */
export function registrarDirecto(raiz, { accion, ruta, antes, despues, origen = "sdk" }) {
  if (!seAudita(ruta) || typeof window === "undefined") return;
  const campos = diferencias(ruta, antes, despues);
  if (!campos.length) return;
  registrar(raiz, {
    ...quien(), accion, origen, ruta, pantalla: window.location.pathname, tsCliente: Date.now(),
    totalCampos: campos.length, cambios: campos.slice(0, MAX_CAMPOS),
  });
}

export { SIN_DATO, unir as unirRutas };
