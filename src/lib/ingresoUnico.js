// Formulario único de ingreso (Habitaciones / Enfermería / Admisión).
// Separa PACIENTE (uno por persona, en el nodo de su cobertura) de INGRESO
// (cada internación o atención, en `ingresos-pacientes`, con la misma forma que
// crea la pantalla /ingresos para que siga apareciendo en su listado).
import { db } from "./firebase";
import { ref, get, set, update, push, runTransaction } from "firebase/database";
import { getShared } from "./dbCache";
import { dniCanon, mismoDni, clavesDni } from "./dni";
import { sincronizarSiniestroART, sincronizarPacienteCoberturaSilencioso, personaId } from "./personas";
import { calcularEdad as edadDesdeFecha } from "@/lib/fechas";

/** Refleja el siniestro en el paciente general (con su familiar) y la atención ART. No corta el guardado si falla. */
async function reflejarART(key, f, usuario) {
  try {
    const snap = await get(ref(db, `pacientes/${key}`));
    if (!snap.exists()) return;
    const familiar = { nombre: f.famNombre, parentesco: f.famParentezco, telefono: f.famTelefono };
    const tieneFamiliar = Object.values(familiar).some((v) => String(v || "").trim());
    await sincronizarSiniestroART(key, snap.val(), { familiar: tieneFamiliar ? familiar : undefined, usuario });
  } catch (e) {
    console.warn("No se pudo actualizar el paciente general:", e?.message || e);
  }
}

export const PRESTADOR = {
  nombre: "CLINICA DE LA UNION S.A",
  cuit: "30-70754530-1",
  calle: "Av. Siburu",
  nro: "1085",
  piso: "-",
  depto: "-",
  localidad: "Chajari",
  provincia: "Entre Rios",
  cp: "3228",
  celular: "3456-441580",
  mail: "clinicadelaunionart@gmail.com",
};

// Mismas opciones que /Siniestro
export const ART_OPTIONS = [
  "ASOCIART", "COMFYE", "FEDERACION PATRONAL AP", "FEDERACION PATRONAL ART", "IAPS AP", "IAPS ART",
  "LA SEGUNDA ART", "LA SEGUNDA PERSONAS", "MEDICAR WORK", "VICTORIA SEGUROS", "RECONQUISTA ART",
];

export const COBERTURAS = [
  { id: "PRIVADO", label: "Privado", path: "pacientes-privados" },
  { id: "ART", label: "ART", path: "pacientes" },
  { id: "OS", label: "Obra social", path: "OS/pacientes" },
  { id: "PAMI", label: "PAMI", path: "PAMI/pacientes" },
];

export const TIPOS_INGRESO = [
  { id: "AMBULATORIO", label: "Ambulatorio" },
  { id: "PISO", label: "Piso" },
  { id: "UTI", label: "UTI" },
];

export const onlyDigits = (s) => String(s ?? "").replace(/\D/g, "");
/** Clave del paciente: DNI canónico (acepta CUIL con o sin guiones y DNI con o sin 0; ver lib/dni.js). */
export const dniKey = (raw) => dniCanon(raw);
const up = (s) => String(s ?? "").trim().toUpperCase();
// RTDB rechaza undefined
const clean = (o) => JSON.parse(JSON.stringify(o));

