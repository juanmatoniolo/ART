"use client";
// Historial de movimientos de camas (`movimientos-camas`): ingresos, egresos, traslados
// (piso <-> UTI), cambios de estado y de HC. Muestra los últimos 30; "Cargar más" suma 30.
// Filtros: fechas (consulta por `at`), tipo y búsqueda por nombre, DNI o HC (en el navegador).
import { useEffect, useMemo, useState } from "react";
import { ref, query, orderByChild, startAt, endAt, limitToLast, onValue, update } from "firebase/database";
import { Trash2 } from "lucide-react";
import { db } from "@/lib/firebase";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { MOV_PATH, TIPOS_MOV, siglaCobertura, asignarHC } from "@/lib/ingresoUnico";
import s from "./admision.module.css";

const PASO = 30;
const fecha = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : "-");
const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const tsDia = (iso, finDelDia) => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return finDelDia ? new Date(y, m - 1, d, 23, 59, 59, 999).getTime() : new Date(y, m - 1, d).getTime();
};
const TIPO_TXT = { PISO: "Piso", UTI: "UTI", AMBULATORIO: "Ambulatorio" };
const COLOR = { ingreso: "#22c55e", egreso: "#ef4444", traslado: "#3b82f6", estado: "#f59e0b", hc: "#a78bfa", datos: "#14b8a6" };

/**
 * @param {Array} camas camas del croquis (para actualizar la HC si el paciente sigue internado)
 * @param {boolean} puedeOcupar puede asignar HC
 * @param {boolean} puedeBorrar solo SUPERROOT: borra movimientos (datos de prueba)
 * @param {string} quien usuario para auditoría
 */
