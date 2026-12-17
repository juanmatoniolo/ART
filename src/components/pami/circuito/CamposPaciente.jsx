"use client";
// Campos del paciente PAMI (alta y corrección). Las HC no se escriben: salen solas de la base por DNI
// y no cambian. Solo si el DNI no tiene HC se puede anotar una vieja en papel.
import FechaInput from "@/components/FechaInput/FechaInput";
import { normalizarFecha } from "@/lib/fechas";
import { Campo } from "./Dialogo";
import s from "./circuito.module.css";

export const VACIO = { apellido: "", nombre: "", dni: "", afiliado: "", hcPiso: "", hcUti: "", sexo: "", fechaNacimiento: "", telefono: "", domicilio: "", localidad: "", provincia: "", cp: "", famNombre: "", famParentezco: "", famTelefono: "" };

export const aFormulario = (p = {}) => ({
  ...Object.fromEntries(Object.keys(VACIO).map((k) => [k, p[k] || ""])),
  hcPiso: p.historiaClinicaPiso || p.historiaClinica || p.hcPiso || "", hcUti: p.historiaClinicaUti || p.hcUti || "",
  fechaNacimiento: normalizarFecha(p.fechaNacimiento),
  famNombre: p.familiar?.nombre || "", famParentezco: p.familiar?.parentezco || p.familiar?.parentesco || "", famTelefono: p.familiar?.telefono || "",
});

/** Formulario -> registro de PAMI/pacientes. La HC de la base siempre gana. */
export function aRegistro(f, hc = {}) {
  const { famNombre, famParentezco, famTelefono, hcPiso, hcUti, ...resto } = f;
  const piso = hc.piso || hcPiso.trim();
  const t = (v) => String(v || "").trim();
  return {
    ...Object.fromEntries(Object.entries(resto).map(([k, v]) => [k, t(v)])),
    historiaClinica: piso, historiaClinicaPiso: piso, historiaClinicaUti: hc.uti || hcUti.trim(),
    familiar: { nombre: t(famNombre), parentezco: t(famParentezco), telefono: t(famTelefono) },
  };
}

function CampoHC({ label, lookup, valor, onChange }) {
  const numero = lookup?.match?.historia_clinica;
  if (numero) return <Campo label={label} grupo><output className={s.hcFija}>N° {numero} <small>asignada por DNI</small></output></Campo>;
  return (
    <Campo label={label}>
      <input className={s.input} value={valor} onChange={(e) => onChange(e.target.value)} placeholder={lookup?.loading ? "Buscando…" : lookup?.searched ? "No tiene. Anotá una vieja en papel" : "Se completa con el DNI"} />
    </Campo>
  );
}

export default function CamposPaciente({ f, set, piso, uti, dniFijo = false }) {
  const campo = (k, label, extra = {}) => <Campo label={label} ancho={extra.ancho}><input className={s.input} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} {...(extra.props || {})} /></Campo>;
  return (
    <div className={s.grilla}>
      {campo("dni", "DNI *", { props: { inputMode: "numeric", disabled: dniFijo, "data-foco": dniFijo ? undefined : true } })}
      {campo("afiliado", "N° de afiliado *", { props: { inputMode: "numeric", placeholder: "Ej: 150235285903/00" } })}
      {campo("apellido", "Apellido *")}
      {campo("nombre", "Nombre")}
      <CampoHC label="HC piso" lookup={piso} valor={f.hcPiso} onChange={(hcPiso) => set({ hcPiso })} />
      <CampoHC label="HC UTI" lookup={uti} valor={f.hcUti} onChange={(hcUti) => set({ hcUti })} />
      <Campo label="Fecha de nacimiento" grupo><FechaInput inputClassName={s.input} value={f.fechaNacimiento} onChange={(fechaNacimiento) => set({ fechaNacimiento })} aria-label="Fecha de nacimiento" /></Campo>
      <Campo label="Sexo"><select className={s.input} value={f.sexo} onChange={(e) => set({ sexo: e.target.value })}><option value="">—</option><option value="M">Masculino</option><option value="F">Femenino</option></select></Campo>
      {campo("telefono", "Teléfono", { props: { type: "tel" } })}
      {campo("domicilio", "Domicilio")}
      {campo("localidad", "Localidad")}
      {campo("provincia", "Provincia")}
      {campo("famNombre", "Familiar responsable", { ancho: true })}
      {campo("famParentezco", "Parentesco")}
      {campo("famTelefono", "Teléfono del familiar", { props: { type: "tel" } })}
    </div>
  );
}
