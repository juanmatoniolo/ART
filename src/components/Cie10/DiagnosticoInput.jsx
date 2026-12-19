"use client";
// Campo Diagnóstico con sugerencias CIE-10: se escribe por palabras o por código y se elige de la lista.
// Elegir no es obligatorio: el texto libre se guarda igual que siempre.
// La lista va en el flujo (no flotando) para que las ventanas con scroll no la corten.
import { useEffect, useId, useState } from "react";
import { buscarCie10, cargarCie10, textoCie10 } from "@/lib/cie10";
import st from "./cie10.module.css";

export default function DiagnosticoInput({ value, onChange, className = "", placeholder = "Escribí el diagnóstico o el código CIE-10", "aria-label": ariaLabel = "Diagnóstico", "data-foco": foco, onElegir, ayuda = "CIE-10. Si no elegís ninguno queda lo que escribiste." }) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const [lista, setLista] = useState(null);
  const texto = String(value || "").trim();

  useEffect(() => {
    if (!abierto || lista) return undefined;
    let vivo = true;
    cargarCie10().then((l) => vivo && setLista(l)).catch(() => {}); // sin lista se puede escribir igual
    return () => { vivo = false; };
  }, [abierto, lista]);

  const { total, filas } = abierto && lista && texto.length >= 3 ? buscarCie10(lista, texto) : { total: 0, filas: [] };
  const cerrar = () => { setAbierto(false); setActivo(-1); };
  const elegir = (x) => { if (onElegir) onElegir(x); else onChange(textoCie10(x)); cerrar(); };

  const tecla = (e) => {
    if (!filas.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActivo((a) => (a + 1) % filas.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActivo((a) => (a <= 0 ? filas.length : a) - 1); }
    else if (e.key === "Enter" && activo >= 0) { e.preventDefault(); elegir(filas[activo]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cerrar(); } // no cierra la ventana
  };

  return (
    <div className={st.combo} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) cerrar(); }}>
      <input
        className={className} value={value} placeholder={placeholder} autoComplete="off" aria-label={ariaLabel} data-foco={foco}
        role="combobox" aria-autocomplete="list" aria-expanded={filas.length > 0} aria-controls={`${id}-lista`}
        aria-activedescendant={activo >= 0 && filas[activo] ? `${id}-${activo}` : undefined}
        onChange={(e) => { onChange(e.target.value); setAbierto(true); setActivo(-1); }}
        onKeyDown={tecla}
      />
      {filas.length > 0 && (
        <div className={st.lista}>
          <ul id={`${id}-lista`} role="listbox" aria-label="Diagnósticos CIE-10">
            {filas.map((x, i) => (
              // onMouseDown sin perder el foco: si no, el campo se cierra antes del clic
              <li key={x.codigo} id={`${id}-${i}`} role="option" aria-selected={i === activo}
                onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(x)}>
                <b>{x.codigo}</b> <span>{x.descripcion}</span>
              </li>
            ))}
          </ul>
          <small>{total > filas.length ? `CIE-10: ${total} resultados, se muestran ${filas.length}. Agregá una palabra para achicar la lista.` : ayuda}</small>
        </div>
      )}
    </div>
  );
}
