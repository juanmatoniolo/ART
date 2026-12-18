// Anotaciones propias de cada usuario en PAMI (ayudamemorias): códigos CIE-10 con su código
// PAMI para una cirugía o práctica, y notas libres. Nodo PAMI/anotaciones/{uid}/{id}.
// Las ve cada uno en su cuenta (filtro de pantalla: las reglas dejan leer PAMI a todo el rol PAMI).
import { db } from "@/lib/firebase";
import { push, ref, remove, update } from "firebase/database";

export const ruta = (uid) => `PAMI/anotaciones/${uid}`;

export const VACIA = { tipo: "codigo", titulo: "", cie10: "", diagnostico: "", codigoPami: "", practica: "", texto: "", etiquetas: "" };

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
    tipo: datos.tipo === "nota" ? "nota" : "codigo",
    titulo: limpio(datos.titulo),
    cie10: limpio(datos.cie10).toUpperCase(),
    diagnostico: limpio(datos.diagnostico),
    codigoPami: limpio(datos.codigoPami),
    practica: limpio(datos.practica),
    texto: limpio(datos.texto),
    etiquetas: listaEtiquetas(datos.etiquetas).join(", "),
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
  const campos = [a.titulo, a.cie10, a.diagnostico, a.codigoPami, a.practica, a.texto, a.etiquetas].join(" ");
  return `${norm(campos)} ${compacto(a.cie10)} ${compacto(a.codigoPami)}`;
}

/** Palabras de la búsqueda (se exigen todas, en cualquier campo y en cualquier orden). */
export const terminos = (q) => norm(q).split(/\s+/).filter(Boolean);

export function coincide(buscable, terms) {
  return terms.every((t) => buscable.includes(t) || buscable.includes(compacto(t)));
}
