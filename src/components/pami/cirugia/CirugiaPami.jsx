"use client";
// Cirugía PAMI con el mismo esquema que la solapa CX: paciente existente (PAMI o padrón general)
// o carga de cero. Para operar hay que ser paciente: si no estaba en PAMI, al guardar se da de alta
// (PAMI/pacientes + personas). Después se imprime el formulario único con las hojas de CX
// (carpeta de internación quirúrgica, con habitación si ya se sabe). Desde acá también se puede
// cargar la internación PAMI del paciente o ir a Internaciones (PISO / UTI / CX).
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { useLiveNode } from "@/lib/dbCache";
import { dniKey, asegurarPacientePami } from "@/lib/pami";
import { guardarCirugiaPami, editarCirugiaPami } from "@/lib/pami/cirugias";
import { db } from "@/lib/firebase";
import { ref, get } from "firebase/database";
import { datosPacientePorDni } from "@/lib/pami/datosPorDni";
import { estadoOP, ESTADO_OP_VISIBLE, textoOP } from "@/lib/pami/circuito";
import { registroDesdePersona } from "@/lib/personas";
import { normalizarFecha, partesFecha } from "@/lib/fechas";
import { PAGINAS_FORMULARIO } from "@/lib/formularioPaginas";
import { pedirDorsoIngreso } from "@/lib/formularioCliente";
import { matchesAllTerms } from "@/app/farmacia/utils/farmacia";
import { getSession } from "@/utils/session";
import BuscadorPersona from "@/components/Admision/BuscadorPersona";
import DiagnosticoInput from "@/components/Cie10/DiagnosticoInput";
import FechaInput from "@/components/FechaInput/FechaInput";
import HcLookupPanel from "@/components/HcBuscador/HcLookupPanel";
import { useHcPorDni } from "@/components/HcBuscador/useHcPorDni";
import cx from "@/app/admin/cx/cx-common.module.css";
import s from "./CirugiaPami.module.css";

const VACIO = {
  cirugia: "", diagnostico: "", medico: "", afiliado: "", opId: "", camaNumero: "", camaLetra: "",
  apellido: "", nombre: "", dni: "", hcPiso: "", hcUti: "", fechaNacimiento: "", sexo: "",
  telefono: "", domicilio: "", localidad: "", provincia: "",
  famNombre: "", famParentezco: "", famTelefono: "",
  // Vacía a propósito: el día de la cirugía no es el del ingreso ni el de hoy
  fechaCirugia: "", oncoplan: false,
};

// Datos del paciente que se buscan en todo el sistema por DNI (nombre visible para el aviso).
const CAMPOS_EXTRA = {
  afiliado: "N° de afiliado", fechaNacimiento: "fecha de nacimiento", sexo: "sexo", telefono: "teléfono",
  domicilio: "domicilio", localidad: "localidad", provincia: "provincia",
  famNombre: "familiar", famParentezco: "parentesco", famTelefono: "teléfono del familiar",
};

/** Datos de la cirugía que se conservan al cambiar de paciente */
const datosCirugia = (f) => ({
  cirugia: f.cirugia, diagnostico: f.diagnostico, medico: f.medico, fechaCirugia: f.fechaCirugia,
  camaNumero: f.camaNumero, camaLetra: f.camaLetra,
});

const usuarioActual = () => {
  const ses = (typeof getSession === "function" && getSession()) || {};
  return ses.user || ses.usuario || ses.nombre || "sistema";
};

// Opciones para "Cirugía a realizar" y "Médico cirujano": lo ya cargado en las cirugías y OP de
// PAMI, sin repetir, las más usadas primero. Lo que se guarda aparece solo la próxima vez.
const limpiarMedico = (v) => String(v || "").trim().toUpperCase().replace(/^DRA?\.?\s+/, "").replace(/\s+/g, " ");
const limpiarCx = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, " ");
function opcionesRecordadas(pacientes) {
  const cirugias = new Map(), medicos = new Map();
  const sumar = (mapa, v) => { if (v.length >= 3) mapa.set(v, (mapa.get(v) || 0) + 1); };
  Object.values(pacientes || {}).forEach((p) => {
    Object.values(p?.cirugias || {}).forEach((c) => {
      sumar(cirugias, limpiarCx(c?.procedimiento));
      sumar(medicos, limpiarMedico(c?.grupoMedico?.cirujano));
    });
    Object.values(p?.ops || {}).forEach((o) => sumar(medicos, limpiarMedico(o?.medicoSolicitante)));
  });
  const ordenar = (mapa) => [...mapa].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es")).map(([v]) => v);
  return { cirugias: ordenar(cirugias), medicos: ordenar(medicos) };
}

