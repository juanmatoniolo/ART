// Guardado del paciente y de la cirugía desde la pantalla CX (admin y administrador).
// Pedido del usuario (2026-12-15): al guardar la CX, el paciente se crea en su cobertura si no
// existe; si existe se completan SOLO los datos que tiene vacíos (nunca se pisa lo cargado).
// La cirugía no se duplica: mismo DNI + misma fecha + sin realizar -> se actualiza.
import { db } from "./firebase";
import { ref, get, set, update, push } from "firebase/database";
import { dniCanon, mismoDni, clavesDni } from "./dni";
import { ART_OPTIONS, COBERTURAS, payloadART, siniestrosPorDni } from "./ingresoUnico";
import { sincronizarSiniestroART, sincronizarPacienteCoberturaSilencioso } from "./personas";

const up = (v) => String(v ?? "").trim().toUpperCase();
const vacio = (v) => v === undefined || v === null || String(v).trim() === "";

/** Cobertura a partir del texto del campo "ART / O.S. / Cobertura". */
export function coberturaDesdeTexto(texto) {
  const t = up(texto);
  if (!t || ["PARTICULAR", "PRIVADO", "PRIVADA", "SIN COBERTURA"].includes(t)) return { cobertura: "PRIVADO" };
  if (/\bPAMI\b/.test(t)) return { cobertura: "PAMI" };
  if (ART_OPTIONS.includes(t) || /\bART\b/.test(t)) return { cobertura: "ART", artNombre: t };
  return { cobertura: "OS", obraSocial: t };
}

/** Cambios (rutas "a/b") con los valores nuevos solo donde el registro actual está vacío. */
function soloVacios(nuevo, actual, prefijo = "") {
  const cambios = {};
  for (const [k, v] of Object.entries(nuevo || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(cambios, soloVacios(v, actual?.[k], `${prefijo}${k}/`));
    } else if (!vacio(v) && vacio(actual?.[k])) {
      cambios[`${prefijo}${k}`] = v;
    }
  }
  return cambios;
}

function sinVaciosProfundo(o) {
  const out = {};
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const sub = sinVaciosProfundo(v);
      if (Object.keys(sub).length) out[k] = sub;
    } else if (!vacio(v)) out[k] = v;
  }
  return out;
}

/**
 * Crea o completa el paciente de la CX en el nodo de su cobertura (y el padrón general).
 * d: { apellido, nombre, dni, sexo, fechaNacimiento (AAAA-MM-DD), telefono, domicilio, localidad,
 *      provincia, lugarNacimiento, historiaClinica, afiliado, coberturaTexto, fechaCirugia,
 *      familiar: { nombre, parentezco, telefono } }
 * seleccionado: paciente elegido en PacienteCoberturaSelector ({ cobertura, key }) o null.
 * Devuelve { cobertura, nodo, key, creado, completados } o { omitido: motivo }.
 */