export function formatIdField(value) {
  const d = onlyDigits(value);
  if (!d) return value || "";
  if (d.length === 11) return `${d.slice(0, 2)}-${d.slice(2, 4)}.${d.slice(4, 7)}.${d.slice(7, 10)}-${d.slice(10)}`;
  return d.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

// Acepta cualquier formato de fecha guardado (ver lib/fechas.js)
export function calcularEdad(nacimiento) {
	return edadDesdeFecha(nacimiento);
}

/** ¿El documento identifica a la persona (para buscar duplicados y usar de clave)? */
export const tieneDni = (f) => f.tipoDoc === "DNI" && dniCanon(f.documento).length >= 6 && dniCanon(f.documento).length <= 9;

/* ───────────── Búsqueda de pacientes existentes por DNI ───────────── */

const nombreDe = (v) => `${v.apellido || v.trabajador?.apellido || ""} ${v.nombre || v.trabajador?.nombre || ""}`.trim();

/** Busca el DNI en ART, PAMI, OS y Privados. Devuelve [{ cobertura, key, nombre, detalle, datos }]. */
export async function buscarPorDni(dni) {
  const claves = clavesDni(dni); // con y sin 0 adelante
  if (!claves.length || claves[0].length < 6) return [];
  const out = [];
  const directos = await Promise.all(
    COBERTURAS.filter((c) => c.id !== "ART").flatMap((c) =>
      claves.map(async (key) => {
        try {
          const snap = await get(ref(db, `${c.path}/${key}`));
          return snap.exists() ? { c, key, v: snap.val() } : null;
        } catch {
          return null;
        }
      })
    )
  );
  for (const r of directos.filter(Boolean)) {
    out.push({
      cobertura: r.c.id,
      key: r.key,
      nombre: nombreDe(r.v),
      detalle: [r.v.obraSocial, r.v.afiliado && `Afil. ${r.v.afiliado}`, r.v.historiaClinica && `HC ${r.v.historiaClinica}`].filter(Boolean).join(" · "),
      datos: r.v,
    });
  }
  // ART: un registro por siniestro (clave push), se filtra por DNI
  try {
    const snap = await getShared("pacientes");
    for (const [k, v] of Object.entries(snap.val() || {})) {
      if (!mismoDni(v?.trabajador?.dni, dni)) continue;
      out.push({
        cobertura: "ART",
        key: k,
        nombre: nombreDe(v),
        detalle: [v.ART?.nombre, v.ART?.nroSiniestro && `Siniestro ${v.ART.nroSiniestro}`, v.estado].filter(Boolean).join(" · "),
        datos: v,
      });
    }
  } catch {
    /* sin acceso a ART: se ignora */
  }
  return out;
}

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

/**
 * Busca por apellido, nombre o DNI dentro de una cobertura (PRIVADO, ART, OS, PAMI).
 * Devuelve hasta `max` resultados con la misma forma que buscarPorDni. ART: abiertos primero.
 * Sin texto devuelve los últimos `max` cargados o modificados.
 */
export async function buscarEnCobertura(cobertura, texto, max = 30) {
  const cfg = COBERTURAS.find((c) => c.id === cobertura);
  if (!cfg) return [];
  const q = sinTildes(texto).trim();
  const qDni = onlyDigits(texto);
  const palabras = q.split(/\s+/).filter(Boolean);
  const ultimos = !palabras.length && !qDni; // sin texto: los últimos cargados
  const snap = await getShared(cfg.path);
  const out = [];
  for (const [k, v] of Object.entries(snap.val() || {})) {
    if (!v || typeof v !== "object") continue;
    const nombre = nombreDe(v);
    const dni = onlyDigits(v.trabajador?.dni ?? v.dni ?? v.documento);
    const qCanon = dniCanon(texto);
    const okDni = qDni.length >= 3 && (dni.includes(qDni) || (qCanon.length >= 3 && dniCanon(dni).includes(qCanon)));
    const okNombre = palabras.length > 0 && palabras.every((p) => sinTildes(nombre).includes(p));
    if (!ultimos && !okDni && !okNombre) continue;
    const detalle =
      cobertura === "ART"
        ? [v.ART?.nombre, v.ART?.nroSiniestro && `Siniestro ${v.ART.nroSiniestro}`, v.estado || "abierto"]
        : [v.obraSocial, v.afiliado && `Afil. ${v.afiliado}`, v.historiaClinica && `HC ${v.historiaClinica}`];
    out.push({
      cobertura,
      key: k,
      nombre: nombre || "(sin nombre)",
      dni,
      detalle: [dni && `DNI ${dni}`, ...detalle].filter(Boolean).join(" · "),
      cerrado: v.estado === "cerrado",
      updatedAt: Number(v.updatedAt || v.createdAt || 0),
      datos: v,
    });
  }
  if (ultimos) out.sort((a, b) => b.updatedAt - a.updatedAt);
  else out.sort((a, b) => Number(a.cerrado) - Number(b.cerrado) || b.updatedAt - a.updatedAt);
  return out.slice(0, max);
}

/** Datos existentes -> campos del formulario (solo los que tenga). */
export function formDesdeExistente(r) {
  const v = r.datos || {};
  const t = v.trabajador || {};
  const fam = v.familiar || {};
  const doc = onlyDigits(t.dni ?? v.dni ?? v.documento);
  const base = {
    tipoDoc: doc ? "DNI" : v.tipoDoc === "PASAPORTE" ? "PASAPORTE" : "SIN",
    documento: doc || (v.tipoDoc === "PASAPORTE" ? v.documento || "" : ""),
    apellido: v.apellido || t.apellido || "",
    nombre: v.nombre || t.nombre || "",
    sexo: v.sexo || t.sexo || "",
    nacimiento: v.fechaNacimiento || t.nacimiento || "",
    telefono: v.telefono || t.telefono || "",
    calle: t.calle || v.calle || v.domicilio || "",
    numero: t.numero || v.numero || "",
    piso: t.piso || v.piso || "",
    depto: t.depto || v.depto || "",
    localidad: v.localidad || t.localidad || "",
    provincia: v.provincia || t.provincia || "",
    cp: v.cp || t.cp || "",
    lugarNacimiento: v.lugarNacimiento || "",
    famNombre: fam.nombre || "",
    famParentezco: fam.parentezco || "",
    famTelefono: fam.telefono || "",
    historiaClinica: v.historiaClinica || "",
    cobertura: r.cobertura,
  };
  if (r.cobertura === "PAMI") Object.assign(base, { afiliado: v.afiliado || "" });
  if (r.cobertura === "OS") Object.assign(base, { afiliado: v.afiliado || "", obraSocial: v.obraSocial || "" });
  if (r.cobertura === "ART") {
    const fd = v.fechaDenuncia || {};
    Object.assign(base, {
      artNombre: v.ART?.nombre || "",
      nroSiniestro: v.ART?.nroSiniestro || "",
      motivo: v.consulta?.tipo || "AT",
      empleadorNombre: v.empleador?.nombre || "",
      empleadorCuit: v.empleador?.cuit || "",
      fechaDenuncia: fd.iso || "",
      artId: r.key, // se actualiza ese siniestro
    });
  }
  return base;
}

/* ───────────── Historia clínica (misma lógica que /ingresos) ───────────── */

const HC = {
  PISO: { path: "historias-clinicas", counter: "counters/historias-clinicas/lastNumber" },
  UTI: { path: "historias-clinica-uti", counter: "counters/historias-clinica-uti/lastNumber" },
};
const hcNum = (item) => {
  const d = onlyDigits(item?.historia_clinica ?? item?.historia_clinica_1 ?? item?.historiaClinica ?? item?.hc ?? "");
  return d ? Number(d) : null;
};
const mismoDoc = (a, b) => mismoDni(a, b);

/** HC existente para el DNI ({ numero }) o el próximo número libre ({ siguiente }). */
export async function buscarHC(dni, tipo) {
  const cfg = HC[tipo === "UTI" ? "UTI" : "PISO"];
  const snap = await getShared(cfg.path);
  let max = 0;
  for (const v of Object.values(snap.val() || {})) {
    if (mismoDoc(v?.dni || v?.documento, dni)) return { numero: String(hcNum(v) ?? v.historia_clinica ?? v.historia_clinica_1 ?? "") };
    const n = hcNum(v);
    if (Number.isFinite(n) && n > max) max = n;
  }
  const c = await get(ref(db, cfg.counter));
  return { siguiente: Math.max(max, Number(c.val() || 0)) + 1 };
}

/** Crea una HC nueva y devuelve su número. */
export async function crearHC({ apellido, nombre, dni, tipo, usuario }) {
  const isUti = tipo === "UTI";
  const cfg = HC[isUti ? "UTI" : "PISO"];
  const snap = await getShared(cfg.path);
  let max = 0;
  for (const v of Object.values(snap.val() || {})) {
    const n = hcNum(v);
    if (Number.isFinite(n) && n > max) max = n;
  }
  const counterRef = ref(db, cfg.counter);
  const tx = await runTransaction(counterRef, (cur) => Number(cur || 0) + 1);
  if (!tx.committed) throw new Error("No se pudo reservar el número de HC");
  const reservado = Number(tx.snapshot.val() || 0);
  const numero = reservado > max ? reservado : max + 1;
  if (numero !== reservado) await set(counterRef, numero);
  const now = Date.now();
  const nombreCompleto = `${up(apellido)} ${up(nombre)}`.trim();
  const doc = dniCanon(dni) || onlyDigits(dni);
  const comun = { alertas: [], createdBy: usuario, createdAt: now, modifiedBy: usuario, modifiedAt: now };
  await set(
    push(ref(db, cfg.path)),
    isUti
      ? { nombre: nombreCompleto, documento: doc, historia_clinica_1: String(numero), ...comun }
      : { nombre_apellido: nombreCompleto, dni: doc, historia_clinica: String(numero), ...comun }
  );
  return String(numero);
}

/** Registro de HC con ese número ({ key, v }) o null. */
async function hcPorNumero(numero, tipo) {
  const cfg = HC[tipo === "UTI" ? "UTI" : "PISO"];
  const n = Number(onlyDigits(numero));
  if (!n) return null;
  const snap = await getShared(cfg.path);
  for (const [key, v] of Object.entries(snap.val() || {})) if (hcNum(v) === n) return { key, v, path: cfg.path };
  return null;
}

/**
 * HC del paciente al ingresar, sin cargarla a mano (pedido 2026-12-15, para evitar errores):
 * 1. Con DNI: si ya tiene HC de ese tipo, se usa esa (aunque se haya escrito otro número).
 * 2. Si se escribió un número: si existe y no tiene DNI se le asigna el DNI (queda vinculada);
 *    si es de otro paciente da error; si no existe se respeta lo escrito (HC vieja en papel).
 * 3. Sin número: se crea una HC nueva con el próximo número.
 * Devuelve { numero, estado: "existente" | "vinculada" | "manual" | "creada", escrito? }.
 */
export async function resolverHC({ dni, apellido, nombre, manual, tipo, usuario }) {
  const escrito = onlyDigits(manual) ? String(manual).trim().toUpperCase() : "";
  if (dniCanon(dni).length >= 6) {
    const r = await buscarHC(dni, tipo);
    if (r.numero) return { numero: r.numero, estado: "existente", escrito: escrito && onlyDigits(escrito) !== onlyDigits(r.numero) ? escrito : "" };
  }
  if (escrito) {
    const h = await hcPorNumero(escrito, tipo);
    if (!h) return { numero: escrito, estado: "manual" };
    const docHC = h.v.dni || h.v.documento;
    if (docHC && dniCanon(docHC).length >= 6 && dniCanon(dni).length >= 6 && !mismoDni(docHC, dni)) {
      throw new Error(`La HC ${escrito} es de otro paciente (${h.v.nombre_apellido || h.v.nombre || "sin nombre"}, DNI ${docHC}). Borrá el número para que se asigne solo.`);
    }
    if (!docHC && dniCanon(dni).length >= 6) {
      const campo = tipo === "UTI" ? "documento" : "dni";
      await update(ref(db, `${h.path}/${h.key}`), { [campo]: dniCanon(dni), modifiedBy: usuario, modifiedAt: Date.now() });
      return { numero: escrito, estado: "vinculada" };
    }
    return { numero: escrito, estado: "manual" };
  }
  const numero = await crearHC({ apellido, nombre, dni, tipo, usuario });
  return { numero, estado: "creada" };
}

/* ───────────── Guardado ───────────── */

const domicilioTexto = (f) => [f.calle, f.numero, f.piso && `piso ${f.piso}`, f.depto && `dto ${f.depto}`].filter(Boolean).join(" ");

/** Payload de ART con la forma de /Siniestro (también lo usa /api/pdf). */
export function payloadART(f) {
  const [ai, mi, di] = (f.fechaIngreso || "").split("-");
  const [ad, md, dd] = (f.fechaDenuncia || f.fechaIngreso || "").split("-");
  return {
    ART: { nombre: up(f.artNombre), nroSiniestro: up(f.nroSiniestro) },
    empleador: { nombre: up(f.empleadorNombre), cuit: formatIdField(f.empleadorCuit) },
    trabajador: {
      apellido: up(f.apellido), nombre: up(f.nombre), dni: f.tipoDoc === "DNI" ? formatIdField(f.documento) : up(f.documento),
      nacimiento: f.nacimiento || "", edad: calcularEdad(f.nacimiento), sexo: f.sexo || "",
      calle: up(f.calle), numero: up(f.numero), piso: up(f.piso), depto: up(f.depto),
      localidad: up(f.localidad), provincia: up(f.provincia), cp: onlyDigits(f.cp), telefono: onlyDigits(f.telefono),
    },
    consulta: { tipo: f.motivo || "AT" },
    fechaIngreso: { dia: di || "", mes: mi || "", anio: ai || "", iso: f.fechaIngreso || "" },
    fechaDenuncia: { dia: dd || "", mes: md || "", anio: ad || "", iso: f.fechaDenuncia || f.fechaIngreso || "" },
    prestador: PRESTADOR,
  };
}

/** Datos personales con la forma de PAMI / OS / Privados. */
function personaDni(f) {
  return {
    dni: f.tipoDoc === "DNI" ? dniKey(f.documento) : "",
    tipoDoc: f.tipoDoc,
    documento: f.tipoDoc === "DNI" ? onlyDigits(f.documento) : up(f.documento),
    apellido: up(f.apellido),
    nombre: up(f.nombre),
    sexo: f.sexo || "",
    fechaNacimiento: f.nacimiento || "",
    telefono: onlyDigits(f.telefono),
    domicilio: up(domicilioTexto(f)),
    localidad: up(f.localidad),
    provincia: up(f.provincia),
    cp: onlyDigits(f.cp),
    lugarNacimiento: up(f.lugarNacimiento),
    historiaClinica: up(f.historiaClinica),
    familiar: { nombre: up(f.famNombre), parentezco: up(f.famParentezco), telefono: onlyDigits(f.famTelefono) },
  };
}

/** Quita vacíos (también dentro de objetos): al completar datos de un paciente existente nunca se borra lo que tenía. */
function sinVacios(o) {
  const out = {};
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const sub = sinVacios(v);
      if (Object.keys(sub).length) out[k] = sub;
    } else if (v !== undefined && v !== null && String(v).trim() !== "") out[k] = v;
  }
  return out;
}

