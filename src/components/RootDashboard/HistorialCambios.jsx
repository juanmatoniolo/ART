"use client";
// Historial de cambios de toda la base (solo SUPERROOT). Lo graba lib/auditoria.js en
// `auditoria_cambios`: quién, cuándo (hora del servidor), desde qué pantalla y, campo por campo,
// el valor de antes y el de después.
import { useEffect, useMemo, useState } from "react";
import { ref, query, orderByKey, limitToLast, onValue } from "firebase/database";
import { History, Search, ChevronDown, Filter, RotateCcw, User, Monitor } from "lucide-react";
import { db } from "@/lib/firebase";
import { DATA_NODES } from "@/lib/permissions";
import { roleLabel } from "@/lib/roles";
import { normalizarFecha } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";
import st from "./HistorialCambios.module.css";

const PASO = 300;

const ACCIONES = {
  editar: { label: "Editó", cls: "editar" },
  reemplazar: { label: "Guardó", cls: "editar" },
  alta: { label: "Creó", cls: "alta" },
  borrar: { label: "Borró", cls: "borrar" },
  transaccion: { label: "Numeró", cls: "editar" },
  entrar_como: { label: "Entró como", cls: "borrar" },
};

const SECCIONES_EXTRA = {
  usuarios: "Usuarios del sistema",
  "historias-clinicas": "Historias clínicas (piso)",
};

const seccionDe = (ruta) => {
  const raiz = String(ruta || "").split("/")[0];
  return { raiz, label: DATA_NODES[raiz]?.label || SECCIONES_EXTRA[raiz] || raiz || "—" };
};

// Nodos donde el registro está un nivel más abajo (PAMI/pacientes/{dni}, OS/pacientes/{dni}, ...)
const ANIDADOS = new Set(["PAMI", "OS", "Facturacion", "ART-MAILS", "laboratorios", "medydescartables", "facturacionOS"]);

/** "pacientes/-Nx/trabajador/apellido" -> registro "pacientes/-Nx", campo "trabajador › apellido" */
function partesRuta(ruta) {
  const seg = String(ruta || "").split("/").filter(Boolean);
  const n = Math.min(seg.length, ANIDADOS.has(seg[0]) ? 3 : 2);
  return { registro: seg.slice(0, n).join("/"), campo: seg.slice(n).join(" › ") || "(registro completo)" };
}

