"use client";
// Buscador CIE-10 para un campo que ya tiene otro texto (la cirugía en CX): lo elegido se suma, no reemplaza.
import { useState } from "react";
import { textoCie10 } from "@/lib/cie10";
import DiagnosticoInput from "./DiagnosticoInput";
import st from "./cie10.module.css";

export default function AgregarCie10({ value, onChange, className = "" }) {
  const [busqueda, setBusqueda] = useState("");
  const elegir = (x) => {
    const actual = String(value || "").trim();
    const nuevo = textoCie10(x);
    if (!actual.includes(nuevo)) onChange(actual ? `${actual} (${nuevo})` : nuevo);
    setBusqueda("");
  };
  return (
    <div className={st.agregar}>
      <DiagnosticoInput className={className} value={busqueda} onChange={setBusqueda} onElegir={elegir}
        placeholder="Agregar diagnóstico CIE-10 (opcional)" aria-label="Agregar diagnóstico CIE-10"
        ayuda="CIE-10. Al elegir uno se agrega al texto de la cirugía." />
    </div>
  );
}