/** Cambios para completar un registro existente: sin vacíos, familiar campo por campo y la HC solo si no tenía. */
function cambiosCompletar(datos, actual = {}) {
  const { familiar, historiaClinica, ...resto } = sinVacios(datos);
  const cambios = { ...resto };
  for (const [k, v] of Object.entries(familiar || {})) cambios[`familiar/${k}`] = v;
  if (historiaClinica && !String(actual.historiaClinica || "").trim()) cambios.historiaClinica = historiaClinica;
  return cambios;
}

/**
 * Guarda (crea o actualiza) el paciente en el nodo de su cobertura. Devuelve { nodo, key }.
 * - f.artId: siniestro ART existente -> solo se completan los datos del trabajador (no se tocan fechas,
 *   empleador ni el siniestro).
 * - f.pacienteKey: registro existente de PAMI / OS / privados (sirve para los "SD-..." sin DNI).
 * - Con DNI, PAMI / OS / privados usan el DNI como clave: si ya existe se completa.
 * Al actualizar nunca se borran datos que el formulario trae vacíos.
 */
export async function guardarPaciente(f, usuario) {
  const now = Date.now();
  if (f.cobertura === "ART") {
    if (f.artId) {
      const t = sinVacios(payloadART(f).trabajador);
      const cambios = Object.fromEntries(Object.entries(t).map(([k, v]) => [`trabajador/${k}`, v]));
      if (f.artNombre?.trim()) cambios["ART/nombre"] = up(f.artNombre);
      await update(ref(db, `pacientes/${f.artId}`), { ...cambios, updatedAt: now });
      await reflejarART(f.artId, f, usuario);
      return { nodo: "pacientes", key: f.artId };
    }
    const data = clean({ ...payloadART(f), updatedAt: now });
    const r = push(ref(db, "pacientes"));
    await set(r, { ...data, estado: "abierto", createdAt: now });
    await reflejarART(r.key, f, usuario);
    return { nodo: "pacientes", key: r.key };
  }

  const persona = personaDni(f);
  const extra =
    f.cobertura === "PAMI" ? { afiliado: up(f.afiliado) }
      : f.cobertura === "OS" ? { afiliado: up(f.afiliado), obraSocial: up(f.obraSocial) }
        : {};
  const path = COBERTURAS.find((c) => c.id === f.cobertura).path;
  const key = f.pacienteKey || (tieneDni(f) ? dniKey(f.documento) : `SD-${push(ref(db, path)).key}`);
  const snap = await get(ref(db, `${path}/${key}`));

  if (snap.exists()) {
    const cambios = cambiosCompletar({ ...persona, ...extra }, snap.val());
    // Un "SD-..." al que se le cargó el DNI conserva su clave: el DNI queda como dato
    if (String(key).startsWith("SD-") && cambios.dni) delete cambios.sinDocumento;
    await update(ref(db, `${path}/${key}`), { ...cambios, modifiedBy: usuario, updatedAt: now });
  } else {
    const data = clean({ ...persona, ...extra, ...(tieneDni(f) ? {} : { sinDocumento: true }), modifiedBy: usuario, createdBy: usuario, createdAt: now, updatedAt: now });
    await set(ref(db, `${path}/${key}`), data);
  }
  // Paciente general (personas) + atención de esta cobertura
  sincronizarPacienteCoberturaSilencioso(f.cobertura, key);
  return { nodo: path, key };
}

