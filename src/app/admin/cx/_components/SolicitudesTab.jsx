"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { coberturasPermitidas } from "@/lib/coberturaRol";
import { cerrarCirugiaPami, reabrirCirugiaPami } from "@/lib/pami/cirugias";
import { ref, remove } from "firebase/database";
import { db } from "@/lib/firebase";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { canUse } from "@/lib/roles";
import { notify } from "@/lib/notify";
import { imprimirCirugiaPami, imprimirCX, marcarRealizada, payloadDeCirugia, payloadDeSolicitud } from "@/lib/cxRegistros";
import { fmtDate, fmtDateTime, generateSafeFilename, getDoctor } from "../_utils/helpers";
import { ModalRealizacion } from "./Modales";
import styles from "../cx-common.module.css";
import s from "./solicitudes.module.css";

const ESTADOS = {
  pendiente: { label: "Pendiente", clase: "estadoPendiente" },
  programada: { label: "Programada", clase: "estadoProgramada" },
  atendida: { label: "Atendida", clase: "estadoAtendida" },
  realizada: { label: "Realizada", clase: "estadoAtendida" },
  cancelada: { label: "Cancelada", clase: "estadoCancelada" },
};

const FILTROS = [
  { id: "todas", label: "Todas", estados: null },
  { id: "pendientes", label: "Pendientes", estados: ["pendiente", "programada"] },
  { id: "atendidas", label: "Atendidas", estados: ["atendida"] },
  { id: "realizadas", label: "Realizadas", estados: ["realizada"] },
];

const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Solicitud del formulario público o cirugía guardada -> misma forma de fila
function filaSolicitud(id, v) {
  return {
    tipo: "solicitud", id, orig: { id, ...v },
    apellido: v.apellido, nombre: v.nombre, dni: v.dni, telefono: v.telefono,
    familiar: { nombre: v.familiarNombre, parentezco: v.familiarParentezco, telefono: v.familiarTelefono },
    localidad: v.localidad, provincia: v.provincia,
    cargada: Number(v.fechaSolicitud) || 0,
    estado: v.realizada ? "realizada" : v.atendida || v.estado === "Atendida" ? "atendida" : "pendiente",
  };
}

function filaCirugia(id, v) {
  const pd = v.pacienteDatos || {};
  return {
    tipo: "cirugia", id, orig: { id, ...v },
    apellido: pd.apellido, nombre: pd.nombre, dni: pd.dni, telefono: pd.telefono,
    familiar: pd.familiar || {}, localidad: pd.localidad, provincia: pd.provincia,
    cargada: Number(v.createdAt) || 0,
    estado: v.realizada ? "realizada" : "programada",
  };
}

// Cirugía cargada desde PAMI (PAMI/pacientes/{dni}/cirugias/{id}); se edita en Cirugía PAMI.
function filaPami(dni, p, id, v) {
  const fam = p.familiar || {};
  return {
    tipo: "pami", id, dniKey: dni, orig: { id, ...v },
    apellido: p.apellido, nombre: p.nombre, dni: p.dni || dni, telefono: p.telefono,
    familiar: { nombre: fam.nombre, parentezco: fam.parentezco || fam.parentesco, telefono: fam.telefono },
    localidad: p.localidad, provincia: p.provincia,
    cargada: Number(v.createdAt) || 0,
    estado: v.estado === "realizada" ? "realizada" : v.estado === "cancelada" ? "cancelada" : "programada",
    cirugiaTexto: v.procedimiento || v.diagnostico || "",
    medico: v.grupoMedico?.cirujano || "",
    fecha: v.fechaCirugia || "",
    por: v.createdBy || "",
  };
}

/**
 * Cirugías guardadas + solicitudes del formulario público, en vivo.
 * Cada usuario ve y maneja las cirugías que cargó; ROOT y SUPERROOT, todas.
 * conSolicitudes: muestra también las solicitudes públicas (solo panel ROOT).
 */
