"use client";
// Detalle de las internaciones detrás de una fila de Estadísticas (Habitaciones > Estadísticas).
// Muestra cada estadía (cama, entrada y salida) con quién la registró y permite corregir el
// paciente guardado en el historial (nombre, DNI, cobertura) o borrar la internación del
// historial (por ejemplo, una prueba). Solo toca `habitaciones/historial`: el ingreso, la ficha
// del paciente y los movimientos no cambian. Cada corrección deja un movimiento tipo "datos".
// Editar: Admisión, ROOT y SUPERROOT. Borrar: ROOT y SUPERROOT.
import { useState } from "react";
import { X, Pencil, Trash2 } from "lucide-react";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";
import { siglaCobertura, pacienteMov, movimientoCambios } from "@/lib/ingresoUnico";
import s from "./admision.module.css";
import e from "./estadisticas.module.css";

const ORIGENES = [["PAMI", "PAMI"], ["OS", "Obra social"], ["ART", "ART"], ["PRIVADO", "Particular"]];
const SIGLA_A_ORIGEN = { PAMI: "PAMI", OS: "OS", ART: "ART", P: "PRIVADO" };
const fechaHora = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "") : "-");
const MOTIVO = { egreso: "egreso", traslado: "traslado" };

export default function InternacionesDetalle({ titulo, ints, ubicacionDe, puedeEditar, puedeBorrar, escribir, onClose }) {
  return (
    <div className={s.overlay} onClick={(ev) => ev.target === ev.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={`Internaciones: ${titulo}`}>
      <div className={`${s.modal} ${s.modalWide}`}>
        <div className={s.modalHead}>
          <div>
            <h2 className={s.title}>Internaciones: {titulo}</h2>
            <div className={s.muted}>{ints.length} {ints.length === 1 ? "internación" : "internaciones"} en el período elegido</div>
          </div>
          <button type="button" className={s.btn} onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        {ints.length === 0 ? (
          <div className={s.muted}>No quedan internaciones en este grupo.</div>
        ) : (
          <ol className={e.detLista}>
            {ints.map((i) => (
              <Internacion key={`${i.estadias[0]?.camaId}|${i.desde}`} i={i} ubicacionDe={ubicacionDe} puedeEditar={puedeEditar} puedeBorrar={puedeBorrar} escribir={escribir} />
            ))}
          </ol>
        )}
        <p className={s.muted}>
          Esto corrige solo el registro de camas (historial y estadísticas). El ingreso y la ficha del paciente se corrigen desde sus solapas.
        </p>
      </div>
    </div>
  );
}

function Internacion({ i, ubicacionDe, puedeEditar, puedeBorrar, escribir }) {
  const p = i.paciente || {};
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState(null);
  const registros = i.estadias.filter((x) => x.regId);
  const ultima = i.estadias[i.estadias.length - 1];
  const bloqueada = i.enCurso || registros.length === 0;

  const abrirEdicion = () => {
    setForm({
      nombre: p.nombre || "",
      dni: p.dni || p.documento || "",
      origen: SIGLA_A_ORIGEN[siglaCobertura(p)] || "OS",
      cobertura: p.cobertura || "",
    });
    setEditando(true);
  };

  const guardar = singleFlight("est-editar-int", async () => {
    const nombre = form.nombre.trim().toUpperCase();
    const dni = form.dni.replace(/\D/g, "");
    const cobertura = form.origen === "PAMI" ? "PAMI" : form.origen === "PRIVADO" ? "PARTICULAR" : form.cobertura.trim().toUpperCase();
    if (!nombre) return notify.warning("Falta el apellido y nombre.");
    if (form.origen === "OS" && !cobertura) return notify.warning("Escribí el nombre de la obra social.");
    const cambios = {};
    const nuevo = { ...p, nombre, dni, origen: form.origen, cobertura };
    for (const x of registros) {
      const base = `historial/${x.camaId}/${x.regId}/paciente`;
      cambios[`${base}/nombre`] = nombre;
      cambios[`${base}/dni`] = dni || null;
      cambios[`${base}/origen`] = form.origen;
      cambios[`${base}/cobertura`] = cobertura || null;
    }
    const antes = [p.nombre, p.cobertura].filter(Boolean).join(" · ");
    const despues = [nombre, cobertura].filter(Boolean).join(" · ");
    const ok = await escribir(cambios, "Internación corregida.", {
      tipo: "datos",
      paciente: pacienteMov(nuevo),
      camaId: ultima.camaId,
      cama: ubicacionDe(ultima.camaId) || "",
      sectorTipo: ultima.tipo,
      detalle: `corrección en estadísticas: ${antes || "-"} -> ${despues}`,
    });
    if (ok) setEditando(false);
  });

  const borrar = singleFlight("est-borrar-int", async () => {
    const quien = p.nombre || "este paciente";
    if (!window.confirm(`¿Borrar la internación de ${quien} (${fechaHora(i.desde)}) del historial de camas?\n\nDeja de contar en las estadísticas. El ingreso, la ficha del paciente y los movimientos no se borran.`)) return;
    const cambios = Object.fromEntries(registros.map((x) => [`historial/${x.camaId}/${x.regId}`, null]));
    await escribir(cambios, "Internación borrada del historial.", {
      tipo: "datos",
      paciente: pacienteMov(p),
      camaId: ultima.camaId,
      cama: ubicacionDe(ultima.camaId) || "",
      sectorTipo: ultima.tipo,
      detalle: `internación del ${fechaHora(i.desde)} borrada del historial de camas`,
    });
  });

  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }));

  return (
    <li className={e.detItem}>
      <div className={e.detHead}>
        <div className={e.detPac}>
          <b>{p.nombre || "Sin nombre"}</b>
          <span className={s.muted}>
            {p.dni || p.documento ? `DNI ${p.dni || p.documento}` : "Sin DNI"}
            {p.hc ? ` · HC ${p.hc}` : ""}
          </span>
          <span className={e.cobChip}>{p.cobertura || "Sin cobertura"}</span>
        </div>
        {!editando && (puedeEditar || puedeBorrar) && (
          <div className={e.detAcciones}>
            {bloqueada ? (
              <span className={s.muted}>Sigue internado: corregí los datos desde la cama en el croquis.</span>
            ) : (<>
              {puedeEditar && <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={abrirEdicion}><Pencil size={14} aria-hidden /> Editar</button>}
              {puedeBorrar && <button type="button" className={`${s.btn} ${s.btnDanger}`} onClick={borrar}><Trash2 size={14} aria-hidden /> Eliminar</button>}
            </>)}
          </div>
        )}
      </div>

      <ol className={e.detEstadias}>
        {i.estadias.map((x, k) => (
          <li key={`${x.camaId}-${x.desde}-${k}`}>
            <span className={e.detCama}>{ubicacionDe(x.camaId) || "Cama eliminada"} <small>{x.tipo === "UTI" ? "UTI" : "Piso"}</small></span>
            <span><small>Entró</small> {fechaHora(x.desde)} <small>· cargó</small> {x.paciente?.ingresoPor || "sin dato"}</span>
            <span>
              <small>Salió</small>{" "}
              {x.enCurso ? <b className={e.enCurso}>sigue en esta cama</b> : <>
                {fechaHora(x.hasta)} <small>· {MOTIVO[x.motivo] || "salida"}{x.destino ? ` a ${x.destino}` : ""} por</small> {x.egresoPor || "sin dato"}
              </>}
            </span>
          </li>
        ))}
      </ol>

      {editando && form && (
        <form className={e.detForm} onSubmit={(ev) => { ev.preventDefault(); guardar(); }}>
          <label className={s.campo}>Apellido y nombre
            <input className={s.input} value={form.nombre} onChange={set("nombre")} required />
          </label>
          <label className={s.campo}>DNI
            <input className={s.input} value={form.dni} onChange={set("dni")} inputMode="numeric" />
          </label>
          <label className={s.campo}>Tipo de cobertura
            <select className={s.select} value={form.origen} onChange={set("origen")}>
              {ORIGENES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {(form.origen === "OS" || form.origen === "ART") && (
            <label className={s.campo}>{form.origen === "ART" ? "Nombre de la ART" : "Nombre de la obra social"}
              <input className={s.input} value={form.cobertura} onChange={set("cobertura")} required={form.origen === "OS"} placeholder={form.origen === "ART" ? "Ej.: ART IAPS" : "Ej.: OSDE"} />
            </label>
          )}
          <div className={e.detFormAcc}>
            <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={() => setEditando(false)}>Cancelar</button>
            <button type="submit" className={`${s.btn} ${s.btnPrimary}`}>Guardar corrección</button>
          </div>
        </form>
      )}
    </li>
  );
}