/** Siniestros ART cargados para un DNI (abiertos primero), para elegir a cuál asociar el ingreso. */
export async function siniestrosPorDni(dni) {
  if (dniCanon(dni).length < 6) return [];
  const snap = await getShared("pacientes");
  return Object.entries(snap.val() || {})
    .filter(([, v]) => mismoDni(v?.trabajador?.dni, dni))
    .map(([key, v]) => ({
      key,
      art: v.ART?.nombre || "",
      nro: v.ART?.nroSiniestro || "",
      estado: v.estado === "cerrado" ? "cerrado" : "abierto",
      fecha: v.fechaIngreso?.iso || "",
      updatedAt: Number(v.updatedAt || v.createdAt || 0),
    }))
    .sort((a, b) => Number(a.estado === "cerrado") - Number(b.estado === "cerrado") || b.updatedAt - a.updatedAt);
}

/** Texto de cobertura para mostrar y para el campo OS de ingresos-pacientes. */
export function coberturaTexto(f) {
  if (f.cobertura === "ART") return `ART ${up(f.artNombre)}`.trim();
  if (f.cobertura === "PAMI") return "PAMI";
  if (f.cobertura === "OS") return up(f.obraSocial) || "OBRA SOCIAL";
  return "PARTICULAR";
}

/** Crea el registro de INGRESO (forma de /ingresos + campos nuevos). Devuelve su id. */
export async function crearIngreso(f, { pacienteRef, cama, usuario }) {
  const [anio, mes, dia] = (f.fechaIngreso || "").split("-");
  const now = Date.now();
  const r = push(ref(db, "ingresos-pacientes"));
  await set(
    r,
    clean({
      ...datosPacienteIngreso(f),
      historiaClinica: up(f.historiaClinica),
      tipoIngreso: f.tipoIngreso,
      fechaIngreso: { dia: dia || "", mes: mes || "", anio: (anio || "").slice(-2) },
      horaIngreso: f.horaIngreso || "",
      internacion: cama
        ? { camaId: cama.id, habitacionCamaTexto: `${cama.habNombre || ""} ${cama.nombre || ""}`.trim() }
        : {},
      medicoSolicitante: up(f.medico),
      diagnostico: up(f.diagnostico),
      pacienteRef,
      prestador: PRESTADOR,
      estado: "abierto",
      createdBy: usuario,
      createdAt: now,
      updatedAt: now,
    })
  );
  return r.key;
}

