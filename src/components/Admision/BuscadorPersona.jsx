"use client";
// Buscador de pacientes generales (`personas`) por DNI o por apellido y nombre (en cualquier orden).
// Al elegir uno llama onElegir(persona) para completar el formulario. Requiere sesión (lee personas/).
import { useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { buscarPersonas, coberturasActivas } from "@/lib/personas";
import s from "./BuscadorPersona.module.css";

export default function BuscadorPersona({ onElegir, titulo = "¿Ya es paciente? Buscalo por DNI o por apellido y nombre" }) {
  const { data, loaded, error } = useLiveNode("personas");
  const [q, setQ] = useState("");
  const resultados = buscarPersonas(data, q);

  const elegir = (p) => {
    onElegir(p);
    setQ("");
  };

  return (
    <div className={s.box}>
      <label className={s.label} htmlFor="buscador-persona">{titulo}</label>
      <input
        id="buscador-persona"
        className={s.input}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Ej: 20123456 o Perez Juan"
        autoComplete="off"
      />
      {error && <div className={s.muted}>No se pudo leer el padrón de pacientes.</div>}
      {q.trim().length >= 2 && loaded && !error && (
        <ul className={s.lista}>
          {resultados.length === 0 && <li className={s.muted}>Sin coincidencias: cargalo como paciente nuevo.</li>}
          {resultados.map((p) => (
            <li key={p.id}>
              <button type="button" className={s.item} onClick={() => elegir(p)}>
                <span className={s.nombre}>{[p.apellido, p.nombre].filter(Boolean).join(" ") || "(sin nombre)"}</span>
                <span className={s.muted}>
                  {p.dni ? `DNI ${p.dni}` : "Sin documento"}
                  {p.hcPiso ? ` · HC piso ${p.hcPiso}` : ""}
                  {p.hcUti ? ` · HC UTI ${p.hcUti}` : ""}
                  {coberturasActivas(p) ? ` · ${coberturasActivas(p)}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