const fmtDia = (ts) => new Date(ts).toLocaleDateString("es-AR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const fmtHora = (ts) => new Date(ts).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const inicioDia = (iso) => (iso ? new Date(`${iso}T00:00:00`).getTime() : null);
const finDia = (iso) => (iso ? new Date(`${iso}T23:59:59.999`).getTime() : null);

export default function HistorialCambios() {
  const [limite, setLimite] = useState(PASO);
  const [datos, setDatos] = useState({ lista: [], cargando: true, error: null });
  const [q, setQ] = useState("");
  const [usuario, setUsuario] = useState("");
  const [seccion, setSeccion] = useState("");
  const [accion, setAccion] = useState("");
  const [registro, setRegistro] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [abierto, setAbierto] = useState(null);

  useEffect(() => {
    const unsub = onValue(
      query(ref(db, "auditoria_cambios"), orderByKey(), limitToLast(limite)),
      (snap) => {
        const lista = [];
        snap.forEach((c) => { lista.push({ id: c.key, ...c.val() }); });
        lista.reverse(); // más nuevos primero
        setDatos({ lista, cargando: false, error: null });
      },
      (err) => setDatos({ lista: [], cargando: false, error: err?.message || String(err) })
    );
    return () => unsub();
  }, [limite]);

  const usuarios = useMemo(() => {
    const m = new Map();
    for (const e of datos.lista) if (!m.has(e.uid)) m.set(e.uid, e.usuario || e.uid);
    return [...m.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }, [datos.lista]);

  const secciones = useMemo(() => {
    const m = new Map();
    for (const e of datos.lista) { const s = seccionDe(e.ruta); m.set(s.raiz, s.label); }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [datos.lista]);

  const filtrados = useMemo(() => {
    const t = q.trim().toLowerCase();
    const d0 = inicioDia(normalizarFecha(desde)), d1 = finDia(normalizarFecha(hasta));
    return datos.lista.filter((e) => {
      const ts = e.ts || e.tsCliente || 0;
      if (usuario && e.uid !== usuario) return false;
      if (seccion && seccionDe(e.ruta).raiz !== seccion) return false;
      if (accion && e.accion !== accion) return false;
      if (registro && !(e.ruta === registro || String(e.ruta).startsWith(`${registro}/`) || (e.cambios || []).some((c) => String(c.ruta).startsWith(`${registro}/`) || c.ruta === registro))) return false;
      if (d0 && ts < d0) return false;
      if (d1 && ts > d1) return false;
      if (t) {
        const blob = `${e.usuario} ${e.email} ${e.ruta} ${e.pantalla} ${(e.cambios || []).map((c) => `${c.ruta} ${c.antes ?? ""} ${c.despues ?? ""}`).join(" ")}`.toLowerCase();
        if (!t.split(/\s+/).every((w) => blob.includes(w))) return false;
      }
      return true;
    });
  }, [datos.lista, q, usuario, seccion, accion, registro, desde, hasta]);

  // Agrupado por día
  const grupos = useMemo(() => {
    const out = [];
    for (const e of filtrados) {
      const ts = e.ts || e.tsCliente || 0;
      const dia = new Date(ts).toDateString();
      if (!out.length || out[out.length - 1].dia !== dia) out.push({ dia, ts, items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }, [filtrados]);

  const hayFiltros = q || usuario || seccion || accion || registro || desde || hasta;
  const limpiar = () => { setQ(""); setUsuario(""); setSeccion(""); setAccion(""); setRegistro(""); setDesde(""); setHasta(""); };
  const masViejo = datos.lista[datos.lista.length - 1];

  return (
    <section className={st.wrap}>
      <header className={st.head}>
        <div>
          <h2 className={st.title}><History size={20} aria-hidden /> Historial de cambios</h2>
          <p className={st.muted}>
            Cada dato que se crea, modifica o borra en el sistema: quién, cuándo, desde qué pantalla y el valor de antes y de después.
            Solo lo ve SUPERROOT y no se puede editar ni borrar.
          </p>
        </div>
      </header>

      <div className={st.filtros}>
        <label className={`${st.campo} ${st.busqueda}`}>
          <span><Search size={14} aria-hidden /> Buscar</span>
          <input className={st.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Apellido, DNI, HC, valor, pantalla…" />
        </label>
        <label className={st.campo}>
          <span><User size={14} aria-hidden /> Usuario</span>
          <select className={st.input} value={usuario} onChange={(e) => setUsuario(e.target.value)}>
            <option value="">Todos</option>
            {usuarios.map(([uid, n]) => <option key={uid} value={uid}>{n}</option>)}
          </select>
        </label>
        <label className={st.campo}>
          <span><Filter size={14} aria-hidden /> Sección</span>
          <select className={st.input} value={seccion} onChange={(e) => setSeccion(e.target.value)}>
            <option value="">Todas</option>
            {secciones.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={st.campo}>
          <span>Acción</span>
          <select className={st.input} value={accion} onChange={(e) => setAccion(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(ACCIONES).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
          </select>
        </label>
        <div className={st.campo}>
          <span>Desde</span>
          <FechaInput inputClassName={st.input} mostrarEdad={false} value={desde} onChange={setDesde} />
        </div>
        <div className={st.campo}>
          <span>Hasta</span>
          <FechaInput inputClassName={st.input} mostrarEdad={false} value={hasta} onChange={setHasta} />
        </div>
      </div>

      {registro && (
        <div className={st.registroActivo}>
          Mostrando solo el registro <code>{registro}</code>
          <button type="button" className={st.btnChico} onClick={() => setRegistro("")}>Quitar</button>
        </div>
      )}

      <div className={st.resumen}>
        <span>{filtrados.length} de {datos.lista.length} cambios cargados{masViejo ? ` (desde el ${new Date(masViejo.ts || masViejo.tsCliente).toLocaleDateString("es-AR")})` : ""}</span>
        {hayFiltros && <button type="button" className={st.btnChico} onClick={limpiar}><RotateCcw size={14} aria-hidden /> Limpiar filtros</button>}
      </div>

      {datos.error && <div className={st.error}>No se pudo leer el historial: {datos.error}. Si recién se agregó esta función, falta publicar las reglas de la base.</div>}
      {datos.cargando && <div className={st.muted}>Cargando…</div>}
      {!datos.cargando && !datos.error && !filtrados.length && (
        <div className={st.vacio}>{datos.lista.length ? "Ningún cambio coincide con los filtros." : "Todavía no hay cambios registrados."}</div>
      )}

      {grupos.map((g) => (
        <div key={g.dia} className={st.grupo}>
          <h3 className={st.dia}>{fmtDia(g.ts)}</h3>
          <ul className={st.lista}>
            {g.items.map((e) => {
              const ts = e.ts || e.tsCliente || 0;
              const a = ACCIONES[e.accion] || { label: e.accion, cls: "editar" };
              const s = seccionDe(e.ruta);
              const { registro: reg } = partesRuta(e.ruta);
              const abiertoEste = abierto === e.id;
              return (
                <li key={e.id} className={st.item}>
                  <button type="button" className={st.fila} onClick={() => setAbierto(abiertoEste ? null : e.id)} aria-expanded={abiertoEste}>
                    <span className={st.hora}>{fmtHora(ts)}</span>
                    <span className={st.quien}>
                      <strong>{e.usuario || "—"}</strong>
                      {e.roles?.length ? <small>{[].concat(e.roles).map(roleLabel).join(", ")}</small> : null}
                      {e.impersonadoPor && <small className={st.alerta}>(SUPERROOT {e.impersonadoPor} entró como este usuario)</small>}
                    </span>
                    <span className={`${st.accion} ${st[a.cls]}`}>{a.label}</span>
                    <span className={st.que}>
                      <strong>{s.label}</strong>
                      <small>{reg}</small>
                    </span>
                    <span className={st.campos}>{e.totalCampos || e.cambios?.length || 0} {(e.totalCampos || 0) === 1 ? "campo" : "campos"}</span>
                    <ChevronDown size={16} className={`${st.chev} ${abiertoEste ? st.chevAbierto : ""}`} aria-hidden />
                  </button>

                  {abiertoEste && (
                    <div className={st.detalle}>
                      <div className={st.meta}>
                        <span><Monitor size={14} aria-hidden /> Pantalla: <code>{e.pantalla || "—"}</code></span>
                        <span>Fecha y hora: {new Date(ts).toLocaleString("es-AR")}</span>
                        {e.email && <span>Correo: {e.email}</span>}
                        <span>Origen: {e.origen === "servidor" ? "servidor (API)" : e.origen === "rest" ? "navegador (REST)" : "navegador"}</span>
                        <button type="button" className={st.btnChico} onClick={() => setRegistro(reg)}>Ver todo el historial de este registro</button>
                      </div>
                      <div className={`${st.tablaWrap} rt-wrap`}>
                        <table className={`${st.tabla} rt-stack`}>
                          <thead><tr><th>Campo</th><th>Antes</th><th>Después</th></tr></thead>
                          <tbody>
                            {(e.cambios || []).map((c, i) => {
                              const { campo } = partesRuta(c.ruta);
                              return (
                                <tr key={i}>
                                  <td className="rt-title" title={c.ruta}>{campo}</td>
                                  <td data-label="Antes" className={st.antes}>{c.antes ?? <em>vacío</em>}</td>
                                  <td data-label="Después" className={st.despues}>{c.despues ?? <em>vacío</em>}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {e.totalCampos > (e.cambios?.length || 0) && (
                        <p className={st.muted}>Se muestran {e.cambios.length} de {e.totalCampos} campos.</p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {datos.lista.length >= limite && (
        <button type="button" className={st.btnMas} onClick={() => setLimite((n) => n + PASO)}>Cargar cambios anteriores</button>
      )}
    </section>
  );
}