/** Datos del paciente que se copian en el ingreso (crear y corregir usan lo mismo). */
function datosPacienteIngreso(f) {
  return {
    OS: coberturaTexto(f),
    cobertura: f.cobertura,
    afiliadoPaciente: up(f.afiliado),
    lugarNacimiento: up(f.lugarNacimiento),
    trabajador: {
      apellido: up(f.apellido), nombre: up(f.nombre),
      dni: f.tipoDoc === "DNI" ? formatIdField(f.documento) : up(f.documento),
      tipoDoc: f.tipoDoc, nacimiento: f.nacimiento || "", edad: calcularEdad(f.nacimiento), sexo: f.sexo || "",
      calle: up(f.calle), numero: up(f.numero), piso: up(f.piso), depto: up(f.depto),
      localidad: up(f.localidad), provincia: up(f.provincia), cp: onlyDigits(f.cp), telefono: onlyDigits(f.telefono),
    },
    familiar: { nombre: up(f.famNombre), parentezco: up(f.famParentezco), telefono: onlyDigits(f.famTelefono) },
  };
}

/** Corrige los datos del paciente y la cobertura en un ingreso ya creado. */
export function actualizarIngreso(ingresoId, f, pacienteRef) {
  if (!ingresoId) return Promise.resolve();
  return update(ref(db, `ingresos-pacientes/${ingresoId}`), clean({ ...datosPacienteIngreso(f), pacienteRef, updatedAt: Date.now() }));
}

