"use client";
// Alta de paciente PAMI. Con el DNI trae solas las HC de piso y UTI; al guardar abre su ficha.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useSession } from "@/context/SessionContext";
import { useLiveNode } from "@/lib/dbCache";
import { asegurarPacientePami, dniKey } from "@/lib/pami";
import { registroDesdePersona } from "@/lib/personas";
import { partirNombre } from "@/lib/buscadorGeneral";
import { normalizarFecha } from "@/lib/fechas";
import { useHcPorDni } from "@/components/HcBuscador/useHcPorDni";
import BuscadorPersona from "@/components/Admision/BuscadorPersona";
import CamposPaciente, { VACIO, aRegistro } from "./CamposPaciente";
import s from "./circuito.module.css";

export default function PamiNuevoPaciente({ basePath }) {
  const router = useRouter();
  const ficha = (key) => router.push(`${basePath}/pami/pacientes/${key}`);
  return (
    <div className={s.pantalla}>
      <header className={s.cabecera}>
        <button type="button" className={s.btn} onClick={() => router.push(`${basePath}/pami`)}>← Volver</button>
        <h1 className={s.titulo}>Nuevo paciente PAMI</h1>
      </header>
      <NuevoPacienteForm onGuardado={ficha} onExistente={ficha} textoGuardar="Guardar y abrir ficha" />
    </div>
  );
}

/**
 * Formulario de alta (página "nuevo-paciente" y modal de la lista). onGuardado(dni) después de guardar;
 * onExistente(dni) si el DNI ya es paciente PAMI y se quiere ir a él.
 */
export function NuevoPacienteForm({ onGuardado, onExistente, textoGuardar = "Guardar" }) {
  const { usuario } = useSession();
  const { data } = useLiveNode("PAMI/pacientes");
  const [f, setF] = useState(VACIO);
  const [oncoplan, setOncoplan] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const set = (cambio) => setF((x) => ({ ...x, ...cambio }));
  const piso = useHcPorDni(f.dni, "PISO").hcLookup;
  const uti = useHcPorDni(f.dni, "UTI").hcLookup;

  const key = dniKey(f.dni);
  const existente = key.length >= 7 ? data?.[key] : null;
  const nombreHC = piso?.match?.nombre_apellido || uti?.match?.nombre_apellido || "";

  // Datos de un paciente ya conocido por la clínica; lo que falte queda como estaba
  const completar = (persona) => {
    const r = registroDesdePersona(persona);
    const nuevos = { dni: r.dni, apellido: r.apellido, nombre: r.nombre, sexo: r.sexo, fechaNacimiento: normalizarFecha(r.fechaNacimiento), telefono: r.telefono, domicilio: r.domicilio, localidad: r.localidad, provincia: r.provincia, cp: r.cp,
      famNombre: r.familiar.nombre, famParentezco: r.familiar.parentezco, famTelefono: r.familiar.telefono };
    set(Object.fromEntries(Object.entries(nuevos).filter(([, v]) => v)));
  };

  const guardar = singleFlight("pami-paciente", async () => {
    if (key.length < 7) return notify.warning("Ingresá un DNI válido.");
    if (!f.apellido.trim()) return notify.warning("Completá el apellido.");
    if (!f.afiliado.trim()) return notify.warning("Ingresá el N° de afiliado PAMI.");
    if (piso?.loading || uti?.loading || !piso || !uti) return notify.warning("Esperá un segundo: se está buscando la historia clínica.");
    setGuardando(true);
    try {
      const hc = { piso: piso.match?.historia_clinica, uti: uti.match?.historia_clinica };
      await asegurarPacientePami({ ...aRegistro(f, hc), ...(oncoplan ? { oncoplan: true, oncoplanEstado: existente?.oncoplanEstado || "pendiente" } : {}) }, { usuario: usuario?.nombre || "sistema" });
      notify.success("Paciente guardado.");
      onGuardado(key);
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar el paciente: " + e.message);
      setGuardando(false);
    }
  });

  return (
    <div className={s.altaForm}>
      <BuscadorPersona titulo="¿Ya se atendió en la clínica? Buscalo para no cargar todo de nuevo" onElegir={completar} />
      <form className={s.panel} onSubmit={(e) => { e.preventDefault(); guardar(); }}>
        {existente && (
          <p className={`${s.cartel} ${s.espera}`}>Este DNI ya es paciente PAMI: {existente.apellido} {existente.nombre}.{" "}
            <button type="button" className={s.btn} onClick={() => onExistente(key)}>Ver este paciente</button></p>
        )}
        {nombreHC && !f.apellido && !existente && (
          <p className={s.cartel}>En la historia clínica figura como {nombreHC}. <button type="button" className={s.btn} onClick={() => set(partirNombre(nombreHC))}>Usar ese nombre</button></p>
        )}
        <CamposPaciente f={f} set={set} piso={piso} uti={uti} />
        <label className={s.tilde}><input type="checkbox" checked={oncoplan} onChange={(e) => setOncoplan(e.target.checked)} /> Es paciente ONCOPLAN</label>
        <div className={s.dialogoPie}><button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={guardando}>{guardando ? "Guardando…" : textoGuardar}</button></div>
      </form>
    </div>
  );
}
