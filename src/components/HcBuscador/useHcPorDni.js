"use client";
// Busca la historia clínica de un DNI mientras se escribe (piso o UTI) y arma el estado que espera
// HcLookupPanel. Lo usa Cirugía PAMI (2026-12-16). Acepta DNI con puntos, CUIL o sin el 0 (lib/dni.js).
import { useEffect, useState } from "react";
import { getShared } from "@/lib/dbCache";
import { dniBuscable, mismoDni, dniCanon } from "@/lib/dni";
import { crearHC } from "@/lib/ingresoUnico";

const FUENTE = {
  PISO: { path: "historias-clinicas", numero: (v) => v.historia_clinica, dni: (v) => v.dni || v.documento, nombre: (v) => v.nombre_apellido || v.nombre },
  UTI: { path: "historias-clinica-uti", numero: (v) => v.historia_clinica_1 || v.historia_clinica, dni: (v) => v.documento || v.dni, nombre: (v) => v.nombre || v.nombre_apellido },
};

export function useHcPorDni(dni, tipo = "PISO", { activo = true, esperaMs = 400 } = {}) {
  const t = tipo === "UTI" ? "UTI" : "PISO";
  const canon = dniCanon(dni);
  const buscable = activo && dniBuscable(dni);
  const [estado, setEstado] = useState(null);
  const [creando, setCreando] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!buscable) return undefined;
    let vivo = true;
    const timer = setTimeout(async () => {
      setEstado({ loading: true, searched: false, dni: canon, tipo: t, match: null });
      const f = FUENTE[t];
      try {
        const snap = await getShared(f.path);
        let match = null;
        for (const [id, v] of Object.entries(snap.val() || {})) {
          if (v && mismoDni(f.dni(v), canon)) {
            match = { id, tipo: t, historia_clinica: String(f.numero(v) || ""), nombre_apellido: f.nombre(v) || "", dni: f.dni(v) || "" };
            break;
          }
        }
        if (vivo) setEstado({ loading: false, searched: true, dni: canon, tipo: t, match });
      } catch {
        if (vivo) setEstado({ loading: false, searched: true, dni: canon, tipo: t, match: null, error: true });
      }
    }, esperaMs);
    return () => {
      vivo = false;
      clearTimeout(timer);
    };
  }, [buscable, canon, t, esperaMs, version]);

  /** Crea la HC para este DNI y devuelve el número (o null si falló). */
  const crear = async ({ apellido, nombre, usuario }) => {
    if (!buscable || creando) return null;
    setCreando(true);
    try {
      const numero = await crearHC({ apellido, nombre, dni: canon, tipo: t, usuario });
      setVersion((x) => x + 1); // vuelve a buscar: ahora la encuentra
      return numero;
    } finally {
      setCreando(false);
    }
  };

  // Sin DNI buscable no se muestra nada (aunque quede el resultado de un DNI anterior)
  const hcLookup = buscable && estado?.dni === canon ? estado : null;
  return { hcLookup, crear, creando };
}