/**
 * Ingreso + registro del paciente -> campos del formulario (para corregir los datos de una cama ocupada).
 * Usa el registro de la cobertura y completa con lo que tenga el ingreso.
 */
export function formDesdeIngreso(ingreso, registro, cobertura, key) {
  const t = ingreso?.trabajador || {};
  const fam = ingreso?.familiar || {};
  const desdeIngreso = {
    tipoDoc: t.tipoDoc || (onlyDigits(t.dni) ? "DNI" : "SIN"),
    documento: t.tipoDoc && t.tipoDoc !== "DNI" ? t.dni || "" : onlyDigits(t.dni),
    apellido: t.apellido || "", nombre: t.nombre || "", sexo: t.sexo || "", nacimiento: t.nacimiento || "",
    telefono: t.telefono || "", calle: t.calle || "", numero: t.numero || "", piso: t.piso || "", depto: t.depto || "",
    localidad: t.localidad || "", provincia: t.provincia || "", cp: t.cp || "", lugarNacimiento: ingreso?.lugarNacimiento || "",
    famNombre: fam.nombre || "", famParentezco: fam.parentezco || "", famTelefono: fam.telefono || "",
    afiliado: ingreso?.afiliadoPaciente || "",
    obraSocial: cobertura === "OS" ? ingreso?.OS || "" : "",
    artNombre: cobertura === "ART" ? String(ingreso?.OS || "").replace(/^ART\s*/i, "") : "",
  };
  const desdeRegistro = registro ? formDesdeExistente({ cobertura, key, datos: registro }) : {};
  const out = { ...desdeIngreso };
  for (const [k, v] of Object.entries(desdeRegistro)) if (String(v ?? "").trim()) out[k] = v;
  out.cobertura = cobertura;
  if (cobertura === "ART") out.artId = key || "";
  else out.pacienteKey = key || "";
  return out;
}

