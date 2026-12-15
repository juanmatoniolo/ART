"use client";
// Corregir los datos del paciente de una cama ocupada (Admisión / Enfermería):
// completar datos que faltan y cambiar la cobertura si se cargó mal (ej. ART -> obra social).
// Actualiza el registro del paciente (completa, nunca borra), el ingreso y la copia de la cama,
// y deja un movimiento "Datos del paciente".
import { useEffect, useState } from "react";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { dniCanon } from "@/lib/dni";
import { partirNombre } from "@/lib/buscadorGeneral";
import {
  COBERTURAS, onlyDigits, formDesdeIngreso, guardarPaciente, actualizarIngreso, coberturaTexto, siniestrosPorDni, tieneDni, pacienteMov,
} from "@/lib/ingresoUnico";
import PacienteCampos from "./PacienteCampos";
import { formInicial, formParaGuardar, validarPaciente } from "./IngresoForm";
import s from "./admision.module.css";

const COB_LABEL = Object.fromEntries(COBERTURAS.map((c) => [c.id, c.label]));

/** Cobertura del paciente de la cama (origen; los viejos guardaban "MANUAL" / "PARTICULAR"). */
function coberturaDe(p) {
  const o = String(p?.origen || "").toUpperCase();
  if (["ART", "PAMI", "OS", "PRIVADO"].includes(o)) return o;
  if (o === "MANUAL" || o === "PARTICULAR") return "PRIVADO";
  const c = String(p?.cobertura || "").toUpperCase();
  if (c.startsWith("ART")) return "ART";
  if (c === "PAMI") return "PAMI";
  if (c === "PARTICULAR" || c === "PRIVADO") return "PRIVADO";
  return c ? "OS" : "";
}

const fechaIso = (ms) => {
  const d = new Date(ms || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * @param paciente  copia del paciente en la cama (cama.paciente)
 * @param camaId, ubicacion, tipo  datos de la cama (para el movimiento)
 * @param escribir  escribir(cambios relativos a habitaciones/, mensaje, movimiento) de Habitaciones
 */
export default function EditarPacienteCama({ paciente: p, camaId, ubicacion, tipo, quien, escribir, onListo, onCancelar }) {
  const original = coberturaDe(p);
  const [f, setF] = useState(null);
  const [siniestros, setSiniestros] = useState(null);
  const [errores, setErrores] = useState({});

  // Se lee una sola vez por paciente (la cama llega del nodo en vivo y cambia de objeto con cada escritura)
  const { ingresoId, nodo, ref: pRef, nombre: pNombre, dni: pDni, hc: pHc } = p;
  const desdeMs = p.ingresoDesde || p.desde;
  useEffect(() => {
    let vivo = true;
    (async () => {
      const [ing, reg] = await Promise.all([
        ingresoId ? get(ref(db, `ingresos-pacientes/${ingresoId}`)).then((x) => x.val()).catch(() => null) : null,
        nodo && pRef ? get(ref(db, `${nodo}/${pRef}`)).then((x) => x.val()).catch(() => null) : null,
      ]);
      let datos = formDesdeIngreso(ing, reg, original, pRef || "");
      // Camas viejas sin ingreso ni registro: lo que tenga la copia de la cama
      if (!ing && !reg) {
        const { apellido, nombre } = partirNombre(pNombre);
        datos = { ...datos, apellido, nombre, tipoDoc: pDni ? "DNI" : "SIN", documento: pDni || "" };
      }
      const base = { ...formInicial(tipo), ...datos, fechaIngreso: fechaIso(desdeMs), historiaClinica: pHc || "" };
      if (!vivo) return;
      setF(base);
      if (base.cobertura === "ART" && base.documento) {
        const lista = await siniestrosPorDni(base.documento).catch(() => null);
        if (vivo) setSiniestros(lista);
      }
    })().catch((e) => vivo && notify.error("No se pudieron leer los datos del paciente: " + (e.message || e)));
    return () => { vivo = false; };
  }, [ingresoId, nodo, pRef, pNombre, pDni, pHc, desdeMs, original, tipo]);

  const alCambiarCobertura = async (id) => {
    if (id !== "ART") return setF((x) => ({ ...x, artId: "" }));
    // Pasar a ART: si el DNI ya tiene siniestros se puede elegir uno, si no se crea
    setF((x) => ({ ...x, artId: original === "ART" ? p.ref || "" : "" }));
    if (tieneDni(f)) setSiniestros(await siniestrosPorDni(f.documento).catch(() => null));
  };

  const guardar = singleFlight("cama-datos", async () => {
    const e = validarPaciente(f);
    setErrores(e);
    if (Object.keys(e).length) return notify.warning(Object.values(e)[0]);
    try {
      const fx = formParaGuardar(f, original ? { cobertura: original, key: p.ref } : null);
      const pacienteRef = await guardarPaciente(fx, quien);
      if (p.ingresoId) await actualizarIngreso(p.ingresoId, fx, pacienteRef);
      const nuevo = {
        ...p,
        origen: fx.cobertura,
        ref: pacienteRef.key,
        nodo: pacienteRef.nodo,
        nombre: `${fx.apellido} ${fx.nombre}`.trim().toUpperCase(),
        dni: fx.tipoDoc === "DNI" ? onlyDigits(fx.documento) : "",
        documento: fx.tipoDoc === "DNI" ? "" : `${fx.tipoDoc} ${fx.documento}`.trim(),
        cobertura: coberturaTexto(fx),
      };
      const pref = `camas/${camaId}/paciente`;
      const cambios = {};
      for (const k of ["origen", "ref", "nodo", "nombre", "dni", "documento", "cobertura"]) cambios[`${pref}/${k}`] = nuevo[k] || null;
      const cambioCob = original !== fx.cobertura;
      const detalle = cambioCob
        ? `Cobertura: ${COB_LABEL[original] || p.cobertura || "-"} → ${coberturaTexto(fx)}`
        : dniCanon(p.dni) !== dniCanon(nuevo.dni) || p.nombre !== nuevo.nombre ? "Nombre o documento corregido" : "Datos completados";
      const ok = await escribir(cambios, "Datos del paciente guardados.", {
        camaId, cama: ubicacion, sectorTipo: tipo, tipo: "datos", paciente: pacienteMov(nuevo), detalle,
      });
      if (ok) onListo?.();
    } catch (err) {
      console.error(err);
      notify.error("No se pudo guardar: " + (err.message || err));
    }
  });

  if (!f) return <div className={s.muted}>Cargando datos del paciente...</div>;

  return (
    <div className={`${s.card} ${s.section}`}>
      <h3 className={s.sectionTitle}>Datos del paciente y cobertura</h3>
      {!p.ingresoId && <div className={s.muted}>Esta cama no tiene un ingreso asociado: se corrige el paciente y la cama.</div>}
      <PacienteCampos f={f} setF={setF} errores={errores} coberturaOriginal={original} siniestros={siniestros} onCobertura={alCambiarCobertura} />
      <div className={s.row}>
        <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={guardar}>Guardar datos</button>
        <button type="button" className={s.btn} onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}
