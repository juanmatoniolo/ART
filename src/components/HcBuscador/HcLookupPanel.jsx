"use client";
// Resultado de la búsqueda de HC por DNI: formularios de CX (admin y administrador) e Ingresos (público, admin y administrador).
// hcLookup: { loading, searched, dni, match: { historia_clinica, nombre_apellido, dni } | null, nextNumber, loadingNext }
// Si encuentra la HC y el campo está vacío, la aplica sola (onAplicarHC; desactivable con autoAplicar=false,
// lo usa Ingresos porque su "aplicar" también reemplaza apellido, nombre y DNI); si no, ofrece crearla.
import { useEffect, useRef } from "react";
import st from "./hcLookup.module.css";

export default function HcLookupPanel({ hcLookup, hcActual, onAplicarHC, onCrearHC, creatingHc, tipo, style, autoAplicar = true }) {
  const tipoTxt = (tipo || hcLookup?.tipo) === "UTI" ? "UTI" : "de piso";
  const aplicadaRef = useRef("");
  const match = hcLookup?.match;

  // Autocompletar una sola vez por resultado, solo si el campo de HC está vacío
  useEffect(() => {
    if (!autoAplicar || !match?.historia_clinica) return;
    const clave = `${hcLookup.dni}:${match.historia_clinica}`;
    if (aplicadaRef.current === clave || String(hcActual || "").trim()) return;
    aplicadaRef.current = clave;
    onAplicarHC?.(match);
  }, [autoAplicar, match, hcLookup?.dni, hcActual, onAplicarHC]);

  if (!hcLookup || (!hcLookup.loading && !hcLookup.searched)) return null;

  if (hcLookup.loading) return <div className={`${st.box} ${st.info}`} style={style}>Buscando historia clínica {tipoTxt}…</div>;

  if (match) {
    const aplicada = String(hcActual || "").replace(/\D/g, "") === String(match.historia_clinica).replace(/\D/g, "");
    return (
      <div className={`${st.box} ${st.ok}`} style={style}>
        <span>
          HC {tipoTxt === "UTI" ? "UTI " : ""}<b>N° {match.historia_clinica}</b> encontrada: {match.nombre_apellido || "-"} (DNI {match.dni || "-"})
          {aplicada && " · aplicada al formulario"}
        </span>
        {!aplicada && (
          <button type="button" className={st.btn} onClick={() => onAplicarHC?.(match)}>Usar esta HC</button>
        )}
      </div>
    );
  }

  return (
    <div className={`${st.box} ${st.warn}`} style={style}>
      <span>
        No hay HC {tipoTxt} para el DNI {hcLookup.dni}.
        {hcLookup.loadingNext ? " Calculando el próximo número…" : hcLookup.nextNumber ? ` El próximo número es ${hcLookup.nextNumber}.` : ""}
      </span>
      <button type="button" className={st.btn} onClick={onCrearHC} disabled={creatingHc}>
        {creatingHc ? "Creando…" : "Crear HC"}
      </button>
    </div>
  );
}
