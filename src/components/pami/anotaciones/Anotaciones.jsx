"use client";
// Mis anotaciones (PAMI): códigos CIE-10 con su código PAMI para una CX o práctica (con material y
// médico opcionales) y notas libres. Los códigos se importan con "⚡ Atajos" al cargar una OP o un
// material. Los tipos "op" y "material" (solo del 2026-12-21) se siguen mostrando si existen.
// Búsqueda por palabras clave en todos los campos (sin tildes; los códigos también sin puntos).
import { Fragment, useDeferredValue, useMemo, useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { fechaTexto } from "@/lib/fechas";
import {
  VACIA, ruta, guardarAnotacion, fijarAnotacion, borrarAnotacion,
  listaEtiquetas, textoBuscable, terminos, coincide, norm, codigosDe,
} from "@/lib/pami/anotaciones";
import Copiar from "@/components/pami/circuito/Copiar";
import CodigosPami from "@/components/pami/circuito/CodigosPami";
import DiagnosticoInput from "@/components/Cie10/DiagnosticoInput";
import s from "./anotaciones.module.css";

const TIPOS = [["todas", "Todas"], ["codigo", "Códigos"], ["nota", "Notas"], ["op", "Pedidos de OP"], ["material", "Pedidos de material"]];
const NOMBRE_TIPO = { codigo: "Código", nota: "Nota", op: "Pedido de OP", material: "Pedido de material" };
const NUEVO = { codigo: "Nuevo código", nota: "Nueva nota", op: "Nuevo atajo de pedido de OP", material: "Nuevo atajo de pedido de material" };

/** Marca en el texto las palabras buscadas (sin tener en cuenta tildes ni mayúsculas). */
function Resaltar({ texto, terms }) {
  const t = String(texto || "");
  if (!t || !terms.length) return t;
  // Carácter por carácter para que las posiciones coincidan con el texto original
  const n = t.split("").map((c) => norm(c).charAt(0) || c).join("");
  const marcas = [];
  for (const term of terms) {
    let i = n.indexOf(term);
    while (i >= 0 && term) {
      marcas.push([i, i + term.length]);
      i = n.indexOf(term, i + term.length);
    }
  }
  if (!marcas.length) return t;
  marcas.sort((a, b) => a[0] - b[0]);
  const out = [];
  let pos = 0;
  for (const [a, b] of marcas) {
    if (a < pos) continue;
    if (a > pos) out.push(t.slice(pos, a));
    out.push(<mark key={a} className={s.mark}>{t.slice(a, b)}</mark>);
    pos = b;
  }
  out.push(t.slice(pos));
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}

function Formulario({ inicial, onGuardar, onCancelar }) {
  const [f, setF] = useState(inicial);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const esCodigo = f.tipo === "codigo";
  const esPedido = f.tipo === "op" || f.tipo === "material";

  const guardar = (e) => {
    e.preventDefault();
    if (esPedido && !f.titulo.trim()) return notify.warning("Poné un nombre para el atajo (ej.: Artroscopia de rodilla).");
    if (f.tipo === "op" && !f.descripcion.trim()) return notify.warning("Escribí qué se pide en la OP.");
    if (f.tipo === "material" && !f.material.trim()) return notify.warning("Escribí qué material se pide.");
    if (esCodigo && !f.cie10.trim() && !f.codigoPami.trim() && !f.diagnostico.trim()) return notify.warning("Cargá al menos el CIE-10, el diagnóstico o el código PAMI.");
    if (!esCodigo && !f.titulo.trim() && !f.texto.trim()) return notify.warning("Escribí un título o la nota.");
    singleFlight("pami-anotacion", async () => {
      setOcupado(true);
      try {
        await onGuardar(f);
      } finally {
        setOcupado(false);
      }
    })();
  };

  return (
    <form className={s.form} onSubmit={guardar}>
      <div className={s.formCabeza}>
        <strong>{inicial.id ? "Editar anotación" : NUEVO[f.tipo]}</strong>
        <div className={s.seg} role="group" aria-label="Tipo de anotación">
          <button type="button" aria-pressed={f.tipo === "codigo"} onClick={() => setF({ ...f, tipo: "codigo" })}>Código CIE-10 / PAMI</button>
          <button type="button" aria-pressed={f.tipo === "nota"} onClick={() => setF({ ...f, tipo: "nota" })}>Nota libre</button>

        </div>
      </div>

      {esPedido ? (
        <div className={s.grilla}>
          <p className={`${s.tenue} ${s.anchoTodo}`}>Queda como atajo: al cargar {f.tipo === "op" ? "una OP" : "un pedido de material"} tocás &quot;⚡ Atajos&quot; y se completa solo.</p>
          <label className={`${s.campo} ${s.anchoTodo}`}><span>Nombre del atajo *</span><input className={s.input} value={f.titulo} onChange={set("titulo")} placeholder="Ej: Artroscopia de rodilla con LCA" autoFocus /></label>
          {f.tipo === "op" && (
            <>
              <label className={`${s.campo} ${s.anchoTodo}`}><span>¿Qué se pide en la OP? *</span><textarea className={s.input} rows={3} value={f.descripcion} onChange={set("descripcion")} placeholder="Ej: artroscopia de rodilla y 1 día de internación" /></label>
              <div className={`${s.campo} ${s.anchoTodo}`}><span>Diagnóstico</span><DiagnosticoInput className={s.input} value={f.diagnostico} onChange={(diagnostico) => setF({ ...f, diagnostico })} /></div>
              <div className={s.anchoTodo}><CodigosPami codigos={codigosDe(f)} onChange={(codigos) => setF({ ...f, codigos })} /></div>
            </>
          )}
          <label className={`${s.campo} ${s.anchoTodo}`}><span>{f.tipo === "op" ? "Material quirúrgico que se pide con la OP (opcional)" : "¿Qué material se pide? *"}</span><textarea className={s.input} rows={2} value={f.material} onChange={set("material")} placeholder="Ej: 2 arpones de 4.5 mm y endobotton de 15 mm" /></label>
          <label className={s.campo}><span>Médico solicitante (opcional)</span><input className={s.input} value={f.medico} onChange={set("medico")} /></label>
        </div>
      ) : esCodigo ? (
        <div className={s.grilla}>
          <label className={s.campo}><span>CIE-10</span><input className={s.input} value={f.cie10} onChange={set("cie10")} placeholder="Ej: K35.8" autoFocus /></label>
          <label className={`${s.campo} ${s.ancho2}`}><span>Diagnóstico</span><input className={s.input} value={f.diagnostico} onChange={set("diagnostico")} placeholder="Ej: apendicitis aguda" /></label>
          <label className={s.campo}><span>Código PAMI</span><input className={s.input} value={f.codigoPami} onChange={set("codigoPami")} placeholder="Ej: 10.91.01" /></label>
          <label className={`${s.campo} ${s.ancho2}`}><span>Cirugía o práctica</span><input className={s.input} value={f.practica} onChange={set("practica")} placeholder="Ej: apendicectomía laparoscópica" /></label>
          <label className={`${s.campo} ${s.anchoTodo}`}><span>Observaciones</span><textarea className={s.input} rows={2} value={f.texto} onChange={set("texto")} placeholder="Ej: pedir con OP de internación, lleva anestesista" /></label>
          <label className={`${s.campo} ${s.anchoTodo}`}><span>Material quirúrgico (opcional)</span><textarea className={s.input} rows={2} value={f.material} onChange={set("material")} placeholder="Ej: 2 arpones de 4.5 mm y endobotton de 15 mm" /></label>
          <label className={s.campo}><span>Médico solicitante (opcional)</span><input className={s.input} value={f.medico} onChange={set("medico")} /></label>
          <p className={`${s.tenue} ${s.anchoTodo}`}>Al cargar una OP o un pedido de material, tocás este código en &quot;⚡ Atajos&quot; y se completan el diagnóstico, qué se pide, los códigos PAMI, el material y el médico.</p>
        </div>
      ) : (
        <div className={s.grilla}>
          <label className={`${s.campo} ${s.anchoTodo}`}><span>Título</span><input className={s.input} value={f.titulo} onChange={set("titulo")} placeholder="Ej: cómo pedir una prótesis" autoFocus /></label>
          <label className={`${s.campo} ${s.anchoTodo}`}><span>Nota</span><textarea className={s.input} rows={5} value={f.texto} onChange={set("texto")} placeholder="Escribí lo que quieras recordar" /></label>
        </div>
      )}
      <label className={s.campo}>
        <span>Palabras clave (separadas por coma)</span>
        <input className={s.input} value={f.etiquetas} onChange={set("etiquetas")} placeholder="Ej: traumatología, urgencia, rodilla" />
      </label>

      <div className={s.formAcciones}>
        <button type="button" className={s.btn} onClick={onCancelar}>Cancelar</button>
        <button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar"}</button>
      </div>
    </form>
  );
}

export default function Anotaciones() {
  const { usuario } = useSession();
  const uid = usuario?.uid || "";
  const { data, loaded, error } = useLiveNode(uid ? ruta(uid) : null);
  const [q, setQ] = useState("");
  const [tipo, setTipo] = useState("todas");
  const [editando, setEditando] = useState(null); // objeto del formulario (con id si edita)
  const qDif = useDeferredValue(q);

  const todas = useMemo(() => Object.entries(data || {}).map(([id, a]) => ({ ...VACIA, ...a, id, buscable: textoBuscable(a) })), [data]);
  const terms = useMemo(() => terminos(qDif), [qDif]);

  const etiquetasUsadas = useMemo(() => {
    const cuenta = new Map();
    todas.forEach((a) => listaEtiquetas(a.etiquetas).forEach((t) => {
      const k = t.toLowerCase();
      const prev = cuenta.get(k);
      cuenta.set(k, { t: prev?.t || t, n: (prev?.n || 0) + 1 });
    }));
    return [...cuenta.values()].sort((a, b) => b.n - a.n || a.t.localeCompare(b.t)).slice(0, 14);
  }, [todas]);

  const visibles = useMemo(() => todas
    .filter((a) => tipo === "todas" || (tipo === "nota" ? !["codigo", "op", "material"].includes(a.tipo) : a.tipo === tipo))
    .filter((a) => !terms.length || coincide(a.buscable, terms))
    .sort((a, b) => (b.fijada ? 1 : 0) - (a.fijada ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0)),
  [todas, tipo, terms]);

  const cuenta = Object.fromEntries(TIPOS.map(([id]) => [id, id === "todas" ? todas.length : todas.filter((a) => (id === "nota" ? !["codigo", "op", "material"].includes(a.tipo) : a.tipo === id)).length]));

  const guardar = async (f) => {
    try {
      await guardarAnotacion(uid, f, f.id || null);
      notify.success(f.id ? "Anotación actualizada." : "Anotación guardada.");
      setEditando(null);
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar: " + e.message);
    }
  };
  const correr = async (fn, ok) => {
    try {
      await fn();
      if (ok) notify.success(ok);
    } catch (e) {
      notify.error("No se pudo guardar: " + e.message);
    }
  };
  const tocarEtiqueta = (t) => setQ((prev) => (norm(prev).split(/\s+/).includes(norm(t)) ? prev : `${prev} ${t}`.trim()));

  const descargar = async () => {
    try {
      const XLSX = await import("xlsx");
      const filas = visibles.map((a) => ({
        Tipo: NOMBRE_TIPO[a.tipo] || "Nota", "CIE-10": a.cie10, "Qué se pide": a.descripcion, Códigos: codigosDe(a).map((c) => `${c.codigo} x${c.cantidad || 1}`).join(", "), Material: a.material, Médico: a.medico, Diagnóstico: a.diagnostico, "Código PAMI": a.codigoPami,
        "Cirugía o práctica": a.practica, Título: a.titulo, "Nota / observaciones": a.texto, "Palabras clave": a.etiquetas,
        Actualizada: fechaTexto(a.updatedAt),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Anotaciones");
      XLSX.writeFile(wb, "anotaciones_pami.xlsx");
    } catch (e) {
      notify.error("No se pudo armar el Excel: " + e.message);
    }
  };

  if (!uid) return <p className={s.tenue}>Iniciá sesión para ver tus anotaciones.</p>;

  return (
    <div className={s.wrap}>
      <div className={s.barra}>
        <p className={s.ayuda}>Tus ayudamemorias de PAMI: qué CIE-10 va con qué código para cada cirugía, y notas libres. Al cargar una OP o un material, tocás el código en &quot;⚡ Atajos&quot; y se completa solo. Se guardan en tu cuenta.</p>
        <div className={s.botones}>
          <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => setEditando({ ...VACIA, tipo: "codigo" })}>+ Código CIE-10 / PAMI</button>
          <button type="button" className={s.btn} onClick={() => setEditando({ ...VACIA, tipo: "nota" })}>+ Nota libre</button>
        </div>
      </div>

      {editando && <Formulario key={editando.id || editando.tipo} inicial={editando} onGuardar={guardar} onCancelar={() => setEditando(null)} />}

      <div className={s.buscarCaja}>
        <input type="search" className={`${s.input} ${s.buscador}`} value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por palabra clave, CIE-10, código PAMI o cirugía (ej: rodilla, K35, 109101)" aria-label="Buscar en mis anotaciones" />
        <div className={s.filtros}>
          <div className={s.seg} role="group" aria-label="Filtrar por tipo">
            {TIPOS.filter(([id]) => !["op", "material"].includes(id) || cuenta[id] > 0).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={tipo === id} onClick={() => setTipo(id)}>{label} <b>{cuenta[id]}</b></button>
            ))}
          </div>
          {visibles.length > 0 && <button type="button" className={`${s.btn} ${s.btnChico}`} onClick={descargar}>Descargar Excel</button>}
        </div>
        {etiquetasUsadas.length > 0 && (
          <div className={s.etiquetas} aria-label="Palabras clave más usadas">
            {etiquetasUsadas.map(({ t, n }) => (
              <button key={t} type="button" className={s.etiqueta} onClick={() => tocarEtiqueta(t)}>#{t} <small>{n}</small></button>
            ))}
          </div>
        )}
      </div>

      {error && <p className={s.vacio}>No se pudieron leer tus anotaciones.</p>}
      {!loaded && !error && <p className={s.tenue}>Cargando…</p>}
      {loaded && terms.length > 0 && <p className={s.tenue} role="status">{visibles.length} {visibles.length === 1 ? "resultado" : "resultados"}</p>}
      {loaded && !visibles.length && (
        <p className={s.vacio}>{todas.length ? "Ninguna anotación coincide con la búsqueda." : "Todavía no tenés anotaciones. Empezá con “+ Código CIE-10 / PAMI” o “+ Nota libre”."}</p>
      )}

      <ul className={s.lista}>
        {visibles.map((a) => (
          <li key={a.id} className={`${s.tarjeta} ${a.fijada ? s.fijada : ""}`}>
            {a.tipo === "op" || a.tipo === "material" ? (
              <>
                <p className={s.principal}><Resaltar texto={a.titulo} terms={terms} /></p>
                {a.descripcion && <p className={s.secundario}>Se pide: <Resaltar texto={a.descripcion} terms={terms} /></p>}
                {a.diagnostico && <p className={s.secundario}>Diagnóstico: <Resaltar texto={a.diagnostico} terms={terms} /></p>}
                {codigosDe(a).length > 0 && <p className={s.secundario}>Códigos: {codigosDe(a).map((c) => `${c.codigo}${Number(c.cantidad) > 1 ? ` x${c.cantidad}` : ""}`).join(", ")}</p>}
                {a.material && <p className={s.secundario}>Material: <Resaltar texto={a.material} terms={terms} /></p>}
                {a.medico && <p className={s.secundario}>Médico: {a.medico}</p>}
              </>
            ) : a.tipo === "codigo" ? (
              <>
                <div className={s.codigos}>
                  <Copiar etiqueta="CIE-10" valor={a.cie10} vacio="sin cargar" />
                  <span className={s.flecha} aria-hidden>→</span>
                  <Copiar etiqueta="PAMI" valor={a.codigoPami} vacio="sin cargar" />
                </div>
                {a.diagnostico && <p className={s.principal}><Resaltar texto={a.diagnostico} terms={terms} /></p>}
                {a.practica && <p className={s.secundario}>Cirugía / práctica: <Resaltar texto={a.practica} terms={terms} /></p>}
                {a.material && <p className={s.secundario}>Material: <Resaltar texto={a.material} terms={terms} /></p>}
                {a.medico && <p className={s.secundario}>Médico: {a.medico}</p>}
              </>
            ) : (
              a.titulo && <p className={s.principal}><Resaltar texto={a.titulo} terms={terms} /></p>
            )}
            {a.texto && <p className={s.texto}><Resaltar texto={a.texto} terms={terms} /></p>}
            <div className={s.pie}>
              <div className={s.etiquetasTarjeta}>
                <span className={a.tipo === "nota" ? s.tipoNota : s.tipoCodigo}>{NOMBRE_TIPO[a.tipo] || "Nota"}</span>
                {listaEtiquetas(a.etiquetas).map((t) => (
                  <button key={t} type="button" className={s.etiqueta} onClick={() => tocarEtiqueta(t)}>#<Resaltar texto={t} terms={terms} /></button>
                ))}
              </div>
              <div className={s.acciones}>
                <span className={s.fecha}>{fechaTexto(a.updatedAt)}</span>
                <button type="button" className={`${s.btn} ${s.btnChico}`} aria-pressed={!!a.fijada} onClick={() => correr(() => fijarAnotacion(uid, a.id, !a.fijada))}>{a.fijada ? "Desfijar" : "Fijar arriba"}</button>
                <button type="button" className={`${s.btn} ${s.btnChico}`} onClick={() => { setEditando({ ...VACIA, ...a }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button>
                <button type="button" className={`${s.btn} ${s.btnChico} ${s.btnPeligro}`} onClick={() => confirm("¿Eliminar esta anotación? No se puede deshacer.") && correr(() => borrarAnotacion(uid, a.id), "Anotación eliminada.")}>Eliminar</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
