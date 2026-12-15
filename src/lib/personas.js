// Pacientes generales (`personas`) y atenciones por cobertura (`atenciones/{ART|PAMI|OS|PRIVADO}`).
//
//   personas/{dni}      datos que sirven para todas las coberturas: apellido, nombre, dni, documento,
//                       nacimiento, sexo, telefono, domicilio, familiar { nombre, parentesco, telefono },
//                       hcPiso, hcUti, hcAnteriores, coberturas { ART: true|false, ... }
//   atenciones/ART/{id} lo propio del siniestro (ART, empleador, consulta, fechas, estado) + personaId.
//                       El id es la misma clave que `pacientes/{id}`, así facturas e ingresos siguen
//                       apuntando bien. `datosOriginales` guarda los datos del trabajador tal como vinieron.
//
// Transición: `pacientes` sigue siendo la fuente que leen las pantallas viejas (PDF, facturación,
// estadísticas). Toda escritura en `pacientes` se refleja acá con sincronizarSiniestroART / espejarART.
// Si una escritura acá falla (por ejemplo, reglas sin publicar), el script
// `scripts/migrate-personas.mjs --apply` la completa después: se puede correr las veces que haga falta.
import { db } from "./firebase";
import { ref, get, set, update, query, orderByChild, equalTo } from "firebase/database";
import { dniCanon, onlyDigits } from "./dni";

export const PERSONAS = "personas";
export const ATENCIONES = "atenciones";

const vacio = (v) => v === undefined || v === null || String(v).trim() === "";
// RTDB rechaza undefined
const clean = (o) => JSON.parse(JSON.stringify(o));

/** Clave de la persona: DNI canónico de 6 a 9 dígitos, o "" si el documento no sirve. */
export function personaId(dni) {
  const c = dniCanon(dni);
  if (c.length < 6 || c.length > 9 || /^(\d)\1+$/.test(c) || c === "12345678" || c === "123456789") return ""; // relleno
  return c;
}

/** Persona por DNI ({ id, ...datos }) o null. Requiere sesión con permiso de lectura. */
export async function obtenerPersona(dni) {
  const id = personaId(dni);
  if (!id) return null;
  const snap = await get(ref(db, `${PERSONAS}/${id}`));
  return snap.exists() ? { id, ...snap.val() } : null;
}

/** Datos generales a partir del `trabajador` de un siniestro ART. Solo los campos con valor. */
export function personaDesdeTrabajador(t = {}) {
  const datos = {
    apellido: t.apellido,
    nombre: t.nombre,
    documento: t.dni,
    nacimiento: t.nacimiento,
    sexo: t.sexo,
    telefono: onlyDigits(t.telefono),
    calle: t.calle,
    numero: t.numero,
    piso: t.piso,
    depto: t.depto,
    localidad: t.localidad,
    provincia: t.provincia,
    cp: onlyDigits(t.cp),
  };
  return Object.fromEntries(Object.entries(datos).filter(([, v]) => !vacio(v)).map(([k, v]) => [k, String(v).trim()]));
}

/** Familiar normalizado, o null si no tiene nombre ni teléfono. */
export function normalizarFamiliar(f) {
  if (!f) return null;
  const out = {
    nombre: String(f.nombre ?? "").trim().toUpperCase(),
    parentesco: String(f.parentesco ?? f.parentezco ?? "").trim().toUpperCase(),
    telefono: onlyDigits(f.telefono),
  };
  return out.nombre || out.telefono ? Object.fromEntries(Object.entries(out).filter(([, v]) => v)) : null;
}

/** Atención ART a partir del registro de `pacientes`: todo menos los datos del trabajador. */
export function atencionART(key, payload, pid) {
  const { trabajador, ...resto } = payload || {};
  return clean({
    ...resto,
    estado: resto.estado === "cerrado" ? "cerrado" : "abierto",
    personaId: pid || null,
    datosOriginales: trabajador || null,
    legacy: `pacientes/${key}`,
    syncedAt: Date.now(),
  });
}

