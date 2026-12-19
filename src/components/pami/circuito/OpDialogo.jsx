"use client";
// Alta y corrección de una OP: fecha en que se generó, número (puede faltar) y qué se pidió.
import { useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { fechaTexto } from "@/lib/fechas";
import DiagnosticoInput from "@/components/Cie10/DiagnosticoInput";
import FechaInput from "@/components/FechaInput/FechaInput";
import { crearOP, editarOP, cambiarEstadoOP } from "@/lib/pami/op";
import { crearMaterial } from "@/lib/pami/material";
import { vincularOP } from "@/lib/pami/ficha";
import { codigosOP, fechaOP, hoyISO } from "@/lib/pami/circuito";
import Dialogo, { Campo } from "./Dialogo";
import s from "./circuito.module.css";

const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function Codigos({ codigos, onChange }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState("");
  const cargar = (e) => {
    if (!e.currentTarget.open || items) return;
    fetch("/archivos/pami-nomenclador.json").then((r) => r.json()).then((j) => setItems(j.items || [])).catch(() => notify.error("No se pudo leer el nomenclador de PAMI."));
  };
  const t = sinTildes(q).trim();
  const soloCod = t.replace(/[.\s]/g, "");
  const palabras = t.split(/\s+/);
  const hallados = t.length < 2 ? [] : (items || []).filter((i) =>
    String(i.codigo).replace(/\./g, "").startsWith(soloCod) || palabras.every((p) => sinTildes(i.descripcion).includes(p))).slice(0, 10);
  const agregar = (i) => {
    if (!codigos.some((c) => c.codigo === i.codigo)) onChange([...codigos, { codigo: i.codigo, descripcion: i.descripcion, cantidad: 1 }]);
    setQ("");
  };
  return (
    <details className={`${s.plegable} ${s.ancho}`} onToggle={cargar}>
      <summary>Códigos del nomenclador PAMI {codigos.length > 0 && <b>({codigos.length})</b>} <small>opcional</small></summary>
      <input className={s.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={items ? "Código o palabras de la descripción" : "Cargando nomenclador…"} aria-label="Buscar código del nomenclador"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (hallados[0]) agregar(hallados[0]); } }} />
      {hallados.length > 0 && <ul className={s.sugerencias}>{hallados.map((i, n) => <li key={`${i.codigo}-${n}`}><button type="button" onClick={() => agregar(i)}><b>{i.codigo}</b> {i.descripcion}</button></li>)}</ul>}
      <ul className={s.codigos}>
        {codigos.map((c) => (
          <li key={c.codigo}>
            <span><b>{c.codigo}</b> {c.descripcion}</span>
            <input className={s.input} inputMode="numeric" aria-label={`Cantidad de ${c.codigo}`} value={c.cantidad ?? 1} onChange={(e) => onChange(codigos.map((x) => (x === c ? { ...x, cantidad: e.target.value.replace(/\D/g, "") } : x)))} />
            <button type="button" className={s.btn} aria-label={`Quitar ${c.codigo}`} onClick={() => onChange(codigos.filter((x) => x !== c))}>✕</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** op: la que se corrige (sin op = nueva). vinculables: [{ key, titulo, texto, fecha }]. vinculo: evento ya elegido. */
export default function OpDialogo({ dni, paciente, op, vinculables = [], vinculo = "", usuario, onCerrar }) {
  const elegido = vinculables.find((v) => v.key === vinculo);
  const [inicial] = useState(() => ({
    fecha: op ? fechaOP(op) : hoyISO(), nroOP: op?.nroOP || "", descripcion: op ? op.descripcion || "" : elegido ? [elegido.titulo, elegido.texto].filter(Boolean).join(": ") : "",
    diagnostico: op?.diagnostico || "", medico: op?.medicoSolicitante || "", codigos: op ? codigosOP(op) : [], vinculo, activada: false, fechaActivada: hoyISO(),
    conMaterial: false, material: "", nroMaterial: "",
  }));
  const [f, setF] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const set = (cambio) => setF((x) => ({ ...x, ...cambio }));

  const guardar = singleFlight("pami-op", async () => {
    if (!f.fecha) return notify.warning("Completá la fecha en que se generó la OP.");
    if (f.fecha > hoyISO()) return notify.warning("La fecha de la OP no puede ser futura.");
    if (!f.descripcion.trim() && !f.diagnostico.trim()) return notify.warning("Escribí qué se pidió en la OP.");
    if (f.activada && (!f.fechaActivada || f.fechaActivada < f.fecha)) return notify.warning("La fecha de activación no puede ser anterior a la de la OP.");
    if (f.conMaterial && !f.material.trim()) return notify.warning("Escribí qué material se pidió.");
    const datos = {
      nroOP: f.nroOP, descripcion: f.descripcion, diagnostico: f.diagnostico, medicoSolicitante: f.medico.trim(), fechaSolicitud: f.fecha,
      codigosSolicitados: f.codigos.map((c) => ({ ...c, cantidad: Number(c.cantidad) || 1 })),
    };
    setGuardando(true);
    try {
      if (op) await editarOP(dni, op, datos, { usuario });
      else {
        const nueva = await crearOP(dni, { dni, oncoplanPaciente: !!paciente.oncoplan }, { ...datos, tipo: "op" }, { usuario });
        if (f.vinculo) await vincularOP(dni, nueva.id, f.vinculo, usuario);
        if (f.activada) await cambiarEstadoOP(dni, nueva.id, "aceptado", { usuario, fecha: f.fechaActivada });
        // La OP ya quedó guardada: si falla el material no hay que cargarla de nuevo
        if (f.conMaterial) {
          await crearMaterial(dni, { descripcion: f.material, nroSolicitud: f.nroMaterial, fechaSolicitud: f.fecha, medicoSolicitante: f.medico, opId: nueva.id }, { usuario })
            .catch((e) => { console.error(e); notify.error("La OP se guardó, pero el pedido de material no. Cargalo con + Material QX."); });
        }
      }
      notify.success(op ? "OP corregida." : "OP guardada.");
      onCerrar();
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar la OP: " + e.message);
      setGuardando(false);
    }
  });

  return (
    <Dialogo titulo={op ? "Corregir OP" : "Nueva OP"} onCerrar={onCerrar} onSubmit={guardar} sucio={f !== inicial}
      acciones={<button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={guardando}>{guardando ? "Guardando…" : "Guardar OP"}</button>}>
      <div className={s.grilla}>
        <Campo label="¿Qué se pidió en esta OP? *" ancho><textarea className={s.input} rows={3} data-foco value={f.descripcion} onChange={(e) => set({ descripcion: e.target.value })} placeholder="Ej: prótesis de cadera y 3 días de internación" /></Campo>
        <Campo label="Día en que se generó *" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={f.fecha} onChange={(fecha) => set({ fecha })} aria-label="Día en que se generó la OP" /></Campo>
        <Campo label="N° de OP (si ya lo tenés)"><input className={s.input} value={f.nroOP} onChange={(e) => set({ nroOP: e.target.value })} autoComplete="off" /></Campo>
        <Campo label="Diagnóstico" ancho grupo><DiagnosticoInput className={s.input} value={f.diagnostico} onChange={(diagnostico) => set({ diagnostico })} /></Campo>
        <Campo label="Médico solicitante"><input className={s.input} value={f.medico} onChange={(e) => set({ medico: e.target.value })} /></Campo>
        {!op && vinculables.length > 0 && (
          <Campo label="¿Es por algo que ya se hizo o está cargado?" ancho>
            <select className={s.input} value={f.vinculo} onChange={(e) => set({ vinculo: e.target.value })}>
              <option value="">No, todavía no se hizo</option>
              {vinculables.map((v) => <option key={v.key} value={v.key}>{fechaTexto(v.fecha)} · {v.titulo}{v.texto ? ` · ${v.texto}` : ""}</option>)}
            </select>
          </Campo>
        )}
        <Codigos codigos={f.codigos} onChange={(codigos) => set({ codigos })} />
        {!op && (
          <div className={s.ancho}>
            <label className={s.tilde}><input type="checkbox" checked={f.conMaterial} onChange={(e) => set({ conMaterial: e.target.checked })} /> También se pidió material quirúrgico (va con otro número)</label>
            {f.conMaterial && (
              <div className={s.grilla}>
                <Campo label="¿Qué material se pidió? *" ancho><textarea className={s.input} rows={2} value={f.material} onChange={(e) => set({ material: e.target.value })} placeholder="Ej: prótesis total de cadera cementada" /></Campo>
                <Campo label="N° de solicitud de material (si ya lo tenés)" ancho><input className={s.input} value={f.nroMaterial} onChange={(e) => set({ nroMaterial: e.target.value })} autoComplete="off" /></Campo>
              </div>
            )}
          </div>
        )}
        {!op && (
          <div className={s.ancho}>
            <label className={s.tilde}><input type="checkbox" checked={f.activada} onChange={(e) => set({ activada: e.target.checked })} /> Ya está activada (autorizada)</label>
            {f.activada && <Campo label="Día en que se activó" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={f.fechaActivada} onChange={(fechaActivada) => set({ fechaActivada })} aria-label="Día en que se activó" /></Campo>}
          </div>
        )}
      </div>
    </Dialogo>
  );
}
