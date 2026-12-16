"use client";
// Resultado de la búsqueda de HC por DNI: formularios de CX (admin y administrador) e Ingresos (público, admin y administrador).
// hcLookup: { loading, searched, dni, match: { historia_clinica, nombre_apellido, dni } | null, nextNumber, loadingNext }
// Si encuentra la HC y el campo está vacío, la aplica sola (onAplicarHC; desactivable con autoAplicar=false,
// lo usa Ingresos porque su "aplicar" también reemplaza apellido, nombre y DNI); si no, ofrece crearla.
// Seguridad (2026-12-15): si el DNI no tiene HC no se muestra ningún número (antes mostraba "el próximo
// número", que se confundía con una HC asignada). Si en el formulario hay escrita una HC que no es la del
// DNI, se avisa en rojo.
import { useEffect, useRef } from "react";
import st from "./hcLookup.module.css";

// sinCrear (cirugías, pedido 2026-12-16): no se ofrece "Crear HC". En CX solo se usan HC existentes:
// si el paciente falta o no se opera, un número nuevo quedaría asignado sin uso.
export default function HcLookupPanel({ hcLookup, hcActual, onAplicarHC, onCrearHC, creatingHc, tipo, style, autoAplicar = true, sinCrear = false }) {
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

  const escrita = String(hcActual || "").replace(/\D/g, "").replace(/^0+/, "");

  if (match) {
    const correcta = String(match.historia_clinica).replace(/\D/g, "").replace(/^0+/, "");
    const aplicada = escrita === correcta;
    if (escrita && !aplicada) {
      return (
        <div className={`${st.box} ${st.error}`} style={style}>
          <span>
            ⚠️ La HC escrita (<b>{hcActual}</b>) <b>no es la de este DNI</b>. La HC {tipoTxt} de {match.nombre_apellido || "este paciente"} es la <b>N° {match.historia_clinica}</b>.
          </span>
          <button type="button" className={st.btn} onClick={() => onAplicarHC?.(match)}>Usar la N° {match.historia_clinica}</button>
        </div>
      );
    }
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

  if (escrita) {
    return (
      <div className={`${st.box} ${st.error}`} style={style}>
        <span>
          ⚠️ El DNI {hcLookup.dni} <b>no tiene HC {tipoTxt}</b>, pero en el formulario hay escrita la <b>N° {hcActual}</b>. Borrala salvo que sea una HC vieja en papel de este mismo paciente.
        </span>
      </div>
    );
  }

  if (sinCrear) {
    return (
      <div className={`${st.box} ${st.warn}`} style={style}>
        <span>
          Este DNI <b>no tiene HC {tipoTxt}</b>. En las cirugías <b>no se asigna un número nuevo</b>: solo se usan HC que ya existen,
          porque si el paciente falta o no se opera quedaría un número asignado sin uso. La HC se asigna cuando se interna.
          Si tiene una HC vieja en papel, escribila a mano.
        </span>
      </div>
    );
  }

  return (
    <div className={`${st.box} ${st.warn}`} style={style}>
      <span>Este DNI todavía no tiene HC {tipoTxt}. Si hace falta, tocá “Crear HC”.</span>
      <button type="button" className={st.btn} onClick={onCrearHC} disabled={creatingHc}>
        {creatingHc ? "Creando…" : "Crear HC"}
      </button>
    </div>
  );
}
