// Número de una HC nueva = último número cargado + 1 (pedido 2026-12-17).
// Antes salía de counters/.../lastNumber, que solo sube: si se borraba la última HC el
// número quedaba salteado. Ahora se toma el mayor número que existe en la base.
//
// Para que dos personas creando a la vez no reciban el mismo número, cada número se
// reserva con una transacción en counters/<nodo>/reservas/<numero>. Una reserva vale
// RESERVA_MS: si en ese tiempo la HC no existe (se borró o falló el guardado), el número
// vuelve a quedar libre. lastNumber se sigue actualizando para lo que todavía lo lee.

import { ref, get, set, update, remove, runTransaction } from "firebase/database";
import { db } from "./firebase";
import { personaId } from "./personas";

const RESERVA_MS = 2 * 60 * 1000;

export const HC_CFG = {
  PISO: { path: "historias-clinicas", counter: "counters/historias-clinicas" },
  UTI: { path: "historias-clinica-uti", counter: "counters/historias-clinica-uti" },
};

const tipoDe = (tipoOPath) =>
  tipoOPath === "UTI" || String(tipoOPath || "").includes("historias-clinica-uti") ? "UTI" : "PISO";

export const numeroDeHC = (item) => {
  const d = String(item?.historia_clinica ?? item?.historia_clinica_1 ?? item?.historiaClinica ?? item?.hc ?? "").replace(/\D/g, "");
  return d ? Number(d) : null;
};

/**
 * Mayor número de HC cargado. Usa get() y no getShared(): si la pantalla ya tiene el nodo en vivo
 * responde al instante, y si no, lo baja del servidor. getShared puede devolver una copia vieja
 * (datos en memoria de una suscripción cerrada) y acá eso repetiría un número.
 */
export async function ultimoNumeroHC(tipoOPath) {
  const cfg = HC_CFG[tipoDe(tipoOPath)];
  const snap = await get(ref(db, cfg.path));
  let max = 0;
  for (const v of Object.values(snap.val() || {})) {
    const n = numeroDeHC(v);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

/** Próximo número para mostrar como vista previa (no reserva nada). */
export async function proximoNumeroHC(tipoOPath) {
  return (await ultimoNumeroHC(tipoOPath)) + 1;
}

/**
 * Reserva y devuelve (como string) el próximo número: último cargado + 1.
 * Si otra persona lo reservó hace menos de RESERVA_MS, prueba con el siguiente.
 */
export async function reservarNumeroHC(tipoOPath) {
  const cfg = HC_CFG[tipoDe(tipoOPath)];
  let numero = (await ultimoNumeroHC(tipoOPath)) + 1;
  for (let intento = 0; intento < 20; intento++, numero++) {
    const ahora = Date.now();
    const tx = await runTransaction(ref(db, `${cfg.counter}/reservas/${numero}`), (actual) => {
      if (actual && ahora - Number(actual.at || 0) < RESERVA_MS) return undefined; // ocupada
      return { at: ahora };
    });
    if (!tx.committed) continue;
    try {
      await set(ref(db, `${cfg.counter}/lastNumber`), numero);
    } catch {
      // lastNumber es solo informativo
    }
    return String(numero);
  }
  throw new Error("No se pudo reservar el número de HC");
}

/** Nombre del paciente internado ahora con ese número de HC, o "" si no hay. */
export async function internadoConHC(numero) {
  const camas = (await get(ref(db, "habitaciones/camas"))).val() || {};
  const p = Object.values(camas).map((c) => c?.paciente).find((x) => x && Number(String(x.hc || "").replace(/\D/g, "")) === Number(numero));
  return p ? `${p.apellido || ""} ${p.nombre || ""}`.trim() || "un paciente" : "";
}

/**
 * Borra una HC, solo si es la última (la de mayor número). El número queda libre en el momento:
 * se libera su reserva, lastNumber vuelve al último cargado y se quita de la ficha del paciente.
 * Devuelve el número borrado; si no es la última, lanza un Error con el motivo para mostrar.
 */
export async function eliminarUltimaHC({ id, tipo }) {
  const t = tipoDe(tipo);
  const cfg = HC_CFG[t];
  const item = (await get(ref(db, `${cfg.path}/${id}`))).val();
  if (!item) throw new Error("Esa historia clínica ya no existe.");
  const numero = numeroDeHC(item);
  const ultimo = await ultimoNumeroHC(t);
  if (!numero || numero !== ultimo) throw new Error(`Solo se puede eliminar la última historia clínica (N° ${ultimo}).`);

  await remove(ref(db, `${cfg.path}/${id}`));
  await update(ref(db, cfg.counter), { lastNumber: await ultimoNumeroHC(t), [`reservas/${numero}`]: null });

  // La ficha general no puede seguir mostrando un número que va a pasar a otro paciente
  const pid = personaId(item.dni || item.documento);
  if (pid) {
    const campo = ref(db, `personas/${pid}/${t === "UTI" ? "hcUti" : "hcPiso"}`);
    if (Number((await get(campo)).val()) === numero) await remove(campo);
  }
  return numero;
}
