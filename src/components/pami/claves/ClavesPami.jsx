"use client";
// "Mis claves" de PAMI (usuarios, contraseñas y links de sistemas externos).
// Lo usan admin/pami y administrador/pami. Nodo PAMI/claves.
//
// Las claves NO se pasan a mayúsculas (ni al mostrar ni al guardar): una contraseña o un link
// cambian si se cambian las mayúsculas. Por eso este componente tiene su propio CSS y no usa
// .input/.rowName de presupuesto.module.css, que fuerzan mayúsculas en todo PAMI.
import { useMemo, useState } from "react";
import { Copy, Check, Eye, EyeOff, ExternalLink, Pencil, Trash2, Plus, Search } from "lucide-react";
import { notify } from "@/lib/notify";
import { matchesAllTerms } from "@/app/farmacia/utils/farmacia";
import s from "./claves.module.css";

const VACIO = { nombre: "", usuario: "", password: "", link: "", notas: "" };

function normalizeUrl(url) {
  const u = String(url || "").trim();
  if (!u) return "";
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

/** Texto corto del link para mostrar (sin https:// ni barra final). */
const linkCorto = (url) => String(url || "").trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    // Respaldo para navegadores sin permiso de portapapeles
    try {
      const ta = document.createElement("textarea");
      ta.value = texto;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function Campo({ etiqueta, valor, copiadoId, idCampo, onCopiar, oculto, onToggle, mostrado, href }) {
  const vacio = !valor;
  const copiado = copiadoId === idCampo;
  return (
    <div className={s.campo}>
      <span className={s.etiqueta}>{etiqueta}</span>
      <div className={s.valorFila}>
        {vacio ? (
          <span className={s.vacio}>Sin cargar</span>
        ) : href ? (
          <a className={`${s.valor} ${s.link}`} href={href} target="_blank" rel="noopener noreferrer" title={valor}>
            {linkCorto(valor)}
          </a>
        ) : (
          <span className={s.valor} title={oculto && !mostrado ? "" : valor}>
            {oculto && !mostrado ? "•".repeat(Math.min(valor.length, 12)) : valor}
          </span>
        )}
        {!vacio && (
          <div className={s.botones}>
            {oculto && (
              <button type="button" className={s.icono} onClick={onToggle} title={mostrado ? "Ocultar" : "Mostrar"} aria-label={mostrado ? "Ocultar contraseña" : "Mostrar contraseña"}>
                {mostrado ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            )}
            {href && (
              <a className={s.icono} href={href} target="_blank" rel="noopener noreferrer" title="Abrir en otra pestaña" aria-label="Abrir link">
                <ExternalLink size={16} />
              </a>
            )}
            <button
              type="button"
              className={`${s.copiar} ${copiado ? s.copiado : ""}`}
              onClick={() => onCopiar(valor, idCampo)}
              title={`Copiar ${etiqueta.toLowerCase()}`}
            >
              {copiado ? <Check size={15} /> : <Copy size={15} />}
              {copiado ? "Copiado" : "Copiar"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ClavesPami({ claves, onSave, onDelete }) {
  const [q, setQ] = useState("");
  const [form, setForm] = useState(VACIO);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [showFormPass, setShowFormPass] = useState(false);
  const [mostradas, setMostradas] = useState({});
  const [copiadoId, setCopiadoId] = useState(null);

  const onCopiar = async (texto, idCampo) => {
    if (await copiar(texto)) {
      setCopiadoId(idCampo);
      setTimeout(() => setCopiadoId((c) => (c === idCampo ? null : c)), 2000);
    } else {
      notify.error("No se pudo copiar. Seleccioná el texto y copialo a mano.");
    }
  };

  const reset = () => {
    setForm(VACIO);
    setEditingId(null);
    setShowForm(false);
    setShowFormPass(false);
  };

  const editar = (c) => {
    setForm({ nombre: c.nombre || "", usuario: c.usuario || "", password: c.password || "", link: c.link || "", notas: c.notas || "" });
    setEditingId(c.id);
    setShowForm(true);
    setShowFormPass(false);
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (!form.nombre.trim()) {
      notify.warning("El nombre es obligatorio (ej: CUP GUERRICO).");
      return;
    }
    // Solo se recortan espacios: nunca se cambian mayúsculas/minúsculas
    const limpio = {
      nombre: form.nombre.trim(),
      usuario: form.usuario.trim(),
      password: form.password,
      link: form.link.trim(),
      notas: form.notas.trim(),
    };
    await onSave({ ...limpio, id: editingId });
    reset();
  };

  const filtradas = useMemo(() => {
    const query = q.trim();
    const lista = query
      ? claves.filter((c) => matchesAllTerms(`${c.nombre || ""} ${c.usuario || ""} ${c.link || ""} ${c.notas || ""}`, query))
      : claves;
    return [...lista].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [claves, q]);

  return (
    <section className={s.card}>
      <div className={s.cabecera}>
        <div className={s.tituloBloque}>
          <h3 className={s.titulo}>🔐 Mis claves</h3>
          <p className={s.subtitulo}>Usuarios, contraseñas y links de los sistemas. Tocá &quot;Copiar&quot; y pegalo donde lo necesites.</p>
        </div>
        <div className={s.acciones}>
          <label className={s.buscar}>
            <Search size={15} aria-hidden />
            <input type="search" placeholder="Buscar sistema, usuario o link…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <button type="button" className={`${s.btn} ${s.btnPrimario}`} onClick={() => { reset(); setShowForm(true); }}>
            <Plus size={15} aria-hidden /> Nueva clave
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={enviar} className={s.form} autoComplete="off">
          <div className={`${s.ancho} ${s.formTitulo}`}>
            <strong>{editingId ? "Editar clave" : "Nueva clave"}</strong>
            <span>Se guarda tal cual lo escribís: respeta mayúsculas y minúsculas.</span>
          </div>
          <label className={s.campoForm}>
            <span>Nombre del sistema</span>
            <input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: CUP GUERRICO" autoFocus />
          </label>
          <label className={s.campoForm}>
            <span>Usuario</span>
            <input value={form.usuario} onChange={(e) => setForm({ ...form, usuario: e.target.value })} autoComplete="off" spellCheck={false} />
          </label>
          <label className={s.campoForm}>
            <span>Contraseña</span>
            <div className={s.passWrap}>
              <input
                type={showFormPass ? "text" : "password"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="new-password"
                spellCheck={false}
              />
              <button type="button" className={s.icono} onClick={() => setShowFormPass((v) => !v)} aria-label={showFormPass ? "Ocultar contraseña" : "Mostrar contraseña"}>
                {showFormPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          <label className={s.campoForm}>
            <span>Link</span>
            <input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="https://..." spellCheck={false} />
          </label>
          <label className={`${s.campoForm} ${s.ancho}`}>
            <span>Notas (opcional)</span>
            <input value={form.notas} onChange={(e) => setForm({ ...form, notas: e.target.value })} />
          </label>
          <div className={`${s.ancho} ${s.accionesForm}`}>
            <button type="submit" className={`${s.btn} ${s.btnPrimario}`}>{editingId ? "Guardar cambios" : "Agregar"}</button>
            <button type="button" className={s.btn} onClick={reset}>Cancelar</button>
          </div>
        </form>
      )}

      <p className={s.contador}>
        {filtradas.length} {filtradas.length === 1 ? "clave guardada" : "claves guardadas"}.
      </p>

      {filtradas.length === 0 ? (
        <div className={s.vacioLista}>{q.trim() ? "Ninguna clave coincide con la búsqueda." : "No hay claves guardadas todavía."}</div>
      ) : (
        <ul className={s.lista}>
          {filtradas.map((c) => {
            const href = normalizeUrl(c.link);
            return (
              <li key={c.id} className={s.item}>
                <div className={s.itemCabecera}>
                  <span className={s.inicial} aria-hidden>{String(c.nombre || "?").trim().charAt(0).toUpperCase()}</span>
                  <div className={s.nombreBloque}>
                    <strong className={s.nombre}>{c.nombre}</strong>
                    {href && (
                      <a className={s.abrir} href={href} target="_blank" rel="noopener noreferrer">
                        {linkCorto(c.link)} <ExternalLink size={13} aria-hidden />
                      </a>
                    )}
                  </div>
                  <div className={s.botones}>
                    <button type="button" className={s.btnChico} onClick={() => editar(c)} title="Editar"><Pencil size={14} aria-hidden /> Editar</button>
                    <button type="button" className={`${s.btnChico} ${s.peligro}`} onClick={() => onDelete(c)} aria-label={`Eliminar ${c.nombre}`} title="Eliminar">
                      <Trash2 size={14} aria-hidden />
                    </button>
                  </div>
                </div>
                <div className={s.campos}>
                  <Campo etiqueta="Usuario" valor={c.usuario} idCampo={`${c.id}:u`} copiadoId={copiadoId} onCopiar={onCopiar} />
                  <Campo
                    etiqueta="Contraseña"
                    valor={c.password}
                    idCampo={`${c.id}:p`}
                    copiadoId={copiadoId}
                    onCopiar={onCopiar}
                    oculto
                    mostrado={Boolean(mostradas[c.id])}
                    onToggle={() => setMostradas((m) => ({ ...m, [c.id]: !m[c.id] }))}
                  />
                  <Campo etiqueta="Link" valor={c.link} idCampo={`${c.id}:l`} copiadoId={copiadoId} onCopiar={onCopiar} href={href} />
                </div>
                {c.notas && <p className={s.notas}>📝 {c.notas}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
