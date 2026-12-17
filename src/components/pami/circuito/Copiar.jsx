"use client";
// Dato que se copia con un toque: toda la etiqueta es el botón. `copia` = texto a copiar si difiere del visible.
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import s from "./circuito.module.css";

// Respaldo cuando no hay permiso de portapapeles o el navegador es viejo
function copiaVieja(texto) {
  const foco = document.activeElement;
  const ta = Object.assign(document.createElement("textarea"), { value: texto });
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;opacity:0";
  document.body.append(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } finally {
    ta.remove();
    foco?.focus({ preventScroll: true });
  }
}

export default function Copiar({ etiqueta, valor, copia, vacio = "Sin cargar" }) {
  const [aviso, setAviso] = useState({ n: 0, texto: "", ok: true });
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const texto = String(copia ?? valor ?? "").trim();
  if (!texto) return <span className={`${s.dato} ${s.datoVacio}`}><small>{etiqueta}</small>{vacio}</span>;

  const copiar = async (e) => {
    e.stopPropagation();
    let ok = true;
    try { await navigator.clipboard.writeText(texto); } catch { try { ok = copiaVieja(texto); } catch { ok = false; } }
    clearTimeout(timer.current);
    // Dos avisos iguales seguidos no se leen en voz alta: se alterna un espacio duro
    setAviso((a) => ({ n: a.n + 1, ok, texto: (ok ? "Copiado" : "No se pudo copiar") + (a.n % 2 ? "\u00A0" : "") }));
    timer.current = setTimeout(() => setAviso((a) => ({ ...a, texto: "" })), 1800);
  };

  return (
    <span className={s.copiar}>
      <button type="button" className={s.dato} onClick={copiar} title={`Copiar ${texto}`}>
        <span className={s.oculto}>Copiar </span>
        <small>{etiqueta}</small>
        <span>{valor}</span>
        {aviso.texto && aviso.ok ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
      <span className={`${s.globo} ${aviso.texto ? s.globoVisible : ""}`} role="status">{aviso.texto}</span>
    </span>
  );
}