/** Cierra el ingreso al dar el egreso. */
export function cerrarIngreso(ingresoId, usuario) {
  if (!ingresoId) return Promise.resolve();
  return update(ref(db, `ingresos-pacientes/${ingresoId}`), {
    estado: "cerrado",
    egresoAt: Date.now(),
    egresoPor: usuario,
    updatedAt: Date.now(),
  });
}

/** Actualiza cama y tipo del ingreso al trasladar. */
export function moverIngreso(ingresoId, cama, tipoIngreso) {
  if (!ingresoId) return Promise.resolve();
  return update(ref(db, `ingresos-pacientes/${ingresoId}`), {
    tipoIngreso,
    "internacion/camaId": cama.id,
    "internacion/habitacionCamaTexto": `${cama.habNombre || ""} ${cama.nombre || ""}`.trim(),
    updatedAt: Date.now(),
  });
}

/* ───────────── Movimientos de camas (`movimientos-camas`) ───────────── */
// { tipo: "ingreso"|"egreso"|"traslado"|"estado"|"hc", at, por, paciente: {...copia},
//   camaId, cama (texto), sectorTipo (PISO|UTI|AMBULATORIO), hacia, haciaTipo, estado, detalle }

export const MOV_PATH = "movimientos-camas";

export const TIPOS_MOV = [
  { id: "ingreso", label: "Ingreso" },
  { id: "egreso", label: "Egreso" },
  { id: "traslado", label: "Traslado" },
  { id: "estado", label: "Cambio de estado" },
  { id: "hc", label: "Historia clínica" },
  { id: "datos", label: "Datos del paciente" },
];

