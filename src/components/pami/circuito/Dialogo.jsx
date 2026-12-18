"use client";
// Ventana modal nativa (<dialog>). Con `sucio`, Esc o Cancelar no pierden lo escrito: piden confirmar con "Descartar".
import { useEffect, useId, useRef, useState } from "react";
import s from "./circuito.module.css";

export default function Dialogo({ titulo, onCerrar, sucio = false, acciones, children, onSubmit }) {
  const refDialogo = useRef(null);
  const id = useId();
  const [aviso, setAviso] = useState(false);

  useEffect(() => {
    const d = refDialogo.current;
    if (!d.open) d.showModal();
    d.querySelector("[data-foco]")?.focus();
    return () => d.close();
  }, []);

  const pedirCerrar = () => (sucio && !aviso ? setAviso(true) : onCerrar());

  return (
    <dialog ref={refDialogo} className={s.dialogo} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); pedirCerrar(); }}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
        <h1 id={id} className={s.dialogoTitulo}>{titulo}</h1>
        <div className={s.dialogoCuerpo}>{children}</div>
        <p id={`${id}-aviso`} className={s.dialogoAviso} style={{ visibility: aviso ? "visible" : "hidden" }}>Hay datos sin guardar. Guardalos o tocá Descartar.</p>
        <div className={s.dialogoPie}>
          {aviso && <button type="button" className={`${s.btn} ${s.btnPeligro}`} aria-describedby={`${id}-aviso`} onClick={onCerrar}>Descartar</button>}
          <button type="button" className={s.btn} onClick={pedirCerrar}>Cancelar</button>
          {acciones}
        </div>
      </form>
    </dialog>
  );
}

export function Campo({ label, ancho, children, grupo }) {
  const Etq = grupo ? "div" : "label";
  return <Etq className={`${s.campo} ${ancho ? s.ancho : ""}`}><span>{label}</span>{children}</Etq>;
}

/**
 * Ventana modal sin formulario (para ver datos o envolver un formulario propio).
 * Mismo <dialog> nativo que Dialogo: Esc o el botón cerrar llaman a onCerrar.
 */
export function Ventana({ titulo, subtitulo, onCerrar, ancho = false, children }) {
  const refDialogo = useRef(null);
  const id = useId();
  useEffect(() => {
    const d = refDialogo.current;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={refDialogo} className={`${s.dialogo} ${ancho ? s.dialogoAncho : ""}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onCerrar(); }}>
      <div className={s.ventanaCabeza}>
        <div className={s.ventanaTitulos}>
          <h1 id={id} className={s.dialogoTitulo}>{titulo}</h1>
          {subtitulo}
        </div>
        <button type="button" className={s.btn} onClick={onCerrar} aria-label="Cerrar">✕</button>
      </div>
      {children}
    </dialog>
  );
}
