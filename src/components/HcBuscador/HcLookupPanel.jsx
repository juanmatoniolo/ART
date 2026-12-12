"use client";
// Resultado de la búsqueda de HC por DNI en los formularios de CX (admin y administrador).
// hcLookup: { loading, searched, dni, match: { historia_clinica, nombre_apellido, dni } | null, nextNumber, loadingNext }
// Si encuentra la HC y el campo está vacío, la aplica sola (onAplicarHC); si no, ofrece crearla.
import { useEffect, useRef } from "react";
import st from "./hcLookup.module.css";

export default function HcLookupPanel({ hcLookup, hcActual, onAplicarHC, onCrearHC, creatingHc }) {
  const aplicadaRef = useRef("");
  const match = hcLookup?.match;

  // Autocompletar una sola vez por resultado, solo si el campo de HC está vacío
  useEffect(() => {
    if (!match?.historia_clinica) return;
    const clave = `${hcLookup.dni}:${match.historia_clinica}`;
    if (aplicadaRef.current === clave || String(hcActual || "").trim()) return;
    aplicadaRef.current = clave;
    onAplicarHC?.(match);
  }, [match, hcLookup?.dni, hcActual, onAplicarHC]);

  if (!hcLookup || (!hcLookup.loading && !hcLookup.searched)) return null;

  if (hcLookup.loading) return <div className={`${st.box} ${st.info}`}>Buscando historia clínica…</div>;

  if (match) {
    const aplicada = String(hcActual || "").replace(/\D/g, "") === String(match.historia_clinica).replace(/\D/g, "");
    return (
      <div className={`${st.box} ${st.ok}`}>
        <span>
          HC <b>N° {match.historia_clinica}</b> encontrada: {match.nombre_apellido || "-"} (DNI {match.dni || "-"})
          {aplicada && " · aplicada al formulario"}
        </span>
        {!aplicada && (
          <button type="button" className={st.btn} onClick={() => onAplicarHC?.(match)}>Usar esta HC</button>
        )}
      </div>
    );
  }

  return (
    <div className={`${st.box} ${st.warn}`}>
      <span>
        No hay HC de piso para el DNI {hcLookup.dni}.
        {hcLookup.loadingNext ? " Calculando el próximo número…" : hcLookup.nextNumber ? ` El próximo número es ${hcLookup.nextNumber}.` : ""}
      </span>
      <button type="button" className={st.btn} onClick={onCrearHC} disabled={creatingHc}>
        {creatingHc ? "Creando…" : "Crear HC"}
      </button>
    </div>
  );
}