/** Registro de PAMI/pacientes -> formulario */
function desdePami(key, p = {}) {
  const fam = p.familiar || {};
  return {
    afiliado: p.afiliado || "",
    apellido: p.apellido || "", nombre: p.nombre || "", dni: p.dni || key,
    hcPiso: p.historiaClinicaPiso || p.historiaClinica || p.hcPiso || "",
    hcUti: p.historiaClinicaUti || p.hcUti || "",
    fechaNacimiento: normalizarFecha(p.fechaNacimiento) || p.fechaNacimiento || "",
    sexo: p.sexo || "", telefono: p.telefono || "", domicilio: p.domicilio || "",
    localidad: p.localidad || "", provincia: p.provincia || "",
    famNombre: fam.nombre || "", famParentezco: fam.parentezco || fam.parentesco || "", famTelefono: fam.telefono || "",
    oncoplan: !!p.oncoplan,
  };
}

/** Cirugía guardada (ficha PAMI + su ingreso) -> campos de la cirugía del formulario. */
function camposDeCirugia(c = {}, ing = {}) {
  const proc = c.procedimiento || ing.procedimiento || "";
  // Antes "diagnostico" era el CIE-10; ahora es la cirugía escrita y el CIE-10 va en "cie10".
  const cie = c.cie10 ?? ing.cie10 ?? (c.diagnostico && c.diagnostico !== proc ? c.diagnostico : "");
  return {
    cirugia: proc || c.diagnostico || "",
    diagnostico: cie || "",
    medico: c.grupoMedico?.cirujano || ing.medicoSolicitante || "",
    fechaCirugia: normalizarFecha(c.fechaCirugia) || "",
    opId: c.opId || "",
    camaNumero: ing.internacion?.habitacionCama || [ing.internacion?.camaNumero, ing.internacion?.camaLetra].filter(Boolean).join("") || "",
    camaLetra: "",
  };
}

