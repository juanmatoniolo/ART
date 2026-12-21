// Anotaciones propias de cada usuario en PAMI (ayudamemorias): códigos CIE-10 con su código
// PAMI para una cirugía o práctica, notas libres y atajos de pedidos (tipo "op": qué se pide en una OP,
// diagnóstico, médico, códigos y material; tipo "material": pedido de material) que se importan al
// cargar una OP o un material. Nodo PAMI/anotaciones/{uid}/{id}.
// Las ve cada uno en su cuenta (filtro de pantalla: las reglas dejan leer PAMI a todo el rol PAMI).
import { db } from "@/lib/firebase";
import { push, ref, remove, update } from "firebase/database";

export const ruta = (uid) => `PAMI/anotaciones/${uid}`;

export const VACIA = { tipo: "codigo", titulo: "", cie10: "", diagnostico: "", codigoPami: "", practica: "", texto: "", etiquetas: "", descripcion: "", medico: "", codigos: [], material: "" };
export const TIPOS_ANOTACION = ["codigo", "nota", "op", "material"];
/**
 * Anotaciones que sirven de atajo al cargar una OP o un material: las de código CIE-10 / PAMI
 * (y los tipos "op" / "material" que se hayan guardado el 2026-12-21, antes de unificarlos).
 */
export const esAtajo = (a, para) => a.tipo === "codigo" || a.tipo === "op" || (para === "material" && a.tipo === "material");

/** Separa "10.91.01, 34.01.02" en códigos sueltos. */
const codigosEscritos = (raw) => String(raw || "").split(/[,;\n/]+|\s{2,}|\s+y\s+/).map((x) => x.trim()).filter(Boolean);
const soloDigitos = (c) => String(c || "").replace(/\D/g, "");

/**
 * Datos de una anotación para completar el formulario de OP o de material.
 * nomenclador: items de /archivos/pami-nomenclador.json (para poner la descripción de cada código PAMI).
 */
export function datosAtajo(a, nomenclador = []) {
  if (a.tipo !== "codigo") {
    return { descripcion: a.descripcion || "", diagnostico: a.diagnostico || "", medico: a.medico || "", codigos: codigosDe(a), material: a.material || "" };
  }
  const porCodigo = new Map(nomenclador.map((i) => [soloDigitos(i.codigo), i]));
  const codigos = codigosEscritos(a.codigoPami).map((c) => {
    const i = porCodigo.get(soloDigitos(c));
    return { codigo: i?.codigo || c, descripcion: i?.descripcion || a.practica || "", cantidad: 1 };
  });
  const cie = limpio(a.cie10).toUpperCase();
  const dx = limpio(a.diagnostico);
  return {
    descripcion: [a.practica, a.texto].map(limpio).filter(Boolean).join("\n"),
    diagnostico: cie && dx ? `${cie} - ${dx}` : cie || dx,
    medico: a.medico || "",
    codigos,
    material: a.material || "",
  };
}
/** Lista de códigos guardada (Firebase puede devolver objeto). */
export const codigosDe = (a) => (Array.isArray(a?.codigos) ? a.codigos : Object.values(a?.codigos || {})).filter((c) => c?.codigo);

const limpio = (v) => String(v ?? "").trim();

/** Etiquetas escritas separadas por coma, sin repetir y sin el "#". */
export function listaEtiquetas(raw) {
  const vistas = new Set();
  return String(raw || "").split(/[,;\n]+/).map((t) => t.trim().replace(/^#/, "")).filter((t) => {
    const k = t.toLowerCase();
    if (!t || vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
}

export async function guardarAnotacion(uid, datos, id = null) {
  if (!uid) throw new Error("Sin sesión");
  const now = Date.now();
  const reg = {
    tipo: TIPOS_ANOTACION.includes(datos.tipo) ? datos.tipo : "codigo",
    titulo: limpio(datos.titulo),
    cie10: limpio(datos.cie10).toUpperCase(),
    diagnostico: limpio(datos.diagnostico),
    codigoPami: limpio(datos.codigoPami),
    practica: limpio(datos.practica),
    texto: limpio(datos.texto),
    etiquetas: listaEtiquetas(datos.etiquetas).join(", "),
    descripcion: limpio(datos.descripcion),
    medico: limpio(datos.medico),
    codigos: codigosDe(datos).map((c) => ({ codigo: limpio(c.codigo), descripcion: limpio(c.descripcion), cantidad: Number(c.cantidad) || 1 })),
    material: limpio(datos.material),
    updatedAt: now,
  };
  if (id) return update(ref(db, `${ruta(uid)}/${id}`), reg);
  const nuevo = push(ref(db, ruta(uid)));
  await update(nuevo, { ...reg, createdAt: now, fijada: false });
  return nuevo.key;
}

export const fijarAnotacion = (uid, id, fijada) => update(ref(db, `${ruta(uid)}/${id}`), { fijada: !!fijada });
export const borrarAnotacion = (uid, id) => remove(ref(db, `${ruta(uid)}/${id}`));

/* ───────────── Búsqueda por palabras clave ───────────── */

/** Minúsculas y sin tildes. */
export const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Para códigos: también sin puntos, guiones ni espacios ("10.91.01" = "109101", "K35.8" = "k358"). */
const compacto = (t) => norm(t).replace(/[\s.\-/]/g, "");

export function textoBuscable(a) {
  const cods = codigosDe(a);
  const campos = [a.titulo, a.cie10, a.diagnostico, a.codigoPami, a.practica, a.texto, a.etiquetas, a.descripcion, a.medico, a.material, ...cods.map((c) => `${c.codigo} ${c.descripcion}`)].join(" ");
  return `${norm(campos)} ${compacto(a.cie10)} ${compacto(a.codigoPami)} ${cods.map((c) => compacto(c.codigo)).join(" ")}`;
}

/** Palabras de la búsqueda (se exigen todas, en cualquier campo y en cualquier orden). */
export const terminos = (q) => norm(q).split(/\s+/).filter(Boolean);

export function coincide(buscable, terms) {
  return terms.every((t) => buscable.includes(t) || buscable.includes(compacto(t)));
}
