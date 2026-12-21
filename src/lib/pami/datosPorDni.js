// Junta los datos de un paciente que están cargados en cualquier parte del sistema, por DNI:
// ficha PAMI, padrón general (personas), internaciones (ingresos-pacientes), cirugías guardadas,
// pacientes ART, obras sociales y privados. Lo que el rol no puede leer se saltea sin error.
// Devuelve solo los campos con valor, con el formato del formulario de Cirugía PAMI.
import { db } from "@/lib/firebase";
import { ref, get } from "firebase/database";
import { getShared } from "@/lib/dbCache";
import { dniCanon } from "@/lib/dni";
import { normalizarFecha } from "@/lib/fechas";

const txt = (v) => (v == null ? "" : String(v).trim());
const sexoCorto = (s) => {
  const x = txt(s).toUpperCase()[0] || "";
  return ["M", "F", "X"].includes(x) ? x : "";
};
const unir = (...partes) => partes.map(txt).filter(Boolean).join(" ");

const leer = (path) => get(ref(db, path)).then((s) => s.val()).catch(() => null);
const leerTodo = (path) => getShared(path).then((s) => s.val() || {}).catch(() => ({}));

/** Normaliza un registro de cualquier fuente a los campos del formulario. */
function campos(r = {}) {
  const fam = r.familiar || {};
  return {
    afiliado: txt(r.afiliado || r.afiliadoPaciente || r.nroAfiliado),
    fechaNacimiento: normalizarFecha(r.fechaNacimiento || r.nacimiento) || "",
    sexo: sexoCorto(r.sexo),
    telefono: txt(r.telefono),
    domicilio: txt(r.domicilio) || unir(r.calle, r.numero),
    localidad: txt(r.localidad),
    provincia: txt(r.provincia),
    famNombre: txt(fam.nombre || r.familiarNombre),
    famParentezco: txt(fam.parentezco || fam.parentesco || r.familiarParentezco),
    famTelefono: txt(fam.telefono || r.familiarTelefono),
  };
}

const masNuevo = (a, b) => Number(b?.updatedAt || b?.createdAt || 0) - Number(a?.updatedAt || a?.createdAt || 0);

/**
 * { datos: { afiliado, fechaNacimiento, ... }, fuentes: ["Internaciones", ...] }.
 * El primero que tiene un dato gana: PAMI, padrón, internaciones y cirugías (más nuevas primero), resto.
 */
export async function datosPacientePorDni(dni) {
  const key = dniCanon(dni);
  if (key.length < 7) return { datos: {}, fuentes: [] };
  const mismo = (v) => dniCanon(v) === key;

  const [pami, persona, os, privado, ingresos, cirugias, art] = await Promise.all([
    leer(`PAMI/pacientes/${key}`),
    leer(`personas/${key}`),
    leer(`OS/pacientes/${key}`),
    leer(`pacientes-privados/${key}`),
    leerTodo("ingresos-pacientes"),
    leerTodo("cirugias"),
    leerTodo("pacientes"),
  ]);

  const fuentes = [];
  const add = (nombre, registro) => { if (registro) fuentes.push([nombre, campos(registro)]); };

  add("ficha PAMI", pami);
  add("padrón de pacientes", persona);
  Object.values(ingresos)
    .filter((i) => i && mismo(i.trabajador?.dni))
    .sort(masNuevo)
    .forEach((i) => add("Internaciones", { ...i.trabajador, afiliadoPaciente: i.afiliadoPaciente, familiar: i.familiar }));
  Object.values(cirugias)
    .filter((c) => c && mismo(c.pacienteDatos?.dni))
    .sort(masNuevo)
    .forEach((c) => add("Cirugías", c.pacienteDatos));
  add("Obras sociales", os);
  add("Privados", privado);
  Object.values(art)
    .filter((p) => p && mismo(p.trabajador?.dni))
    .sort(masNuevo)
    .forEach((p) => add("ART", p.trabajador));

  const datos = {};
  const usadas = new Set();
  for (const [nombre, c] of fuentes) {
    for (const [k, v] of Object.entries(c)) {
      if (v && !datos[k]) { datos[k] = v; usadas.add(nombre); }
    }
  }
  return { datos, fuentes: [...usadas] };
}