export default function CirugiaPami({ basePath = "/admin", dniInicial = "", opIdInicial = "", cxInicial = "" }) {
  const router = useRouter();
  const { data: pacientesData, loaded } = useLiveNode("PAMI/pacientes");
  const pacientes = useMemo(() => pacientesData || {}, [pacientesData]);
  const recordadas = useMemo(() => opcionesRecordadas(pacientes), [pacientes]);

  const [modo, setModo] = useState("existente");
  const [q, setQ] = useState("");
  const [form, setForm] = useState(VACIO);
  const [pamiKey, setPamiKey] = useState(""); // clave en PAMI/pacientes si ya existe
  const [inicialAplicado, setInicialAplicado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState(null);
  // Cirugía que se está corrigiendo (viene de CX o ya se guardó una vez): Guardar la actualiza, no crea otra.
  const [editando, setEditando] = useState(null); // { pamiId }
  const [pdf, setPdf] = useState({ frente: null, dorso: null, generando: false });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setV = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // Historia clínica por DNI (piso y UTI): se busca mientras se escribe y, si el campo está vacío,
  // se completa sola. En cirugías NO se crea HC (pedido 2026-12-16): solo se usan las existentes.
  const hcPiso = useHcPorDni(form.dni, "PISO");
  const hcUti = useHcPorDni(form.dni, "UTI");
  // La HC de UTI solo se muestra si ya existe o si escribieron un número (en CX la HC es la de piso)
  const hcUtiLookup = hcUti.hcLookup && (hcUti.hcLookup.match || String(form.hcUti || "").trim()) ? hcUti.hcLookup : null;

  // Con el DNI, se buscan en todo el sistema (padrón, internaciones, cirugías, ART, OS, privados) los
  // datos que falten y se completan solos. Nunca pisa lo que ya está escrito.
  const dniBuscar = dniKey(form.dni);
  const [completado, setCompletado] = useState(null); // { dni, datos, fuentes }
  useEffect(() => {
    if (dniBuscar.length < 7) return undefined;
    let vigente = true;
    const t = setTimeout(async () => {
      const { datos, fuentes } = await datosPacientePorDni(dniBuscar);
      if (!vigente) return;
      setForm((f) => {
        if (dniKey(f.dni) !== dniBuscar) return f;
        const cambios = Object.fromEntries(
          Object.keys(CAMPOS_EXTRA).filter((k) => datos[k] && !String(f[k] || "").trim()).map((k) => [k, datos[k]]),
        );
        return Object.keys(cambios).length ? { ...f, ...cambios } : f;
      });
      setCompletado({ dni: dniBuscar, datos, fuentes });
    }, 400);
    return () => { vigente = false; clearTimeout(t); };
  }, [dniBuscar]);
  const avisoDatos = completado && completado.dni === dniBuscar
    ? { ...completado, cargados: Object.keys(CAMPOS_EXTRA).filter((k) => completado.datos[k] && form[k] === completado.datos[k]) }
    : null;
  const faltantes = Object.keys(CAMPOS_EXTRA).filter((k) => !k.startsWith("fam") && !String(form[k] || "").trim());

  const elegirPami = (key, opId = "") => {
    setForm((f) => ({ ...VACIO, ...datosCirugia(f), ...desdePami(key, pacientes[key]), opId }));
    setPamiKey(key);
    setQ("");
  };

  // Paciente que llega por la dirección (?dni=...&opId=...) desde el listado o la ficha
  if (!inicialAplicado && loaded && dniInicial) {
    const key = dniKey(dniInicial);
    setInicialAplicado(true);
    if (pacientes[key]) elegirPami(key, opIdInicial);
    const c = cxInicial && pacientes[key]?.cirugias?.[cxInicial];
    if (c) {
      setEditando({ pamiId: cxInicial });
      setForm((f) => ({ ...f, ...camposDeCirugia(c) }));
      if (c.ingresosId) {
        get(ref(db, `ingresos-pacientes/${c.ingresosId}`))
          .then((snap) => setForm((f) => ({ ...f, ...camposDeCirugia(c, snap.val() || {}) })))
          .catch(() => {});
      }
    } else if (cxInicial && pacientes[key]) {
      notify.warning("No se encontró esa cirugía en la ficha del paciente.");
    }
  }

  const elegirPersona = (persona) => {
    const r = registroDesdePersona(persona);
    const key = dniKey(r.dni);
    if (key && pacientes[key]) { elegirPami(key); return; }
    setForm((f) => ({
      ...VACIO, ...datosCirugia(f),
      apellido: r.apellido, nombre: r.nombre, dni: r.dni, hcPiso: r.historiaClinica, hcUti: persona.hcUti || "",
      fechaNacimiento: normalizarFecha(r.fechaNacimiento), sexo: r.sexo, telefono: r.telefono,
      domicilio: r.domicilio, localidad: r.localidad, provincia: r.provincia,
      famNombre: r.familiar.nombre, famParentezco: r.familiar.parentezco, famTelefono: r.familiar.telefono,
    }));
    setPamiKey("");
    notify.info("No está en PAMI: completá el N° de afiliado. Al guardar se da de alta como paciente PAMI.");
  };

  const limpiar = () => { setForm(VACIO); setPamiKey(""); setResultado(null); setEditando(null); setPdf({ frente: null, dorso: null, generando: false }); };

  const cambiarModo = (m) => { setModo(m); if (m === "nuevo") { setPamiKey(""); setEditando(null); setForm((f) => ({ ...VACIO, ...datosCirugia(f) })); } };

  // Si escriben un DNI que ya está en PAMI, se avisa y se ofrece usar esa ficha
  const dniExistente = !pamiKey && dniKey(form.dni).length >= 7 && pacientes[dniKey(form.dni)] ? dniKey(form.dni) : "";

  const resultadosPami = useMemo(() => {
    const t = q.trim();
    if (t.length < 2) return [];
    return Object.entries(pacientes)
      .filter(([k, p]) => p && matchesAllTerms(`${k} ${p.dni || ""} ${p.afiliado || ""} ${p.apellido || ""} ${p.nombre || ""}`, t))
      .slice(0, 8);
  }, [pacientes, q]);

  const opsPaciente = useMemo(() => {
    const ops = pamiKey ? pacientes[pamiKey]?.ops || {} : {};
    return Object.entries(ops).map(([id, o]) => ({ id, ...o })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [pacientes, pamiKey]);

  const guardar = singleFlight("cirugia-pami", async () => {
    if (!form.apellido.trim()) return notify.warning("Completá el apellido del paciente.");
    if (dniKey(form.dni).length < 7) return notify.warning("Ingresá un DNI válido.");
    if (!form.afiliado.trim()) return notify.warning("Ingresá el N° de afiliado PAMI.");
    if (!form.cirugia.trim() && !form.diagnostico.trim()) return notify.warning("Completá la cirugía a realizar o el diagnóstico.");
    if (!form.fechaCirugia) return notify.warning("Completá la fecha de la cirugía.");
    if (!form.medico.trim() && !confirm("Falta el médico cirujano: el formulario sale sin el nombre del Dr. ¿Guardar igual?")) return;
    if (dniExistente && !confirm("Ese DNI ya es paciente PAMI. Se van a actualizar sus datos con los de este formulario. ¿Continuar?")) return;

    setGuardando(true);
    try {
      const usuario = usuarioActual();
      const datos = {
        dni: form.dni,
        apellido: form.apellido.trim().toUpperCase(),
        nombre: form.nombre.trim().toUpperCase(),
        afiliado: form.afiliado.trim(),
        historiaClinicaPiso: form.hcPiso.trim(),
        historiaClinica: form.hcPiso.trim(),
        historiaClinicaUti: form.hcUti.trim(),
        sexo: form.sexo,
        fechaNacimiento: form.fechaNacimiento,
        telefono: form.telefono.trim(),
        domicilio: form.domicilio.trim().toUpperCase(),
        localidad: form.localidad.trim().toUpperCase(),
        provincia: form.provincia.trim().toUpperCase(),
        familiar: { nombre: form.famNombre.trim().toUpperCase(), parentezco: form.famParentezco.trim().toUpperCase(), telefono: form.famTelefono.trim() },
      };
      // 1) Paciente PAMI (alta si no existía) + padrón general
      const { key, creado } = await asegurarPacientePami(datos, { usuario });

      // 2) Cirugía (y su ingreso, que alimenta el formulario impreso)
      const fc = partesFecha(form.fechaCirugia);
      const guardarCx = editando ? editarCirugiaPami : guardarCirugiaPami;
      const res = await guardarCx({
        pamiId: editando?.pamiId,
        pacienteDni: key,
        pacienteData: datos,
        opId: form.opId || null,
        grupoMedico: { cirujano: form.medico.trim().toUpperCase() },
        form: {
          trabajadorApellido: datos.apellido, trabajadorNombre: datos.nombre, trabajadorDni: key,
          trabajadorNacimiento: form.fechaNacimiento, trabajadorSexo: form.sexo, trabajadorTelefono: datos.telefono,
          trabajadorCalle: datos.domicilio, trabajadorLocalidad: datos.localidad, trabajadorProvincia: datos.provincia,
          OS: "PAMI", afiliadoPaciente: datos.afiliado, historiaClinica: datos.historiaClinicaPiso,
          familiarNombre: datos.familiar.nombre, familiarParentezco: datos.familiar.parentezco, familiarTelefono: datos.familiar.telefono,
          diaCirugia: fc.dia, mesCirugia: fc.mes, anioCirugia: fc.anio,
          // Lo que se imprime es la cirugía escrita a mano; el CIE-10 queda guardado aparte.
          medicoSolicitante: form.medico, diagnostico: form.cirugia || form.diagnostico, procedimiento: form.cirugia,
          cie10: form.diagnostico, camaNumero: form.camaNumero, camaLetra: "",
        },
        oncoplan: !!form.oncoplan,
        usuario,
      });
      setPamiKey(key);
      setResultado({ ...res, creado });
      notify.success(editando ? "Cambios guardados." : creado ? "Cirugía guardada. El paciente quedó dado de alta en PAMI." : "Cirugía guardada.");
      setEditando({ pamiId: res.pamiId });
      generarPdf(res.payload, datos);
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar la cirugía: " + e.message);
    } finally {
      setGuardando(false);
    }
  });

  async function generarPdf(payload = resultado?.payload, datos = form) {
    if (!payload) return;
    setPdf((p) => ({ ...p, generando: true }));
    const base = `CX_PAMI_${datos.apellido || "PACIENTE"}_${dniKey(datos.dni)}`;
    try {
      const r = await fetch("/api/ingresos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, fileName: `${base}.pdf`, pages: PAGINAS_FORMULARIO.CX }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const frente = URL.createObjectURL(await r.blob());
      let dorso = null;
      try {
        dorso = URL.createObjectURL(await pedirDorsoIngreso({ payload, pages: PAGINAS_FORMULARIO.CX, fileName: `${base}_DORSO.pdf` }));
      } catch (e) {
        console.error(e);
        notify.warning("Se generó el frente, pero no el dorso.");
      }
      setPdf({ frente, dorso, generando: false, base });
    } catch (e) {
      console.error(e);
      notify.error("No se pudo generar el formulario: " + e.message);
      setPdf((p) => ({ ...p, generando: false }));
    }
  }

  const nombreSel = [form.apellido, form.nombre].filter(Boolean).join(" ");

  return (
    <div className={s.wrap}>
      <div className={s.top}>
        <button type="button" className={s.btnGhost} onClick={() => router.push(`${basePath}/pami`)}>← Volver</button>
        <h2 className={s.titulo}>🔪 {editando ? "Editar cirugía PAMI" : "Cirugía PAMI"}</h2>
        <button type="button" className={s.btnGhost} onClick={() => router.push(`${basePath}/ingresos`)} title="Formulario general de internaciones: PISO, UTI o CX">
          🛏️ Internaciones PISO / UTI / CX
        </button>
      </div>

      <div className={cx.modeSelector}>
        <button type="button" className={`${cx.modeBtn} ${modo === "existente" ? cx.active : ""}`} onClick={() => cambiarModo("existente")}>
          Desde paciente existente
        </button>
        <button type="button" className={`${cx.modeBtn} ${modo === "nuevo" ? cx.active : ""}`} onClick={() => cambiarModo("nuevo")}>
          Cargar de cero
        </button>
      </div>

      {modo === "existente" && (
        <div className={cx.pacienteSection}>
          <h3>Pacientes PAMI</h3>
          <input className={cx.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por DNI, afiliado o apellido y nombre…" autoComplete="off" />
          {q.trim().length >= 2 && (
            <ul className={s.lista}>
              {!loaded && <li className={s.muted}>Cargando…</li>}
              {loaded && resultadosPami.length === 0 && <li className={s.muted}>No está en PAMI. Buscalo abajo en el padrón general o cargalo de cero.</li>}
              {resultadosPami.map(([k, p]) => (
                <li key={k}>
                  <button type="button" className={s.item} onClick={() => elegirPami(k)}>
                    <strong>{[p.apellido, p.nombre].filter(Boolean).join(" ") || `DNI ${k}`}</strong>
                    <span className={s.muted}>DNI {k}{p.afiliado ? ` · Afiliado ${p.afiliado}` : ""}{p.oncoplan ? " · ONCOPLAN" : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div style={{ marginTop: 12 }}>
            <BuscadorPersona titulo="¿No está en PAMI? Buscalo en el padrón general (ART, obras sociales, privados)" onElegir={elegirPersona} />
          </div>
          {nombreSel && (
            <div className={cx.selectedPacienteInfo}>
              <strong>Paciente:</strong> {nombreSel} (DNI {form.dni || "—"}) · {pamiKey ? "ya es paciente PAMI" : "se dará de alta en PAMI al guardar"}
            </div>
          )}
        </div>
      )}

      {modo === "nuevo" && (
        <p className={s.aviso}>Para hacer una cirugía tiene que ser paciente: al guardar, se da de alta como paciente PAMI (y queda en el padrón general).</p>
      )}

      {dniExistente && (
        <div className={s.avisoDni}>
          Ese DNI ya es paciente PAMI ({[pacientes[dniExistente]?.apellido, pacientes[dniExistente]?.nombre].filter(Boolean).join(" ")}).
          <button type="button" className={s.btnGhost} onClick={() => { setModo("existente"); elegirPami(dniExistente); }}>Usar esa ficha</button>
        </div>
      )}

      {/* 1. Datos de la cirugía */}
      <section className={`${cx.section} ${s.bloque}`}>
        <div className={cx.sectionHeader}><span className={cx.sectionIcon}>🏥</span><h2 className={cx.sectionTitle}>Datos de la cirugía</h2></div>
        <div className={`${cx.sectionBody} ${s.grid}`}>
          <label className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>Cirugía a realizar</span>
            <input className={cx.input} value={form.cirugia} onChange={set("cirugia")} list="pami-cx-recordadas" autoComplete="off"
              placeholder={recordadas.cirugias.length ? "Escribí o elegí una cirugía ya cargada…" : "Describir la cirugía…"} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Médico cirujano</span>
            <input className={cx.input} value={form.medico} onChange={set("medico")} list="pami-medicos-recordados" autoComplete="off"
              placeholder={recordadas.medicos.length ? "Escribí o elegí un médico…" : "Nombre del profesional…"} /></label>
          <datalist id="pami-cx-recordadas">
            {recordadas.cirugias.map((v) => <option key={v} value={v} />)}
          </datalist>
          <datalist id="pami-medicos-recordados">
            {recordadas.medicos.map((v) => <option key={v} value={v} />)}
          </datalist>
          <div className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>Diagnóstico CIE-10 (queda en la ficha, no se imprime)</span>
            <DiagnosticoInput className={cx.input} value={form.diagnostico} onChange={(v) => setV("diagnostico", v)} /></div>
          <label className={cx.field}><span className={cx.fieldLabel}>N° de afiliado PAMI *</span>
            <input className={cx.input} value={form.afiliado} onChange={set("afiliado")} placeholder="Ej: 150235285903/00" /></label>
          <label className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>OP (se puede pedir después)</span>
            <select className={cx.input} value={form.opId} onChange={set("opId")} disabled={!opsPaciente.length}>
              <option value="">{opsPaciente.length ? "— Sin OP —" : "El paciente no tiene OPs cargadas"}</option>
              {opsPaciente.map((o) => (
                <option key={o.id} value={o.id}>OP {o.nroOP || "(sin N°)"} · {textoOP(o) || "—"} · {ESTADO_OP_VISIBLE[estadoOP(o)].label}</option>
              ))}
            </select></label>
          <div className={cx.field}><span className={cx.fieldLabel}>Fecha de cirugía *</span>
            <FechaInput inputClassName={cx.input} mostrarEdad={false} value={form.fechaCirugia} onChange={(iso) => setV("fechaCirugia", iso)} aria-label="Fecha de cirugía" /></div>
          <label className={cx.field}><span className={cx.fieldLabel}>Habitación y cama (opcional)</span>
            <input className={cx.input} autoComplete="off" value={form.camaNumero} onChange={set("camaNumero")} placeholder="Ej: 12A" maxLength={30} /></label>
        </div>
      </section>

      {/* 2. Identificación del paciente */}
      <section className={`${cx.section} ${s.bloque}`}>
        <div className={cx.sectionHeader}><span className={cx.sectionIcon}>👤</span><h2 className={cx.sectionTitle}>Identificación del paciente</h2></div>
        <div className={`${cx.sectionBody} ${s.grid}`}>
          <label className={cx.field}><span className={cx.fieldLabel}>Apellido *</span><input className={cx.input} value={form.apellido} onChange={set("apellido")} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Nombre</span><input className={cx.input} value={form.nombre} onChange={set("nombre")} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>DNI *</span><input className={cx.input} inputMode="numeric" value={form.dni} onChange={set("dni")} placeholder="Ej: 20.123.456" /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>N° HC piso</span><input className={cx.input} value={form.hcPiso} onChange={set("hcPiso")} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>N° HC UTI</span><input className={cx.input} value={form.hcUti} onChange={set("hcUti")} /></label>
          {(hcPiso.hcLookup || hcUtiLookup) && (
            <div className={s.spanAll}>
              <HcLookupPanel
                hcLookup={hcPiso.hcLookup}
                hcActual={form.hcPiso}
                tipo="PISO"
                onAplicarHC={(m) => setV("hcPiso", m.historia_clinica)}
                sinCrear
              />
              <HcLookupPanel
                hcLookup={hcUtiLookup}
                hcActual={form.hcUti}
                tipo="UTI"
                onAplicarHC={(m) => setV("hcUti", m.historia_clinica)}
                sinCrear
                style={{ marginTop: 6 }}
              />
            </div>
          )}
          {avisoDatos && (avisoDatos.cargados.length > 0 || faltantes.length > 0) && (
            <p className={`${s.spanAll} ${s.muted}`} role="status" style={{ margin: 0 }}>
              {avisoDatos.cargados.length > 0
                ? `Se completaron ${avisoDatos.cargados.map((k) => CAMPOS_EXTRA[k]).join(", ")} con lo cargado en ${avisoDatos.fuentes.join(", ")}. `
                : ""}
              {faltantes.length > 0
                ? `No hay en el sistema: ${faltantes.map((k) => CAMPOS_EXTRA[k]).join(", ")}. Completalo acá y queda guardado en la ficha PAMI.`
                : ""}
            </p>
          )}
          <div className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>Fecha de nacimiento</span>
            <FechaInput inputClassName={cx.input} value={form.fechaNacimiento} onChange={(iso) => setV("fechaNacimiento", iso)} /></div>
          <div className={cx.field}><span className={cx.fieldLabel}>Sexo</span>
            <div className={cx.sexRowInline}>
              {["M", "F"].map((v) => (
                <button key={v} type="button" className={`${cx.chip} ${form.sexo === v ? cx.chipActive : ""}`} onClick={() => setV("sexo", form.sexo === v ? "" : v)}>{v}</button>
              ))}
            </div></div>
          <label className={cx.field}><span className={cx.fieldLabel}>Teléfono</span><input className={cx.input} inputMode="tel" value={form.telefono} onChange={set("telefono")} /></label>
          <label className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>Domicilio</span><input className={cx.input} value={form.domicilio} onChange={set("domicilio")} placeholder="Calle y número…" /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Localidad</span><input className={cx.input} value={form.localidad} onChange={set("localidad")} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Provincia</span><input className={cx.input} value={form.provincia} onChange={set("provincia")} /></label>
        </div>
      </section>

      {/* 3. Familiar responsable */}
      <section className={`${cx.section} ${s.bloque}`}>
        <div className={cx.sectionHeader}><span className={cx.sectionIcon}>👨‍👩‍👧</span><h2 className={cx.sectionTitle}>Familiar responsable</h2></div>
        <div className={`${cx.sectionBody} ${s.grid}`}>
          <label className={`${cx.field} ${s.span2}`}><span className={cx.fieldLabel}>Nombre completo</span><input className={cx.input} value={form.famNombre} onChange={set("famNombre")} /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Parentesco</span><input className={cx.input} value={form.famParentezco} onChange={set("famParentezco")} placeholder="Ej: Cónyuge" /></label>
          <label className={cx.field}><span className={cx.fieldLabel}>Teléfono familiar</span><input className={cx.input} inputMode="tel" value={form.famTelefono} onChange={set("famTelefono")} /></label>
        </div>
      </section>

      {resultado && (
        <section className={`${cx.section} ${s.bloque} ${s.ok}`}>
          <div className={cx.sectionHeader}><span className={cx.sectionIcon}>✅</span><h2 className={cx.sectionTitle}>Cirugía guardada</h2></div>
          <div className={cx.sectionBody}>
            <p className={s.muted}>Formulario único de internación con las hojas de CX. El dorso trae la misma cantidad de hojas para imprimir doble faz.</p>
            <div className={s.acciones}>
              {pdf.generando && <span className={s.muted}>Generando formulario…</span>}
              {pdf.frente && <a className={s.btnGhost} href={pdf.frente} target="_blank" rel="noopener noreferrer">📂 Abrir frente</a>}
              {pdf.frente && <a className={s.btnGhost} href={pdf.frente} download={`${pdf.base}.pdf`}>⬇️ Frente</a>}
              {pdf.dorso && <a className={s.btnGhost} href={pdf.dorso} download={`${pdf.base}_DORSO.pdf`}>⬇️ Dorso</a>}
              {!pdf.generando && <button type="button" className={s.btnGhost} onClick={() => generarPdf()}>🖨️ Volver a generar</button>}
              <button type="button" className={s.btnGhost} onClick={() => router.push(`${basePath}/pami/pacientes/${pamiKey}`)}>📄 Ver ficha del paciente</button>
              <button type="button" className={s.btnGhost} onClick={() => router.push(`${basePath}/pami/pacientes/${pamiKey}?accion=internacion`)} title="Internación PAMI de este paciente (PISO o UTI), con su carpeta">🛏️ Cargar internación</button>
            </div>
          </div>
        </section>
      )}

      <div className={s.pie}>
        <button type="button" className={s.btnPeligro} onClick={limpiar}>🗑️ Limpiar formulario</button>
        <button type="button" className={s.btnPrimario} onClick={guardar} disabled={guardando}>
          {guardando ? "Guardando…" : editando ? "Guardar cambios e imprimir" : "Guardar cirugía e imprimir"}
        </button>
        {editando && (
          <button type="button" className={s.btnGhost} onClick={limpiar} title="Deja el formulario vacío para cargar otra cirugía">+ Otra cirugía</button>
        )}
      </div>
    </div>
  );
}
