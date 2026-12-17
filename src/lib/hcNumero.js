// Número de una HC nueva = último número cargado + 1 (pedido 2026-12-17).
// Antes salía de counters/.../lastNumber, que solo sube: si se borraba la última HC el
// número quedaba salteado. Ahora se toma el mayor número que existe en la base.
//
// Para que dos personas creando a la vez no reciban el mismo número, cada número se
// reserva con una transacción en counters/<nodo>/reservas/<numero>. Una reserva vale
// RESERVA_MS: si en ese tiempo la HC no existe (se borró o falló el guardado), el número
// vuelve a quedar libre. lastNumber se sigue actualizando para lo que todavía lo lee.

import { ref, set, runTransaction } from "firebase/database";
import { db } from "./firebase";
import { getShared } from "./dbCache";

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

/** Mayor número de HC cargado (lee el nodo completo, compartido con el resto de la app). */
export async function ultimoNumeroHC(tipoOPath) {
  const cfg = HC_CFG[tipoDe(tipoOPath)];
  const snap = await getShared(cfg.path);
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

/** Deja lastNumber en el último número cargado (después de borrar una HC). */
export async function ajustarContadorHC(tipoOPath) {
  const cfg = HC_CFG[tipoDe(tipoOPath)];
  const max = await ultimoNumeroHC(tipoOPath);
  await set(ref(db, `${cfg.counter}/lastNumber`), max);
  return max;
}