export async function guardarPacienteCX(d, { seleccionado = null, usuario = "sistema" } = {}) {
  const dni = dniCanon(d.dni);
  let cob = coberturaDesdeTexto(d.coberturaTexto);
  if (vacio(d.coberturaTexto) && seleccionado?.cobertura) cob = { cobertura: seleccionado.cobertura };
  const keySel = seleccionado?.cobertura === cob.cobertura ? seleccionado.key : "";
  const now = Date.now();
  const fam = d.familiar || {};

  if (cob.cobertura === "ART") {
    let key = keySel;
    if (!key && dni.length >= 6) key = (await siniestrosPorDni(dni))[0]?.key || "";
    const f = {
      apellido: d.apellido, nombre: d.nombre, tipoDoc: "DNI", documento: d.dni, nacimiento: d.fechaNacimiento,
      sexo: d.sexo, calle: d.domicilio, localidad: d.localidad, provincia: d.provincia, telefono: d.telefono,
      artNombre: cob.artNombre, fechaIngreso: d.fechaCirugia || new Date().toISOString().slice(0, 10),
    };
    const nuevo = payloadART(f);
    const familiar = Object.values(fam).some((v) => !vacio(v)) ? { nombre: fam.nombre, parentesco: fam.parentezco, telefono: fam.telefono } : undefined;
    if (key) {
      const snap = await get(ref(db, `pacientes/${key}`));
      if (snap.exists()) {
        const actual = snap.val();
        const cambios = soloVacios({ trabajador: nuevo.trabajador, ART: { nombre: nuevo.ART.nombre } }, actual);
        if (Object.keys(cambios).length) await update(ref(db, `pacientes/${key}`), { ...cambios, updatedAt: now });
        const final = (await get(ref(db, `pacientes/${key}`))).val();
        await sincronizarSiniestroART(key, final, { familiar, usuario }).catch(() => {});
        return { cobertura: "ART", nodo: "pacientes", key, creado: false, completados: Object.keys(cambios).length };
      }
    }
    const r = push(ref(db, "pacientes"));
    const data = { ...sinVaciosProfundo(nuevo), estado: "abierto", createdAt: now, updatedAt: now };
    await set(r, data);
    await sincronizarSiniestroART(r.key, data, { familiar, usuario }).catch(() => {});
    return { cobertura: "ART", nodo: "pacientes", key: r.key, creado: true, completados: 0 };
  }

  const path = COBERTURAS.find((c) => c.id === cob.cobertura).path;
  const persona = {
    dni, tipoDoc: "DNI", documento: dni,
    apellido: up(d.apellido), nombre: up(d.nombre), sexo: d.sexo || "",
    fechaNacimiento: d.fechaNacimiento || "", telefono: String(d.telefono || "").replace(/\D/g, ""),
    domicilio: up(d.domicilio), localidad: up(d.localidad), provincia: up(d.provincia),
    lugarNacimiento: up(d.lugarNacimiento), historiaClinica: up(d.historiaClinica),
    familiar: { nombre: up(fam.nombre), parentezco: up(fam.parentezco), telefono: String(fam.telefono || "").replace(/\D/g, "") },
    ...(cob.cobertura === "PAMI" ? { afiliado: up(d.afiliado) } : {}),
    ...(cob.cobertura === "OS" ? { afiliado: up(d.afiliado), obraSocial: up(cob.obraSocial) } : {}),
  };

  // Registro existente: el elegido, o por DNI (con y sin 0 adelante)
  let key = keySel;
  let actual = null;
  if (key) actual = (await get(ref(db, `${path}/${key}`))).val();
  if (!actual && dni.length >= 6) {
    for (const k of clavesDni(dni)) {
      const v = (await get(ref(db, `${path}/${k}`))).val();
      if (v) { key = k; actual = v; break; }
    }
  }

  if (actual) {
    const cambios = soloVacios(persona, actual);
    if (Object.keys(cambios).length) await update(ref(db, `${path}/${key}`), { ...cambios, modifiedBy: usuario, updatedAt: now });
    sincronizarPacienteCoberturaSilencioso(cob.cobertura, key);
    return { cobertura: cob.cobertura, nodo: path, key, creado: false, completados: Object.keys(cambios).length };
  }

  if (dni.length < 6) return { omitido: "sin DNI no se puede crear el paciente" };
  key = dni;
  await set(ref(db, `${path}/${key}`), { ...sinVaciosProfundo(persona), createdBy: usuario, modifiedBy: usuario, createdAt: now, updatedAt: now });
  sincronizarPacienteCoberturaSilencioso(cob.cobertura, key);
  return { cobertura: cob.cobertura, nodo: path, key, creado: true, completados: 0 };
}

/**
 * Guarda la cirugía en `cirugias` sin duplicar: si ya hay una del mismo DNI, misma fecha y sin
 * realizar, la actualiza (conserva createdAt, quién la cargó y los estudios). Devuelve { id, actualizada }.
 * Con `id` (edición) actualiza esa cirugía y además conserva si ya estaba realizada.
 */
export async function guardarCirugiaSinDuplicar(datos, { id: idEdicion = "", modificadoPor = null } = {}) {
  const data = JSON.parse(JSON.stringify(datos)); // la base rechaza undefined
  const dni = dniCanon(data?.pacienteDatos?.dni);
  if (idEdicion) {
    const ruta = `cirugias/${idEdicion}`;
    if (!(await get(ref(db, ruta))).exists()) throw new Error("La cirugía que estabas editando ya no existe");
    const { createdAt: _c, creadoPor: _p, realizada: _r, pacienteId, ...resto } = data;
    await update(ref(db, ruta), { ...resto, ...(pacienteId ? { pacienteId } : {}), modificadoPor, updatedAt: Date.now() });
    return { id: idEdicion, actualizada: true };
  }
  if (dni.length >= 6) {
    const todas = (await get(ref(db, "cirugias"))).val() || {};
    const previa = Object.entries(todas).find(
      ([, c]) => c && !c.realizada && mismoDni(c.pacienteDatos?.dni, dni) && String(c.fechaEstimada || "") === String(data.fechaEstimada || ""),
    );
    if (previa) {
      const [id, anterior] = previa;
      const { createdAt: _creada, ...resto } = data; // se conserva la fecha de alta original
      const creadoPor = anterior.creadoPor || data.creadoPor || null;
      await update(ref(db, `cirugias/${id}`), { ...resto, creadoPor, modificadoPor, updatedAt: Date.now() });
      return { id, actualizada: true };
    }
  }
  const r = push(ref(db, "cirugias"));
  await set(r, data);
  return { id: r.key, actualizada: false };
}