/** Copia chica del paciente para el movimiento. */
export function pacienteMov(p) {
  if (!p) return null;
  const { nombre, dni, documento, cobertura, origen, hc, ingresoId, ref: pref, nodo } = p;
  return clean({ nombre, dni, documento, cobertura, origen, hc, ingresoId, ref: pref, nodo });
}

/** Cambios multi-path (desde la raíz) que agregan un movimiento. */
export function movimientoCambios(mov) {
  const id = push(ref(db, MOV_PATH)).key;
  return { [`${MOV_PATH}/${id}`]: clean({ at: Date.now(), ...mov }) };
}

/** Sigla de la cobertura para mostrar: P (privado), ART, OS o PAMI. */
export function siglaCobertura(p) {
  const o = String(p?.origen || "").toUpperCase();
  if (o === "ART" || o === "OS" || o === "PAMI") return o;
  if (o === "PRIVADO" || o === "PARTICULAR" || o === "MANUAL") return "P";
  const c = String(p?.cobertura || "").toUpperCase();
  if (c.startsWith("ART")) return "ART";
  if (c === "PAMI") return "PAMI";
  if (c === "PARTICULAR" || c === "PRIVADO") return "P";
  return c ? "OS" : "";
}

/**
 * Asigna a mano el número de HC: en el ingreso, en la ficha del paciente (no ART),
 * en la cama si sigue internado y deja el movimiento. Todo en una sola escritura.
 */
export async function asignarHC({ paciente, hc, usuario, camaId = null, cama = "", tipoHC = "PISO" }) {
  const numero = up(hc);
  if (!numero) throw new Error("Falta el número de HC");
  const now = Date.now();
  const cambios = {};
  if (paciente?.ingresoId) {
    cambios[`ingresos-pacientes/${paciente.ingresoId}/historiaClinica`] = numero;
    cambios[`ingresos-pacientes/${paciente.ingresoId}/updatedAt`] = now;
  }
  if (paciente?.nodo && paciente?.ref && paciente.nodo !== "pacientes") {
    cambios[`${paciente.nodo}/${paciente.ref}/historiaClinica`] = numero;
    cambios[`${paciente.nodo}/${paciente.ref}/updatedAt`] = now;
  }
  if (camaId) cambios[`habitaciones/camas/${camaId}/paciente/hc`] = numero;
  // Paciente general (si ya existe): HC de piso o de UTI según dónde está internado
  const pid = personaId(paciente?.dni);
  if (pid) {
    try {
      if ((await get(ref(db, `personas/${pid}/updatedAt`))).exists()) {
        cambios[`personas/${pid}/${tipoHC === "UTI" ? "hcUti" : "hcPiso"}`] = numero;
      }
    } catch {
      /* sin acceso: se asigna igual en el resto */
    }
  }
  Object.assign(
    cambios,
    movimientoCambios({ tipo: "hc", por: usuario, paciente: pacienteMov({ ...paciente, hc: numero }), camaId, cama, detalle: `HC ${numero}` })
  );
  await update(ref(db), cambios);
  return numero;
}

/** Alta / edición de un paciente privado desde la solapa Privados (misma interfaz que guardarPacientePami). */
export async function guardarPacientePrivado(data, { usuario = "sistema", actualizar = false, key: keyEdit } = {}) {
  try {
    const key = keyEdit || dniKey(data.dni);
    if (!key || (!keyEdit && key.length < 7)) return { success: false, error: "DNI inválido" };
    const nodo = ref(db, `pacientes-privados/${key}`);
    const existe = (await get(nodo)).exists();
    if (existe && !actualizar) return { success: false, exists: true, key };
    const now = Date.now();
    const datos = clean({ ...data, dni: keyEdit?.startsWith("SD-") ? data.dni || "" : key, modifiedBy: usuario, updatedAt: now });
    if (existe) await update(nodo, datos);
    else await set(nodo, { ...datos, createdBy: usuario, createdAt: now });
    return { success: true, key, updated: existe };
  } catch (e) {
    return { success: false, error: e.message || String(e) };
  }
}