/** Recalcula personas/{id}/coberturas/ART según sus atenciones ART (true si hay alguna abierta). */
export async function recalcularCoberturaART(pid) {
  if (!pid) return;
  const snap = await get(query(ref(db, `${ATENCIONES}/ART`), orderByChild("personaId"), equalTo(pid)));
  const lista = Object.values(snap.val() || {}).filter((a) => !a.eliminado);
  const existe = (await get(ref(db, `${PERSONAS}/${pid}/updatedAt`))).exists();
  if (!existe) return;
  await set(ref(db, `${PERSONAS}/${pid}/coberturas/ART`), lista.some((a) => a.estado !== "cerrado"));
}

/**
 * Refleja un siniestro ART recién guardado en `pacientes/{key}` en el modelo nuevo:
 * atención ART + datos generales de la persona (+ familiar si se pasa).
 *
 * - autorizado (con sesión): actualiza la persona con los campos que tienen valor (nunca borra datos).
 * - sin sesión (pantalla pública): solo puede CREAR. Crea la atención y, si la persona no existe, la crea.
 *   Si ya existe no la puede modificar: la completa después el script de migración.
 *
 * Devuelve { personaId }. Lanza error si falla: quien llama decide si avisa (el dato ya quedó en `pacientes`).
 */
export async function sincronizarSiniestroART(key, payload, { autorizado = true, familiar, usuario = "" } = {}) {
  // Sin DNI válido: persona provisoria "SD-<id>" (se fusiona a mano cuando aparezca el documento)
  const dniOk = personaId(payload?.trabajador?.dni);
  const pid = dniOk || `SD-${key}`;
  const atencion = atencionART(key, payload, pid);
  const datos = personaDesdeTrabajador(payload?.trabajador);
  const fam = familiar === undefined ? undefined : normalizarFamiliar(familiar);
  const now = Date.now();

  if (!autorizado) {
    await set(ref(db, `${ATENCIONES}/ART/${key}`), atencion);
    if (pid) {
      try {
        await set(
          ref(db, `${PERSONAS}/${pid}`),
          clean({ ...datos, dni: dniOk, ...(dniOk ? {} : { sinDocumento: true }), ...(fam ? { familiar: fam } : {}), coberturas: { ART: true }, createdAt: now, updatedAt: now, origen: "carga pública" })
        );
      } catch {
        /* ya existe: sin sesión no se puede modificar */
      }
    }
    return { personaId: pid };
  }

  // Si al editar cambió el DNI, la persona anterior puede quedar sin ART abierta
  const anterior = (await get(ref(db, `${ATENCIONES}/ART/${key}/personaId`))).val();

  const cambios = { [`${ATENCIONES}/ART/${key}`]: atencion };
  if (pid) {
    const base = `${PERSONAS}/${pid}`;
    const existe = (await get(ref(db, `${base}/updatedAt`))).exists();
    for (const [k, v] of Object.entries(datos)) cambios[`${base}/${k}`] = v;
    if (fam !== undefined) cambios[`${base}/familiar`] = fam; // null = se borró el familiar
    cambios[`${base}/dni`] = dniOk;
    if (!dniOk) cambios[`${base}/sinDocumento`] = true;
    cambios[`${base}/updatedAt`] = now;
    if (usuario) cambios[`${base}/modifiedBy`] = usuario;
    if (!existe) {
      cambios[`${base}/createdAt`] = now;
      if (usuario) cambios[`${base}/createdBy`] = usuario;
    }
    if (atencion.estado !== "cerrado") cambios[`${base}/coberturas/ART`] = true;
  }
  await update(ref(db), cambios);

  if (pid && atencion.estado === "cerrado") await recalcularCoberturaART(pid);
  if (anterior && anterior !== pid) await recalcularCoberturaART(anterior);
  return { personaId: pid };
}

/**
 * Relee `pacientes/{key}` y lo refleja en la atención ART (usar después de cambiar el estado,
 * fusionar o borrar un paciente). Si el paciente ya no existe, la atención NO se borra:
 * queda marcada `eliminado: true` para no perder el dato.
 */
