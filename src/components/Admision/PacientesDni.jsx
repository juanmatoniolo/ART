"use client";
// Alta, edición y búsqueda de pacientes PAMI, de obras sociales y privados (Admisión).
// Misma forma de datos que crean los módulos PAMI (admin/pami/nuevo-paciente) y OS
// (os/med-descartables): clave = DNI, { apellido, nombre, dni, afiliado, familiar: {...} }.
import { useMemo, useState } from "react";
import { useLiveNode } from "@/lib/dbCache";
import { useSession } from "@/context/SessionContext";
import { guardarPacientePami, dniKey } from "@/lib/pami";
import { guardarPacienteOS } from "@/lib/os";
import { guardarPacientePrivado } from "@/lib/ingresoUnico";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import s from "./admision.module.css";

const TIPOS = {
  PAMI: { label: "PAMI", path: "PAMI/pacientes", guardar: guardarPacientePami, afiliado: "N° de afiliado PAMI" },
  OS: { label: "Obras sociales", path: "OS/pacientes", guardar: guardarPacienteOS, afiliado: "N° de afiliado", obraSocial: true },
  PRIVADO: { label: "privado", path: "pacientes-privados", guardar: guardarPacientePrivado, sinAfiliado: true, corto: "privado" },
};

const VACIO = {
  nombreCompleto: "", dni: "", afiliado: "", obraSocial: "", historiaClinica: "", sexo: "",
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
  const [q, setQ] = useState("");
  const [form, setForm] = useState(null); // null = cerrado
  const [editKey, setEditKey] = useState(null);

  const pacientes = useMemo(
    () =>
      Object.entries(data || {})
        .map(([key, v]) => ({ key, ...(v || {}) }))
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)),
    [data]
  );
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const filtrados = pacientes
    .filter((p) => terms.every((t) => norm(`${p.apellido} ${p.nombre} ${p.dni || p.key} ${p.afiliado} ${p.obraSocial} ${p.historiaClinica}`).includes(t)))
    .slice(0, 100);

  const abrirNuevo = () => { setEditKey(null); setForm({ ...VACIO }); };
  const abrirEdicion = (p) => { setEditKey(p.key); setForm(desdeDb(p)); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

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
    notify.success(r.updated ? "Paciente actualizado." : "Paciente creado.");
    setForm(null);
    setEditKey(null);
  });

  return (
    <div className={s.section}>
      <div className={s.row}>
        <input className={s.input} style={{ flex: "1 1 240px" }} placeholder="Buscar por apellido, nombre, DNI, afiliado o HC..." value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={abrirNuevo}>+ Nuevo paciente {cfg.corto || tipo}</button>
      </div>

      {form && (
        <div className={`${s.card} ${s.section}`}>
          <h3 className={s.sectionTitle}>{editKey ? editKey.startsWith("SD-") ? "Editar paciente (sin documento)" : `Editar paciente (DNI ${editKey})` : `Nuevo paciente ${cfg.label}`}</h3>
          <div className={s.grid}>
            <label className={`${s.field} ${s.full}`}>Apellido y nombre *
              <input className={s.input} value={form.nombreCompleto} onChange={set("nombreCompleto")} placeholder="APELLIDO Nombre" />
            </label>
            <label className={s.field}>DNI *
              <input className={s.input} inputMode="numeric" value={form.dni} disabled={Boolean(editKey)}
                onChange={(e) => setForm((f) => ({ ...f, dni: e.target.value.replace(/\D/g, "").slice(0, 11) }))} />
            </label>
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
            <label className={s.field}>Historia clínica
              <input className={s.input} value={form.historiaClinica} onChange={set("historiaClinica")} />
            </label>
            <label className={s.field}>Sexo
              <select className={s.select} value={form.sexo} onChange={set("sexo")}>
                <option value="">-</option>
                <option value="M">Masculino</option>
                <option value="F">Femenino</option>
                <option value="X">X</option>
              </select>
            </label>
            <label className={s.field}>Fecha de nacimiento
              <input className={s.input} type="date" value={form.fechaNacimiento} onChange={set("fechaNacimiento")} />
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
            <button type="button" className={s.btn} onClick={() => { setForm(null); setEditKey(null); }}>Cancelar</button>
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
                    {p.historiaClinica ? ` · HC ${p.historiaClinica}` : ""}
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