export default function Movimientos({ camas = [], puedeOcupar = false, puedeBorrar = false, quien = "sistema" }) {
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [tipo, setTipo] = useState("");
  const [q, setQ] = useState("");
  const [limite, setLimite] = useState(PASO);
  const [res, setRes] = useState({ key: "", items: [], error: null });

  // Con búsqueda por texto se trae todo el rango de fechas y se filtra acá.
  const buscaTexto = q.trim().length >= 2;
  const clave = JSON.stringify([desde, hasta, buscaTexto ? "todo" : limite]);

  useEffect(() => {
    const filtros = [orderByChild("at")];
    const a = tsDia(desde, false);
    const b = tsDia(hasta, true);
    if (a) filtros.push(startAt(a));
    if (b) filtros.push(endAt(b));
    if (!buscaTexto) filtros.push(limitToLast(limite));
    return onValue(
      query(ref(db, MOV_PATH), ...filtros),
      (snap) => {
        const items = Object.entries(snap.val() || {}).map(([id, v]) => ({ id, ...v }));
        items.sort((x, y) => (y.at || 0) - (x.at || 0));
        setRes({ key: clave, items, error: null });
      },
      (error) => setRes({ key: clave, items: [], error })
    );
  }, [desde, hasta, limite, buscaTexto, clave]);

  const cargando = res.key !== clave;
  const filtrados = useMemo(() => {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    return res.items.filter((m) => {
      if (tipo && m.tipo !== tipo) return false;
      if (!buscaTexto) return true;
      const txt = norm(`${m.paciente?.nombre} ${m.paciente?.dni} ${m.paciente?.documento} ${m.paciente?.hc} ${m.cama} ${m.hacia}`);
      return terms.every((t) => txt.includes(t));
    });
  }, [res.items, tipo, q, buscaTexto]);
  const visibles = buscaTexto ? filtrados.slice(0, limite) : filtrados;
  const hayMas = buscaTexto ? filtrados.length > limite : res.items.length >= limite;

  const ponerHC = singleFlight("mov-hc", async (m) => {
    const numero = window.prompt(`Número de HC para ${m.paciente?.nombre || "el paciente"}:`, m.paciente?.hc || "");
    if (!numero || !numero.trim()) return;
    const internado = camas.find((c) => c.estado === "ocupada" && m.paciente?.ingresoId && c.paciente?.ingresoId === m.paciente.ingresoId);
    try {
      const n = await asignarHC({ paciente: m.paciente, hc: numero, usuario: quien, camaId: internado?.id || null, cama: m.hacia || m.cama || "", tipoHC: m.haciaTipo || m.sectorTipo });
      notify.success(`HC ${n} asignada.`);
    } catch (e) {
      notify.error("No se pudo asignar la HC: " + (e.message || e));
    }
  });

  // Solo SUPERROOT. Borra registros del historial (no toca camas, pacientes ni ingresos).
  const borrar = singleFlight("mov-borrar", async (lista) => {
    if (!lista.length) return;
    const texto = lista.length === 1
      ? `¿Borrar este movimiento (${TIPOS_MOV.find((t) => t.id === lista[0].tipo)?.label || lista[0].tipo} de ${lista[0].paciente?.nombre || "sin paciente"})?`
      : `¿Borrar los ${lista.length} movimientos que se ven en la lista? No se puede deshacer.`;
    if (!window.confirm(texto)) return;
    try {
      await update(ref(db, MOV_PATH), Object.fromEntries(lista.map((m) => [m.id, null])));
      notify.success(lista.length === 1 ? "Movimiento borrado." : `${lista.length} movimientos borrados.`);
    } catch (e) {
      notify.error("No se pudo borrar: " + (e.message || e));
    }
  });

  const limpiar = () => { setDesde(""); setHasta(""); setTipo(""); setQ(""); setLimite(PASO); };

  return (
    <div className={s.section}>
      <div className={`${s.card} ${s.grid}`}>
        <label className={s.field}>
          Desde
          <input className={s.input} type="date" value={desde} onChange={(e) => { setDesde(e.target.value); setLimite(PASO); }} />
        </label>
        <label className={s.field}>
          Hasta
          <input className={s.input} type="date" value={hasta} onChange={(e) => { setHasta(e.target.value); setLimite(PASO); }} />
        </label>
        <label className={s.field}>
          Tipo
          <select className={s.select} value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="">Todos</option>
            {TIPOS_MOV.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label className={s.field}>
          Buscar
          <input className={s.input} value={q} placeholder="Apellido, nombre, DNI o HC" onChange={(e) => { setQ(e.target.value); setLimite(PASO); }} />
        </label>
        <div className={s.field}>
          &nbsp;
          <button type="button" className={s.btn} onClick={limpiar}>Limpiar filtros</button>
        </div>
      </div>

      {res.error ? (
        <div className={s.card}>No se pudieron leer los movimientos: {String(res.error.message || res.error)}</div>
      ) : cargando && res.items.length === 0 ? (
        <div className={s.empty}>Cargando movimientos...</div>
      ) : (
        <>
          <div className={s.muted}>
            {visibles.length === 0 ? "Sin movimientos." : `Se muestran ${visibles.length} movimiento(s)${desde || hasta ? " del período elegido" : buscaTexto ? "" : " (los más recientes)"}.`}
            {tipo && !buscaTexto && " El filtro de tipo se aplica sobre los cargados: tocá Cargar más para ver más."}
          </div>
          <ul className={s.hist}>
            {visibles.map((m) => {
              const sigla = siglaCobertura(m.paciente);
              const cambioTipo = m.tipo === "traslado" && m.sectorTipo && m.haciaTipo && m.sectorTipo !== m.haciaTipo;
              return (
                <li key={m.id} style={{ borderLeftColor: COLOR[m.tipo] || undefined }}>
                  <div className={s.item}>
                    <span>
                      <b style={{ color: COLOR[m.tipo] }}>{TIPOS_MOV.find((t) => t.id === m.tipo)?.label || m.tipo}</b>
                      {cambioTipo && <span className={s.tag} style={{ marginLeft: 6 }}>{TIPO_TXT[m.sectorTipo]} → {TIPO_TXT[m.haciaTipo]}</span>}
                      {" · "}
                      {m.paciente?.nombre ? (
                        <>
                          {sigla && <span className={s.cobTag} data-cob={sigla}>{sigla}</span>} <b>{m.paciente.nombre}</b>
                          {m.paciente.dni ? ` · DNI ${m.paciente.dni}` : m.paciente.documento ? ` · ${m.paciente.documento}` : ""}
                          {m.paciente.hc ? ` · HC ${m.paciente.hc}` : ""}
                        </>
                      ) : (
                        <span className={s.muted}>Sin paciente</span>
                      )}
                    </span>
                    <span className={s.row}>
                      {puedeOcupar && m.tipo === "ingreso" && m.paciente?.ingresoId && (
                        <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => ponerHC(m)}>{m.paciente.hc ? "Cambiar HC" : "Asignar HC"}</button>
                      )}
                      {puedeBorrar && (
                        <button type="button" className={`${s.btn} ${s.btnSm} ${s.btnDanger}`} onClick={() => borrar([m])} aria-label="Borrar movimiento" title="Borrar movimiento">
                          <Trash2 size={14} aria-hidden />
                        </button>
                      )}
                    </span>
                  </div>
                  <div className={s.muted}>
                    {fecha(m.at)} · {m.cama || TIPO_TXT[m.sectorTipo] || "-"}
                    {m.tipo === "traslado" && m.hacia ? ` → ${m.hacia}` : ""}
                    {m.tipo === "estado" && m.estado ? ` → ${m.estado}` : ""}
                    {m.detalle && m.tipo !== "estado" ? ` · ${m.detalle}` : ""}
                    {` · ${m.por || "-"}`}
                  </div>
                </li>
              );
            })}
          </ul>
          {puedeBorrar && visibles.length > 1 && (
            <button type="button" className={`${s.btn} ${s.btnDanger}`} onClick={() => borrar(visibles)}>
              Borrar los {visibles.length} movimientos mostrados
            </button>
          )}
          {hayMas && (
            <button type="button" className={s.btn} onClick={() => setLimite((n) => n + PASO)} disabled={cargando}>
              {cargando ? "Cargando..." : `Cargar ${PASO} más`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