export async function espejarART(...keys) {
  for (const key of keys.flat().filter(Boolean)) {
    const snap = await get(ref(db, `pacientes/${key}`));
    if (snap.exists()) {
      await sincronizarSiniestroART(key, snap.val());
      continue;
    }
    const at = await get(ref(db, `${ATENCIONES}/ART/${key}`));
    if (!at.exists()) continue;
    await update(ref(db, `${ATENCIONES}/ART/${key}`), { eliminado: true, eliminadoAt: Date.now(), syncedAt: Date.now() });
    await recalcularCoberturaART(at.val().personaId);
  }
}

/** Igual que espejarART pero sin cortar el flujo: los errores solo se registran en la consola. */
export function espejarARTSilencioso(...keys) {
  return espejarART(...keys).catch((e) => console.warn("No se pudo reflejar en personas/atenciones:", e?.message || e));
}

/** Texto corto de las coberturas activas de una persona ("ART · PAMI"). */
export function coberturasActivas(p) {
  return Object.entries(p?.coberturas || {})
    .filter(([, v]) => v)
    .map(([k]) => (k === "PRIVADO" ? "Privado" : k))
    .join(" · ");
}

/* ───────────── PAMI, OS y privados (registro plano con clave = DNI) ───────────── */

const NODO_COBERTURA = { PAMI: "PAMI/pacientes", OS: "OS/pacientes", PRIVADO: "pacientes-privados" };
// Campos que son datos generales de la persona (el resto es propio de la cobertura). Igual que el script de migración.
const GENERALES = ["dni", "documento", "tipoDoc", "apellido", "nombre", "fechaNacimiento", "nacimiento", "sexo", "telefono",
  "domicilio", "calle", "numero", "piso", "depto", "localidad", "provincia", "cp", "lugarNacimiento", "familiar", "historiaClinica"];

/** Datos generales a partir de un registro de PAMI / OS / privados. Solo los campos con valor. */
export function personaDesdeRegistro(v = {}) {
  const datos = {
    apellido: v.apellido,
    nombre: v.nombre,
    documento: v.documento || v.dni,
    nacimiento: v.fechaNacimiento || v.nacimiento,
    sexo: v.sexo,
    telefono: onlyDigits(v.telefono),
    calle: v.domicilio || v.calle,
    localidad: v.localidad,
    provincia: v.provincia,
    cp: onlyDigits(v.cp),
    lugarNacimiento: v.lugarNacimiento,
  };
  return Object.fromEntries(Object.entries(datos).filter(([, x]) => !vacio(x)).map(([k, x]) => [k, String(x).trim()]));
}

/**
 * Refleja un paciente PAMI / OS / privado recién guardado en `{nodo}/{key}`:
 * atención de esa cobertura (lo propio: afiliado, obra social, OP, presupuestos) + datos generales de la persona.
 * Lee el registro completo, así no importa si quien guardó hizo set o update. Requiere sesión.
 */
export async function sincronizarPacienteCobertura(cobertura, key) {
  const nodo = NODO_COBERTURA[cobertura];
  if (!nodo || !key) return null;
  const snap = await get(ref(db, `${nodo}/${key}`));
  if (!snap.exists()) return null;
  const v = snap.val();
  const pid = personaId(v.dni || v.documento || (String(key).startsWith("SD-") ? "" : key)) || `SD-${String(key).replace(/^SD-/, "")}`;

  const propio = {}, originales = {};
  for (const [k, x] of Object.entries(v)) (GENERALES.includes(k) ? originales : propio)[k] = x;
  const atencion = clean({
    ...propio,
    estado: v.estado || "vigente",
    personaId: pid,
    datosOriginales: originales,
    legacy: `${nodo}/${key}`,
    syncedAt: Date.now(),
  });

  const base = `${PERSONAS}/${pid}`;
  const existe = (await get(ref(db, `${base}/updatedAt`))).exists();
  const dniOk = pid.startsWith("SD-") ? "" : pid;
  const cambios = { [`${ATENCIONES}/${cobertura}/${key}`]: atencion };
  for (const [k, x] of Object.entries(personaDesdeRegistro(v))) cambios[`${base}/${k}`] = x;
  const fam = normalizarFamiliar(v.familiar);
  if (fam) cambios[`${base}/familiar`] = fam;
  cambios[`${base}/dni`] = dniOk;
  if (!dniOk) cambios[`${base}/sinDocumento`] = true;
  cambios[`${base}/coberturas/${cobertura}`] = atencion.estado !== "cerrado";
  cambios[`${base}/updatedAt`] = Date.now();
  if (!existe) cambios[`${base}/createdAt`] = Date.now();
  await update(ref(db), cambios);
  return { personaId: pid };
}

