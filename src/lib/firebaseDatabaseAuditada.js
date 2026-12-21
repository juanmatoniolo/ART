// Reemplazo de "firebase/database" para el navegador (ver next.config.mjs, resolve.alias):
// exporta todo lo de @firebase/database y envuelve las escrituras para que queden en el
// historial de cambios (lib/auditoria.js). Las pantallas siguen importando "firebase/database".
//
// No importar este archivo directamente: usar "firebase/database".
import * as RTDB from "@firebase/database";
import { auditar, registrarDirecto, rutaDeRef, seAudita, unirRutas } from "./auditoria";
import { aMayusculas, aMayusculasUpdate } from "./mayusculas";
// Además pasa a MAYÚSCULAS los datos de texto de los pacientes (lib/mayusculas.js).

export * from "@firebase/database";

const raizDe = (r) => r?.root;

export function set(r, valorOriginal) {
  const ruta = rutaDeRef(r);
  const valor = aMayusculas(ruta, valorOriginal);
  return auditar({
    raiz: raizDe(r), accion: valor === null ? "borrar" : "reemplazar", ruta,
    cambios: [{ ruta, valor }], ejecutar: () => RTDB.set(r, valor),
  });
}

export function setWithPriority(r, valorOriginal, prioridad) {
  const ruta = rutaDeRef(r);
  const valor = aMayusculas(ruta, valorOriginal);
  return auditar({
    raiz: raizDe(r), accion: "reemplazar", ruta,
    cambios: [{ ruta, valor }], ejecutar: () => RTDB.setWithPriority(r, valor, prioridad),
  });
}

export function update(r, valoresOriginales) {
  const ruta = rutaDeRef(r);
  const valores = aMayusculasUpdate(ruta, valoresOriginales);
  const cambios = Object.entries(valores || {}).map(([k, v]) => ({ ruta: unirRutas(ruta, k), valor: v }));
  return auditar({ raiz: raizDe(r), accion: "editar", ruta, cambios, ejecutar: () => RTDB.update(r, valores) });
}

export function remove(r) {
  const ruta = rutaDeRef(r);
  return auditar({
    raiz: raizDe(r), accion: "borrar", ruta,
    cambios: [{ ruta, valor: null }], ejecutar: () => RTDB.remove(r),
  });
}

// push(ref) sin valor solo genera la clave (no escribe). push(ref, valor) es un alta.
export function push(r, valorOriginal) {
  if (valorOriginal === undefined) return RTDB.push(r);
  const nueva = RTDB.push(r); // clave nueva, sin escribir
  const ruta = rutaDeRef(nueva);
  const valor = aMayusculas(ruta, valorOriginal);
  const p = auditar({
    raiz: raizDe(r), accion: "alta", ruta,
    cambios: [{ ruta, valor }], leerAntes: false, ejecutar: () => RTDB.set(nueva, valor),
  }).then(() => RTDB.child(r, nueva.key));
  // Igual que el SDK: la referencia también se puede esperar (ThenableReference).
  // La promesa resuelve con una referencia común (no "nueva"): si resolviera con "nueva", que tiene
  // este mismo then, la promesa se esperaría a sí misma y "await push(ref, valor)" no terminaba nunca
  // (pasaba desde el 2026-12-14: botones que quedaban en "Guardando..." aunque el dato se guardara).
  nueva.then = p.then.bind(p);
  nueva.catch = p.catch.bind(p);
  return nueva;
}

export function runTransaction(r, actualizar, opciones) {
  const ruta = rutaDeRef(r);
  if (!seAudita(ruta)) return RTDB.runTransaction(r, actualizar, opciones);
  let anterior = null;
  return RTDB.runTransaction(r, (actual) => { anterior = actual; return actualizar(actual); }, opciones).then((res) => {
    if (res?.committed) registrarDirecto(raizDe(r), { accion: "transaccion", ruta, antes: anterior, despues: res.snapshot.val() });
    return res;
  });
}
