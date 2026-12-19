"use client";
// Campo de fecha único de la app: tres casillas DD / MM / AAAA (igual en todos los navegadores,
// también en Windows viejos) y, si es fecha de nacimiento, la edad al lado.
//
//   <FechaInput value={form.nacimiento} onChange={(iso) => set({ nacimiento: iso })} />
//
// value: cualquier formato (ver lib/fechas.js). onChange recibe siempre "AAAA-MM-DD" cuando la fecha
// está completa y es válida, o "" si se borra. Mientras se escribe no se llama.
// Se puede pegar una fecha entera ("15/03/1950") en cualquier casilla.
import { useEffect, useRef, useState } from "react";
import { normalizarFecha, partesFecha, isoDesdePartes, edadTexto, anioCompleto } from "@/lib/fechas";
import s from "./FechaInput.module.css";

export default function FechaInput({
  value,
  onChange,
  mostrarEdad = true,
  disabled = false,
  inputClassName = "",
  className = "",
  id,
  invalido = false,
  "aria-label": ariaLabel = "Fecha",
}) {
  const [partes, setPartes] = useState(() => partesFecha(value));
  const ultimoEmitido = useRef(normalizarFecha(value));
  const cajas = useRef({}); // dia, mes, anio -> <input>

  // Si el valor cambia desde afuera (elegir un paciente, limpiar el formulario), se muestra.
  useEffect(() => {
    const iso = normalizarFecha(value);
    if (iso === ultimoEmitido.current) return;
    ultimoEmitido.current = iso;
    setPartes(partesFecha(iso)); // eslint-disable-line react-hooks/set-state-in-effect
  }, [value]);

  const emitir = (p) => {
    const iso = isoDesdePartes(p.dia, p.mes, p.anio);
    const vacio = !p.dia && !p.mes && !p.anio;
    const nuevo = iso || (vacio ? "" : null);
    if (nuevo === null || nuevo === ultimoEmitido.current) return;
    ultimoEmitido.current = nuevo;
    onChange?.(nuevo);
  };

  const cambiar = (campo, max, siguiente) => (e) => {
    const texto = e.target.value;
    // Pegaron una fecha completa
    if (/\D/.test(texto) && texto.replace(/\D/g, "").length >= 6) {
      const iso = normalizarFecha(texto);
      if (iso) { const p = partesFecha(iso); setPartes(p); emitir(p); return; }
    }
    const v = texto.replace(/\D/g, "").slice(0, max);
    const p = { ...partes, [campo]: v };
    setPartes(p);
    emitir(p);
    if (v.length === max && siguiente) cajas.current[siguiente]?.focus();
  };

  // El valor se lee de la casilla y no de `partes`: al saltar solo a la siguiente, esto corre antes
  // de que React actualice el estado y "15" volvía a quedar "01".
  const completarAlSalir = (campo) => (e) => {
    const v = e.target.value;
    if (!v) return;
    let nuevo = v;
    if ((campo === "dia" || campo === "mes") && v.length === 1 && v !== "0") nuevo = `0${v}`;
    if (campo === "anio" && v.length === 2) nuevo = String(anioCompleto(v));
    if (nuevo === v) return;
    const p = { ...partes, [campo]: nuevo };
    setPartes(p);
    emitir(p);
  };

  // Al entrar o tocar una casilla se selecciona lo que tiene: lo nuevo lo reemplaza
  const seleccionar = { onFocus: (e) => e.currentTarget.select(), onClick: (e) => e.currentTarget.select() };

  // Borrar con la casilla vacía vuelve a la anterior
  const atras = (anterior) => (e) => {
    if (e.key === "Backspace" && !e.currentTarget.value) cajas.current[anterior]?.focus();
  };

  const isoActual = isoDesdePartes(partes.dia, partes.mes, partes.anio);
  const incompleta = !isoActual && (partes.dia || partes.mes || partes.anio) && partes.anio.length === 4;
  const edad = mostrarEdad ? edadTexto(isoActual) : "";
  const clase = (extra) => [s.caja, extra, inputClassName || s.propia, (invalido || incompleta) ? s.error : ""].filter(Boolean).join(" ");

  return (
    <div className={[s.fila, className].filter(Boolean).join(" ")} role="group" aria-label={ariaLabel}>
      <input ref={(el) => { cajas.current.dia = el; }} id={id} className={clase(s.dia)} inputMode="numeric" autoComplete="off" placeholder="DD" aria-label="Día"
        value={partes.dia} onChange={cambiar("dia", 2, "mes")} onBlur={completarAlSalir("dia")} disabled={disabled} {...seleccionar} />
      <span className={s.sep}>/</span>
      <input ref={(el) => { cajas.current.mes = el; }} className={clase(s.mes)} inputMode="numeric" autoComplete="off" placeholder="MM" aria-label="Mes"
        value={partes.mes} onChange={cambiar("mes", 2, "anio")} onBlur={completarAlSalir("mes")} onKeyDown={atras("dia")} disabled={disabled} {...seleccionar} />
      <span className={s.sep}>/</span>
      <input ref={(el) => { cajas.current.anio = el; }} className={clase(s.anio)} inputMode="numeric" autoComplete="off" placeholder="AAAA" aria-label="Año"
        value={partes.anio} onChange={cambiar("anio", 4)} onBlur={completarAlSalir("anio")} onKeyDown={atras("mes")} disabled={disabled} {...seleccionar} />
      {mostrarEdad && <span className={s.edad} aria-live="polite">{edad || "—"}</span>}
      {incompleta && <span className={s.aviso}>Fecha inválida</span>}
    </div>
  );
}