export default function SolicitudesTab({ conSolicitudes = true, onCargarSolicitud, onEditarCirugia }) {
  const { usuario } = useSession();
  const veTodas = canUse(usuario?.roles || [], ["ADM"]);
  const cirugias = useLiveNode("cirugias");
  const solicitudes = useLiveNode(conSolicitudes ? "solicitudes-cirugia" : null);
  // Las cirugías cargadas en PAMI > Cirugía se ven acá solo si el rol ve pacientes PAMI.
  const vePami = coberturasPermitidas(usuario?.roles || []).includes("PAMI");
  const pami = useLiveNode(vePami ? "PAMI/pacientes" : null);
  const router = useRouter();
  const pathname = usePathname() || "";
  const basePanel = pathname.startsWith("/administrador") ? "/administrador" : "/admin";

  const [filtro, setFiltro] = useState("todas");
  const [soloMias, setSoloMias] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [aRealizar, setARealizar] = useState(null);
  const [aVer, setAVer] = useState(null);
  const [ocupado, setOcupado] = useState("");

  const filas = useMemo(() => {
    const lista = [];
    for (const [id, v] of Object.entries(cirugias.data || {})) {
      if (!v) continue;
      const mia = Boolean(usuario?.uid) && v.creadoPor?.uid === usuario.uid;
      if (mia || (veTodas && !soloMias)) lista.push(filaCirugia(id, v));
    }
    if (vePami && (veTodas && !soloMias)) {
      for (const [dni, p] of Object.entries(pami.data || {})) {
        for (const [id, v] of Object.entries(p?.cirugias || {})) if (v) lista.push(filaPami(dni, p, id, v));
      }
    }
    if (conSolicitudes && !soloMias) {
      for (const [id, v] of Object.entries(solicitudes.data || {})) if (v) lista.push(filaSolicitud(id, v));
    }
    return lista.sort((a, b) => b.cargada - a.cargada);
  }, [cirugias.data, solicitudes.data, pami.data, vePami, conSolicitudes, soloMias, veTodas, usuario?.uid]);

  const contar = (f) => (f.estados ? filas.filter((x) => f.estados.includes(x.estado)).length : filas.length);
  const estados = FILTROS.find((f) => f.id === filtro).estados;
  const palabras = sinTildes(busqueda).split(/\s+/).filter(Boolean);
  const visibles = filas.filter((f) => {
    if (estados && !estados.includes(f.estado)) return false;
    const texto = sinTildes(`${f.apellido} ${f.nombre} ${f.dni} ${String(f.dni || "").replace(/\D/g, "")} ${f.orig.formulario?.cx || ""} ${f.cirugiaTexto || ""} ${f.tipo === "pami" ? "pami" : ""}`);
    return palabras.every((p) => texto.includes(p));
  });

  const imprimir = async (f, type) => {
    if (ocupado) return;
    setOcupado(`${f.id}-${type}`);
    try {
      const base = generateSafeFilename(`${f.apellido || ""} ${f.nombre || ""}`.trim() || "Paciente");
      if (f.tipo === "pami") await imprimirCirugiaPami(f.orig.ingresosId, type, `CX_PAMI_${base}-${type}.pdf`);
      else await imprimirCX(f.tipo === "cirugia" ? payloadDeCirugia(f.orig) : payloadDeSolicitud(f.orig), type, `${base}-${type}.pdf`);
    } catch (e) {
      console.error(e);
      notify.error(`No se pudo imprimir: ${e.message || e}`);
    } finally {
      setOcupado("");
    }
  };

  const cambiarRealizada = async (f, fecha) => {
    if (ocupado) return;
    setOcupado(f.id);
    try {
      const quien = usuario?.nombre || "sistema";
      if (f.tipo === "pami") {
        if (fecha) await cerrarCirugiaPami(f.dniKey, f.id, { usuario: quien, nota: "Marcada realizada desde CX" });
        else await reabrirCirugiaPami(f.dniKey, f.id, { usuario: quien });
      } else {
        await marcarRealizada(f.tipo, f.id, fecha, usuario);
      }
      setARealizar(null);
      notify.success(fecha ? "Cirugía marcada como realizada." : "La cirugía volvió a pendiente.");
    } catch (e) {
      console.error(e);
      notify.error(`No se pudo cambiar el estado: ${e.message || e}`);
    } finally {
      setOcupado("");
    }
  };

  const eliminarSolicitud = async (f) => {
    if (!window.confirm(`¿Eliminar permanentemente la solicitud de ${f.apellido || ""} ${f.nombre || ""}?`)) return;
    try {
      await remove(ref(db, `solicitudes-cirugia/${f.id}`));
      notify.success("Solicitud eliminada.");
    } catch (e) {
      console.error(e);
      notify.error("No se pudo eliminar la solicitud.");
    }
  };

  const error = cirugias.error || solicitudes.error || pami.error;
  if (error) return <div className={styles.bannerError}>No se pudieron cargar las cirugías ({error.message || String(error)}).</div>;
  if (!cirugias.loaded || (conSolicitudes && !solicitudes.loaded) || (vePami && !pami.loaded)) {
    return (
      <div className={styles.loadingState}>
        <div className={styles.loadingSpinner} />
        <p>Cargando...</p>
      </div>
    );
  }

  return (
    <div className={s.contenedor}>
      <h2 className={styles.sectionTitle}>
        {conSolicitudes ? "Solicitudes de pacientes y cirugías guardadas" : "Mis cirugías guardadas"}
      </h2>

      <div className={s.barra}>
        <input
          type="search" className={`${styles.input} ${s.buscar}`} value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por paciente, DNI o cirugía" aria-label="Buscar"
        />
        <div className={s.filtros}>
          {FILTROS.map((f) => {
            const n = contar(f);
            if (f.id === "atendidas" && !n && filtro !== f.id) return null;
            return (
              <button key={f.id} type="button" aria-pressed={filtro === f.id} className={`${s.chip} ${filtro === f.id ? s.chipActivo : ""}`} onClick={() => setFiltro(f.id)}>
                {f.label} ({n})
              </button>
            );
          })}
          {veTodas && (
            <label className={s.mias}>
              <input type="checkbox" checked={soloMias} onChange={(e) => setSoloMias(e.target.checked)} /> Solo las que cargué yo
            </label>
          )}
        </div>
      </div>

      {visibles.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon}>📭</span>
          <p>{filas.length ? "No hay resultados con ese filtro." : "Todavía no hay cirugías cargadas."}</p>
        </div>
      ) : (
        <div className={`${s.tabla} rt-wrap`}>
          <table className={`${styles.table} rt-stack`}>
            <thead>
              <tr>
                <th>Paciente</th>
                <th>Contacto</th>
                <th>Familiar</th>
                <th>Cirugía</th>
                <th>Cargada</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => {
                const est = ESTADOS[f.estado];
                const esCx = f.tipo === "cirugia";
                const esPami = f.tipo === "pami";
                const medico = esCx ? getDoctor(f.orig) : f.medico || "";
                return (
                  <tr key={`${f.tipo}-${f.id}`}>
                    <td className="rt-title">
                      <strong>{f.apellido} {f.nombre}</strong>
                      {esPami && <span className={s.tagPami}>PAMI</span>}
                      <div className={styles.subText}>DNI {f.dni || "—"}</div>
                    </td>
                    <td data-label="Contacto">
                      <div>
                        {f.telefono || "—"}
                        <div className={styles.subText}>{[f.localidad, f.provincia].filter(Boolean).join(", ")}</div>
                      </div>
                    </td>
                    <td data-label="Familiar">
                      <div>
                        {f.familiar.nombre || "—"}
                        <div className={styles.subText}>{[f.familiar.parentezco, f.familiar.telefono].filter(Boolean).join(" · ")}</div>
                      </div>
                    </td>
                    <td data-label="Cirugía">
                      <div>
                        {esCx ? f.orig.formulario?.cx || "—" : esPami ? f.cirugiaTexto || "—" : "Sin cargar"}
                        {esCx && (
                          <div className={styles.subText}>
                            {[medico && `Dr. ${medico}`, f.orig.fechaEstimada && fmtDate(f.orig.fechaEstimada)].filter(Boolean).join(" · ")}
                          </div>
                        )}
                        {esPami && (
                          <div className={styles.subText}>
                            {[medico && `Dr. ${medico.replace(/^DR\.?\s*/i, "")}`, f.fecha && fmtDate(f.fecha)].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </div>
                    </td>
                    <td data-label="Cargada">
                      <div>
                        {f.cargada ? new Date(f.cargada).toLocaleDateString("es-AR") : "—"}
                        <div className={styles.subText}>{esCx ? f.orig.creadoPor?.nombre || "" : esPami ? `Cirugía PAMI${f.por ? ` · ${f.por}` : ""}` : "Formulario público"}</div>
                      </div>
                    </td>
                    <td data-label="Estado">
                      <div>
                        <span className={`${styles.estadoBadge} ${styles[est.clase] || s[est.clase]}`}>{est.label}</span>
                        {f.estado === "realizada" && f.orig.fechaRealizacion && (
                          <div className={styles.subText}>{fmtDateTime(f.orig.fechaRealizacion)}</div>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className={s.acciones}>
                        {f.estado === "cancelada" ? null : f.estado === "realizada" ? (
                          <button type="button" className={s.btn} disabled={Boolean(ocupado)} onClick={() => window.confirm("¿Volver esta cirugía a pendiente?") && cambiarRealizada(f, "")}>
                            ↩️ Volver a pendiente
                          </button>
                        ) : (
                          <button type="button" className={`${s.btn} ${s.ok}`} disabled={Boolean(ocupado)} onClick={() => (esPami ? window.confirm("¿Marcar esta cirugía PAMI como realizada?") && cambiarRealizada(f, "si") : setARealizar(f))}>
                            ✅ Realizada
                          </button>
                        )}
                        {esPami ? (
                          <button type="button" className={`${s.btn} ${s.principal}`} onClick={() => router.push(`${basePanel}/pami/cirugia?dni=${f.dniKey}&cx=${f.id}`)}>✏️ Editar</button>
                        ) : esCx ? (
                          <button type="button" className={`${s.btn} ${s.principal}`} onClick={() => onEditarCirugia(f.orig)}>✏️ Editar</button>
                        ) : (
                          <button type="button" className={`${s.btn} ${s.principal}`} onClick={() => onCargarSolicitud(f.orig)}>✏️ Cargar CX</button>
                        )}
                        {["Frente", "Dorso"].map((t) => (
                          <button key={t} type="button" className={s.btn} disabled={Boolean(ocupado)} title={`Imprimir ${t.toLowerCase()}`} onClick={() => imprimir(f, t)}>
                            {ocupado === `${f.id}-${t}` ? "⏳" : "🖨️"} {t}
                          </button>
                        ))}
                        {f.tipo === "solicitud" && (
                          <>
                            <button type="button" className={s.btn} onClick={() => setAVer(f.orig)}>👁️ Ver</button>
                            <button type="button" className={`${s.btn} ${s.peligro}`} title="Eliminar solicitud" aria-label="Eliminar solicitud" onClick={() => eliminarSolicitud(f)}>🗑️</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {aRealizar && (
        <ModalRealizacion
          cx={aRealizar.tipo === "cirugia" ? aRealizar.orig : { pacienteDatos: aRealizar.orig }}
          onConfirm={(fecha) => (fecha ? cambiarRealizada(aRealizar, fecha) : notify.warning("Indicá la fecha de realización."))}
          onCancel={() => setARealizar(null)}
        />
      )}
      {aVer && <ModalSolicitud solicitud={aVer} onClose={() => setAVer(null)} />}
    </div>
  );
}

function ModalSolicitud({ solicitud: d, onClose }) {
  const datos = [
    ["Apellido", d.apellido], ["Nombre", d.nombre], ["DNI", d.dni], ["N° Afiliado", d.afiliadoPaciente], ["Teléfono", d.telefono],
    ["Sexo", d.sexo === "M" ? "Masculino" : d.sexo === "F" ? "Femenino" : ""], ["Fecha nacimiento", d.nacimiento],
    ["Localidad", d.localidad], ["Provincia", d.provincia], ["Domicilio", d.domicilio], ["Lugar de nacimiento", d.lugarNacimiento],
    ["Familiar", d.familiarNombre], ["Parentesco", d.familiarParentezco], ["Teléfono familiar", d.familiarTelefono],
    ["Fecha de solicitud", d.fechaSolicitud ? new Date(d.fechaSolicitud).toLocaleString("es-AR") : ""],
  ];
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h2>Detalles de la solicitud</h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className={styles.modalBody}>
          {datos.map(([k, v]) => (
            <div key={k} className={styles.detailRow}><strong>{k}:</strong> {v || "-"}</div>
          ))}
        </div>
      </div>
    </div>
  );
}