/** Igual que sincronizarPacienteCobertura pero sin cortar el flujo (errores a la consola). */
export function sincronizarPacienteCoberturaSilencioso(cobertura, key) {
  return sincronizarPacienteCobertura(cobertura, key).catch((e) =>
    console.warn("No se pudo reflejar en personas/atenciones:", e?.message || e)
  );
}

/**
 * El registro `{nodo}/{key}` de PAMI / OS / privados se borró: la atención queda marcada como eliminada
 * (no se borra, para no perder datos) y la persona deja de figurar con esa cobertura.
 */
export async function quitarCoberturaPaciente(cobertura, key) {
  if (!NODO_COBERTURA[cobertura] || !key) return;
  const snap = await get(ref(db, `${ATENCIONES}/${cobertura}/${key}/personaId`));
  const cambios = {
    [`${ATENCIONES}/${cobertura}/${key}/eliminado`]: true,
    [`${ATENCIONES}/${cobertura}/${key}/syncedAt`]: Date.now(),
  };
  if (snap.exists()) cambios[`${PERSONAS}/${snap.val()}/coberturas/${cobertura}`] = false;
  else if (personaId(key)) cambios[`${PERSONAS}/${personaId(key)}/coberturas/${cobertura}`] = false;
  await update(ref(db), cambios);
}

/** Igual que quitarCoberturaPaciente pero sin cortar el flujo. */
export function quitarCoberturaPacienteSilencioso(cobertura, key) {
  return quitarCoberturaPaciente(cobertura, key).catch((e) =>
    console.warn("No se pudo marcar la atención como eliminada:", e?.message || e)
  );
}

/**
 * Datos de una persona (personas/{id}) con la forma de un paciente PAMI / OS / privado
 * (apellido, nombre, dni, fechaNacimiento, domicilio, familiar.parentezco...). Para completar formularios.
 */
export function registroDesdePersona(p = {}) {
  const fam = p.familiar || {};
  return {
    dni: p.dni || p.documento || "",
    apellido: p.apellido || "",
    nombre: p.nombre || "",
    fechaNacimiento: p.nacimiento || "",
    sexo: p.sexo || "",
    telefono: p.telefono || "",
    domicilio: p.calle || "",
    localidad: p.localidad || "",
    provincia: p.provincia || "",
    cp: p.cp || "",
    historiaClinica: p.hcPiso || "",
    familiar: { nombre: fam.nombre || "", parentezco: fam.parentesco || fam.parentezco || "", telefono: fam.telefono || "" },
  };
}

/* ───────────── Búsqueda ───────────── */

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

/**
 * Filtra personas por DNI (con o sin puntos, CUIL) o por apellido y nombre en cualquier orden.
 * `personas` = objeto { id: persona } (por ejemplo de useLiveNode("personas")). Devuelve hasta `max`.
 */
export function buscarPersonas(personas, texto, max = 8) {
  const q = String(texto || "").trim();
  if (q.length < 2) return [];
  const digitos = onlyDigits(q);
  const soloNumeros = digitos.length >= 3 && !/[a-zA-ZñÑ]/.test(q);
  const qDni = dniCanon(q);
  const palabras = sinTildes(q).split(/\s+/).filter(Boolean);
  const out = [];
  for (const [id, p] of Object.entries(personas || {})) {
    if (!p || typeof p !== "object") continue;
    let ok;
    if (soloNumeros) {
      const dni = String(p.dni || id);
      ok = dni.includes(qDni || digitos) || onlyDigits(p.documento).includes(digitos);
    } else {
      const nombre = sinTildes(`${p.apellido || ""} ${p.nombre || ""}`);
      ok = palabras.every((w) => nombre.includes(w));
    }
    if (ok) out.push({ id, ...p });
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out.slice(0, max);
}
