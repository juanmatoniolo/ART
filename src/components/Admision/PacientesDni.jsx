"use client";
// Alta, edición y búsqueda de pacientes PAMI, de obras sociales y privados (Admisión).
// Misma forma de datos que crean los módulos PAMI (admin/pami/nuevo-paciente) y OS
// (os/med-descartables): clave = DNI, { apellido, nombre, dni, afiliado, familiar: {...} }.
// Además se refleja en el paciente general (personas/{dni}) y su atención (atenciones/{COB}/{dni}):
// ver lib/personas.js. La historia clínica se gestiona en la solapa "Historias clínicas":
// acá solo se muestra el número que tiene el paciente general.
import { useMemo, useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { guardarPacientePami, dniKey } from "@/lib/pami";
import { guardarPacienteOS } from "@/lib/os";
import { guardarPacientePrivado } from "@/lib/ingresoUnico";
import { personaId, sincronizarPacienteCoberturaSilencioso, coberturasActivas } from "@/lib/personas";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import BuscadorPersona from "./BuscadorPersona";
import SugerenciasPaciente from "@/components/SugerenciasPaciente/SugerenciasPaciente";
import FechaInput from "@/components/FechaInput/FechaInput";
import s from "./admision.module.css";

const TIPOS = {
  PAMI: { label: "PAMI", path: "PAMI/pacientes", guardar: guardarPacientePami, afiliado: "N° de afiliado PAMI" },
  OS: { label: "Obras sociales", path: "OS/pacientes", guardar: guardarPacienteOS, afiliado: "N° de afiliado", obraSocial: true },
  PRIVADO: { label: "privado", path: "pacientes-privados", guardar: guardarPacientePrivado, sinAfiliado: true, corto: "privado" },
};

const VACIO = {
  nombreCompleto: "", dni: "", afiliado: "", obraSocial: "", sexo: "",
  fechaNacimiento: "", telefono: "", domicilio: "", localidad: "", provincia: "", cp: "",
  famNombre: "", famParentezco: "", famTelefono: "",
};

const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const desdeDb = (v) => ({
  ...VACIO,
  ...Object.fromEntries(Object.keys(VACIO).filter((k) => typeof v[k] === "string").map((k) => [k, v[k]])),
  nombreCompleto: `${v.apellido || ""} ${v.nombre || ""}`.trim(),
  famNombre: v.familiar?.nombre || "",
  famParentezco: v.familiar?.parentezco || "",
  famTelefono: v.familiar?.telefono || "",
});

/** Paciente general -> campos del formulario (solo completa los vacíos). */
const completarDesdePersona = (f, p) => {
  const sexo = String(p.sexo || "").trim().toUpperCase()[0] || "";
  const domicilio = [p.calle, p.numero, p.piso && `piso ${p.piso}`, p.depto && `dto ${p.depto}`].filter(Boolean).join(" ");
  const desde = {
    nombreCompleto: [p.apellido, p.nombre].filter(Boolean).join(" "),
    dni: p.dni || "",
    sexo: ["M", "F", "X"].includes(sexo) ? sexo : "",
    fechaNacimiento: /^\d{4}-\d{2}-\d{2}$/.test(p.nacimiento || "") ? p.nacimiento : "",
    telefono: p.telefono,
    domicilio,
    localidad: p.localidad,
    provincia: p.provincia,
    cp: p.cp,
    famNombre: p.familiar?.nombre,
    famParentezco: p.familiar?.parentesco,
    famTelefono: p.familiar?.telefono,
  };
  const out = { ...f };
  for (const [k, v] of Object.entries(desde)) if (!String(out[k] ?? "").trim() && v) out[k] = String(v);
  return out;
};

const aDb = (f, conObraSocial) => {
  const { famNombre, famParentezco, famTelefono, nombreCompleto, obraSocial, ...resto } = f;
  const partes = nombreCompleto.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const limpio = Object.fromEntries(Object.entries(resto).map(([k, v]) => [k, String(v).trim()]));
  return {
    ...limpio,
    ...(conObraSocial ? { obraSocial: obraSocial.trim() } : {}),
    apellido: partes[0] || "",
    nombre: partes.slice(1).join(" "),
    familiar: { nombre: famNombre.trim(), parentezco: famParentezco.trim(), telefono: famTelefono.trim() },
  };
};

export default function PacientesDni({ tipo }) {
  const cfg = TIPOS[tipo];
  const { usuario } = useSession();
  const { data, loaded, error } = useLiveNode(cfg.path);
  const { data: personas } = useLiveNode("personas");
  const [q, setQ] = useState("");
  const [form, setForm] = useState(null); // null = cerrado
  const [editKey, setEditKey] = useState(null);
  const [personaElegida, setPersonaElegida] = useState(null);

  const pacientes = useMemo(
    () =>
      Object.entries(data || {})
        .map(([key, v]) => ({ key, ...(v || {}) }))
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)),
    [data]
  );
  const personaDe = (p) => personas?.[personaId(p.dni || p.key)] || personas?.[p.key] || null;
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const filtrados = pacientes
    .filter((p) => terms.every((t) => norm(`${p.apellido} ${p.nombre} ${p.dni || p.key} ${p.afiliado} ${p.obraSocial}`).includes(t)))
    .slice(0, 100);

  const abrirNuevo = () => { setEditKey(null); setPersonaElegida(null); setForm({ ...VACIO }); };
  const abrirEdicion = (p) => { setEditKey(p.key); setPersonaElegida(null); setForm(desdeDb(p)); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Paciente general elegido (o encontrado por DNI): si ya tiene ficha en esta cobertura se edita esa
  const usarPersona = (p) => {
    const existente = data?.[p.dni] || (p.dni && data?.[dniKey(p.dni)]);
    if (existente) {
      notify.info(`Ya es paciente ${cfg.label}: se abre su ficha para editar.`);
      const key = data?.[p.dni] ? p.dni : dniKey(p.dni);
      setEditKey(key);
      setPersonaElegida(p);
      setForm(completarDesdePersona(desdeDb(existente), p));
      return;
    }
    setPersonaElegida(p);
    setForm((f) => completarDesdePersona(f || { ...VACIO }, p));
  };

  const onBlurDni = () => {
    if (editKey || !form) return;
    const id = personaId(form.dni);
    const p = id && personas?.[id];
    if (p && p.id !== personaElegida?.id) usarPersona({ id, ...p });
  };

  const guardar = singleFlight(`adm-pac-${tipo}`, async () => {
    if (!form.nombreCompleto.trim()) return notify.warning("Completá apellido y nombre.");
    if (!editKey && dniKey(form.dni).length < 6) return notify.warning("Ingresá un DNI válido.");
    const r = await cfg.guardar(aDb(form, cfg.obraSocial), {
      usuario: usuario?.nombre || usuario?.email || "sistema",
      actualizar: Boolean(editKey),
      key: editKey || undefined,
    });
    if (r.exists) return notify.warning(`Ya existe un paciente ${cfg.label} con DNI ${r.key}. Buscalo y editalo.`);
    if (!r.success) return notify.error("No se pudo guardar: " + (r.error || "error desconocido"));
    // Paciente general + atención de esta cobertura (no corta el flujo si falla)
    sincronizarPacienteCoberturaSilencioso(tipo, r.key);
    notify.success(r.updated ? "Paciente actualizado." : "Paciente creado.");
    setForm(null);
    setEditKey(null);
    setPersonaElegida(null);
  });

  const hcDe = (p) => {
    const per = personaDe(p);
    return [per?.hcPiso && `HC piso ${per.hcPiso}`, per?.hcUti && `HC UTI ${per.hcUti}`].filter(Boolean).join(" · ");
  };

  return (
    <div className={s.section}>
      <div className={s.row}>
        <input className={s.input} style={{ flex: "1 1 240px" }} placeholder="Buscar por DNI o por apellido y nombre..." value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={abrirNuevo}>+ Nuevo paciente {cfg.corto || tipo}</button>
      </div>

      {form && (
        <div className={`${s.card} ${s.section}`}>
          <h3 className={s.sectionTitle}>{editKey ? editKey.startsWith("SD-") ? "Editar paciente (sin documento)" : `Editar paciente (DNI ${editKey})` : `Nuevo paciente ${cfg.label}`}</h3>
          {!editKey && <BuscadorPersona onElegir={usarPersona} />}
          {personaElegida && (
            <div className={s.muted}>
              👤 Datos traídos del paciente ya registrado
              {personaElegida.hcPiso ? ` · HC piso ${personaElegida.hcPiso}` : ""}
              {personaElegida.hcUti ? ` · HC UTI ${personaElegida.hcUti}` : ""}
              {coberturasActivas(personaElegida) ? ` · Se atiende por: ${coberturasActivas(personaElegida)}` : ""}
            </div>
          )}
          <div className={s.grid}>
            <label className={s.field}>DNI * (primero)
              <input className={s.input} inputMode="numeric" value={form.dni} disabled={Boolean(editKey)} onBlur={onBlurDni}
                onChange={(e) => setForm((f) => ({ ...f, dni: e.target.value.replace(/\D/g, "").slice(0, 11) }))} />
            </label>
            <label className={`${s.field} ${s.full}`}>Apellido y nombre *
              <input className={s.input} value={form.nombreCompleto} onChange={set("nombreCompleto")} placeholder="APELLIDO Nombre" />
            </label>
            {/* Pacientes que ya existen con ese nombre (DNI y HC): para no duplicar */}
            <div className={`${s.field} ${s.full}`}>
              <SugerenciasPaciente activo={!editKey} apellido={form.nombreCompleto} dni={form.dni}
                onElegir={(g) => usarPersona({ ...(g.persona || {}), id: g.dni, dni: g.dni, apellido: g.apellido, nombre: g.nombre, hcPiso: g.hcPiso[0] || "", hcUti: g.hcUti[0] || "" })} />
            </div>
            {cfg.obraSocial && (
              <label className={s.field}>Obra social
                <input className={s.input} value={form.obraSocial} onChange={set("obraSocial")} />
              </label>
            )}
            {!cfg.sinAfiliado && (
              <label className={s.field}>{cfg.afiliado}
                <input className={s.input} value={form.afiliado} onChange={set("afiliado")} />
              </label>
            )}
            <label className={s.field}>Sexo
              <select className={s.select} value={form.sexo} onChange={set("sexo")}>
                <option value="">-</option>
                <option value="M">Masculino</option>
                <option value="F">Femenino</option>
                <option value="X">X</option>
              </select>
            </label>
            <label className={s.field}>Fecha de nacimiento
              <FechaInput inputClassName={s.input} value={form.fechaNacimiento} onChange={(iso) => setForm((f) => ({ ...f, fechaNacimiento: iso }))} />
            </label>
            <label className={s.field}>Teléfono
              <input className={s.input} value={form.telefono} onChange={set("telefono")} />
            </label>
            <label className={s.field}>Domicilio
              <input className={s.input} value={form.domicilio} onChange={set("domicilio")} />
            </label>
            <label className={s.field}>Localidad
              <input className={s.input} value={form.localidad} onChange={set("localidad")} />
            </label>
            <label className={s.field}>Provincia
              <input className={s.input} value={form.provincia} onChange={set("provincia")} />
            </label>
            <label className={s.field}>CP
              <input className={s.input} value={form.cp} onChange={set("cp")} />
            </label>
            <label className={s.field}>Familiar
              <input className={s.input} value={form.famNombre} onChange={set("famNombre")} />
            </label>
            <label className={s.field}>Parentesco
              <input className={s.input} value={form.famParentezco} onChange={set("famParentezco")} />
            </label>
            <label className={s.field}>Teléfono del familiar
              <input className={s.input} value={form.famTelefono} onChange={set("famTelefono")} />
            </label>
          </div>
          <div className={s.row}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={guardar}>{editKey ? "Guardar cambios" : "Crear paciente"}</button>
            <button type="button" className={s.btn} onClick={() => { setForm(null); setEditKey(null); setPersonaElegida(null); }}>Cancelar</button>
          </div>
        </div>
      )}

      {error ? (
        <div className={s.card}>No se pudo leer {cfg.label}: {String(error.message || error)}</div>
      ) : !loaded ? (
        <div className={s.empty}>Cargando pacientes...</div>
      ) : (
        <>
          <div className={s.muted}>{pacientes.length} paciente(s){q && ` · ${filtrados.length} coinciden`}{filtrados.length === 100 && " (se muestran los primeros 100)"}</div>
          <div className={s.list}>
            {filtrados.length === 0 && <div className={`${s.card} ${s.empty}`}>Sin pacientes.</div>}
            {filtrados.map((p) => (
              <div key={p.key} className={`${s.card} ${s.item}`}>
                <div style={{ minWidth: 0 }}>
                  <div className={s.itemName}>{`${p.apellido || ""} ${p.nombre || ""}`.trim() || "(sin nombre)"}</div>
                  <div className={s.muted}>
                    {p.sinDocumento || String(p.key).startsWith("SD-") ? (p.documento ? `Doc. ${p.documento}` : "Sin documento") : `DNI ${p.dni || p.key}`}
                    {p.obraSocial ? ` · ${p.obraSocial}` : ""}
                    {p.afiliado ? ` · Afil. ${p.afiliado}` : ""}
                    {hcDe(p) ? ` · ${hcDe(p)}` : ""}
                    {p.telefono ? ` · Tel. ${p.telefono}` : ""}
                  </div>
                </div>
                <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => abrirEdicion(p)}>Editar</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
