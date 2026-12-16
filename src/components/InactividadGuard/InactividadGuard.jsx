"use client";
// Cierre de sesión por inactividad (pedido del usuario, 2026-12-16: hay datos sensibles).
//
// - Pasada 1 hora sin usar el sistema (sin mouse, teclado, toques ni scroll) se cierra la sesión.
// - 2 minutos antes aparece un aviso con cuenta regresiva y el botón "Seguir trabajando".
// - La última actividad se guarda en localStorage (ULTIMA_ACTIVIDAD), así que se comparte entre
//   pestañas: usar el sistema en una pestaña mantiene abiertas las demás.
// - Si se vuelve a abrir el navegador con una sesión guardada y la última actividad fue hace más
//   de una hora, se cierra al instante. Por eso login() marca la actividad antes de entrar.
// - Al cerrar, RoleGate lleva al login con ?next=... para volver a la misma pantalla.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { ULTIMA_ACTIVIDAD, marcarActividad } from "@/lib/inactividad";
import s from "./InactividadGuard.module.css";

export const LIMITE_MS = 60 * 60 * 1000; // 1 hora
const AVISO_MS = 2 * 60 * 1000; // aviso 2 minutos antes
const CHEQUEO_MS = 10 * 1000;
const GUARDAR_CADA_MS = 15 * 1000; // no escribir localStorage en cada movimiento del mouse

const EVENTOS = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove", "scroll"];

function leerUltima() {
  try {
    const v = Number(localStorage.getItem(ULTIMA_ACTIVIDAD));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

const mmss = (ms) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export default function InactividadGuard() {
  const { status, logout } = useSession() || {};
  const activo = status === "active";
  const [restante, setRestante] = useState(null); // ms hasta el cierre mientras se muestra el aviso
  const ultimaEscritura = useRef(0);
  const cerrando = useRef(false);

  const cerrar = useCallback(async () => {
    if (cerrando.current) return;
    cerrando.current = true;
    setRestante(null);
    try {
      await logout?.();
    } finally {
      notify.warning("Se cerró la sesión por 1 hora sin actividad. Volvé a ingresar para seguir.");
      cerrando.current = false;
    }
  }, [logout]);

  const revisar = useCallback(() => {
    const ultima = leerUltima();
    if (!ultima) {
      marcarActividad();
      return;
    }
    const inactivo = Date.now() - ultima;
    if (inactivo >= LIMITE_MS) cerrar();
    else if (inactivo >= LIMITE_MS - AVISO_MS) setRestante(LIMITE_MS - inactivo);
    else setRestante(null);
  }, [cerrar]);

  useEffect(() => {
    if (!activo) return undefined;
    // Al entrar con una sesión guardada: si pasó la hora, se cierra ya.
    const primero = setTimeout(revisar, 0);

    const onActividad = () => {
      const ahora = Date.now();
      if (ahora - ultimaEscritura.current < GUARDAR_CADA_MS) return;
      ultimaEscritura.current = ahora;
      marcarActividad(ahora);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") revisar();
    };

    EVENTOS.forEach((ev) => window.addEventListener(ev, onActividad, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", onVisible);
    const id = setInterval(revisar, CHEQUEO_MS);
    return () => {
      EVENTOS.forEach((ev) => window.removeEventListener(ev, onActividad, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(primero);
      clearInterval(id);
    };
  }, [activo, revisar]);

  // Cuenta regresiva del aviso, segundo a segundo
  const mostrarAviso = activo && restante !== null;
  useEffect(() => {
    if (!mostrarAviso) return undefined;
    const id = setInterval(revisar, 1000);
    return () => clearInterval(id);
  }, [mostrarAviso, revisar]);

  if (!mostrarAviso) return null;

  const seguir = () => {
    ultimaEscritura.current = Date.now();
    marcarActividad(ultimaEscritura.current);
    setRestante(null);
  };

  return (
    <div className={s.fondo} role="alertdialog" aria-modal="true" aria-labelledby="inact-titulo" aria-describedby="inact-texto">
      <div className={s.caja}>
        <h2 id="inact-titulo" className={s.titulo}>¿Seguís ahí?</h2>
        <p id="inact-texto" className={s.texto}>
          Por seguridad, la sesión se cierra después de 1 hora sin actividad. Se va a cerrar en
        </p>
        <p className={s.reloj} aria-live="polite">{mmss(restante)}</p>
        <p className={s.nota}>Si estabas cargando algo, tocá “Seguir trabajando” para no perderlo.</p>
        <div className={s.acciones}>
          <button type="button" className={s.primario} onClick={seguir} autoFocus>Seguir trabajando</button>
          <button type="button" className={s.secundario} onClick={cerrar}>Cerrar sesión ahora</button>
        </div>
      </div>
    </div>
  );
}
