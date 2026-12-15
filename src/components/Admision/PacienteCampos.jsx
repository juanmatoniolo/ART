"use client";
// Campos del paciente compartidos por el formulario de ingreso (IngresoForm) y la corrección
// de datos de una cama ocupada (EditarPacienteCama): documento, nombre, cobertura (se puede
// cambiar si se cargó mal) y los datos que pide la CX, siempre a la vista.
import SugerenciasPaciente from "@/components/SugerenciasPaciente/SugerenciasPaciente";
import { ART_OPTIONS, COBERTURAS, onlyDigits } from "@/lib/ingresoUnico";
import FechaInput from "@/components/FechaInput/FechaInput";
import s from "./admision.module.css";

// Datos que hacen falta para la CX y el formulario de internación
export const DATOS_CX = [
  { k: "sexo", label: "sexo" },
  { k: "nacimiento", label: "fecha de nacimiento" },
  { k: "telefono", label: "teléfono" },
  { k: "calle", label: "domicilio" },
  { k: "localidad", label: "localidad" },
  { k: "famNombre", label: "familiar" },
  { k: "famTelefono", label: "teléfono del familiar" },
];

export const faltantesCX = (f) => DATOS_CX.filter((d) => !String(f[d.k] ?? "").trim());

const COB_LABEL = Object.fromEntries(COBERTURAS.map((c) => [c.id, c.label]));

/**
 * @param f, setF        estado del formulario (forma de formInicial en IngresoForm)
 * @param errores        { campo: mensaje }
 * @param coberturaOriginal  cobertura con la que estaba cargado (para avisar el cambio)
 * @param siniestros     siniestros ART del DNI (null = sin buscar) para asociar el ingreso
 * @param onDocumentoBlur  al salir del DNI (buscar datos y duplicados)
 * @param onCobertura    al cambiar la cobertura (opcional)
 */
export default function PacienteCampos({ f, setF, errores = {}, coberturaOriginal = "", siniestros = null, onDocumentoBlur, onCobertura, onSugerencia, children }) {
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setVal = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const campo = (k, label, { full, ...props } = {}) => (
    <label className={`${s.field} ${full ? s.full : ""}`}>
      {label}
      <input className={s.input} value={f[k] ?? ""} onChange={set(k)} aria-invalid={Boolean(errores[k])} {...props} />
      {errores[k] && <span className={s.error}>{errores[k]}</span>}
    </label>
  );
  const elegirCobertura = (id) => {
    setF((p) => ({ ...p, cobertura: id }));
    onCobertura?.(id);
  };
  const faltan = faltantesCX(f);
  const cambioCobertura = coberturaOriginal && f.cobertura && f.cobertura !== coberturaOriginal;

  return (
    <>
      <div className={s.grid}>
        <label className={s.field}>
          Tipo de documento
          <select className={s.select} value={f.tipoDoc} onChange={(e) => setVal("tipoDoc", e.target.value)}>
            <option value="DNI">DNI / CUIL</option>
            <option value="PASAPORTE">Pasaporte / extranjero</option>
            <option value="SIN">Sin documento (RN, NN)</option>
          </select>
        </label>
        {f.tipoDoc !== "SIN" && (
          <label className={s.field}>
            {f.tipoDoc === "DNI" ? "DNI" : "N° de pasaporte"}
            <input className={s.input} value={f.documento} inputMode={f.tipoDoc === "DNI" ? "numeric" : "text"}
              aria-invalid={Boolean(errores.documento)}
              onChange={(e) => setVal("documento", f.tipoDoc === "DNI" ? onlyDigits(e.target.value).slice(0, 11) : e.target.value)}
              onBlur={onDocumentoBlur} />
            {errores.documento && <span className={s.error}>{errores.documento}</span>}
          </label>
        )}
        {campo("apellido", "Apellido *")}
        {campo("nombre", "Nombre *")}
      </div>
      {f.tipoDoc === "SIN" && <div className={s.muted}>Se guarda con una clave provisoria. El documento se puede completar después.</div>}
      {/* Pacientes que ya existen con ese nombre (DNI y HC) para no duplicar */}
      {onSugerencia && <SugerenciasPaciente apellido={f.apellido} nombre={f.nombre} dni={f.documento} onElegir={onSugerencia} />}

      {children}

      <div className={s.field}>
        Cobertura de esta internación *
        <div className={s.tabs}>
          {COBERTURAS.map((c) => (
            <button key={c.id} type="button" className={`${s.btn} ${f.cobertura === c.id ? s.btnActive : ""}`} onClick={() => elegirCobertura(c.id)}>{c.label}</button>
          ))}
        </div>
        {errores.cobertura && <span className={s.error}>{errores.cobertura}</span>}
      </div>
      {cambioCobertura && (
        <div className={s.notice}>
          Se cambia la cobertura de {COB_LABEL[coberturaOriginal]} a {COB_LABEL[f.cobertura]}. El paciente se guarda en {COB_LABEL[f.cobertura]};
          el registro anterior en {COB_LABEL[coberturaOriginal]} no se borra (si se cargó por error, borralo desde su solapa).
        </div>
      )}
      {f.cobertura && f.cobertura !== "PRIVADO" && (
        <div className={s.grid}>
          {f.cobertura === "ART" && (
            <label className={s.field}>
              ART
              <select className={s.select} value={f.artNombre} onChange={set("artNombre")}>
                <option value="">Sin definir</option>
                {f.artNombre && !ART_OPTIONS.includes(f.artNombre) && <option value={f.artNombre}>{f.artNombre}</option>}
                {ART_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          )}
          {f.cobertura === "ART" && siniestros && siniestros.length > 0 && (
            <label className={s.field}>
              Siniestro
              <select className={s.select} value={f.artId || ""} onChange={(e) => {
                const sn = siniestros.find((x) => x.key === e.target.value);
                setF((p) => ({ ...p, artId: e.target.value, artNombre: sn?.art || p.artNombre }));
              }}>
                <option value="">Nuevo siniestro</option>
                {siniestros.map((x) => (
                  <option key={x.key} value={x.key}>{[x.art || "ART sin definir", x.nro && `N° ${x.nro}`, x.estado].filter(Boolean).join(" · ")}</option>
                ))}
              </select>
            </label>
          )}
          {f.cobertura === "OS" && campo("obraSocial", "Obra social *")}
          {(f.cobertura === "OS" || f.cobertura === "PAMI") && campo("afiliado", "N° de afiliado")}
        </div>
      )}
      {f.cobertura === "ART" && !f.artId && <div className={s.muted}>Se crea un siniestro nuevo. Sus datos (empleador, N° de siniestro) se completan desde Siniestros ART.</div>}

      <div className={s.cxBox}>
        <div className={s.row} style={{ justifyContent: "space-between" }}>
          <h4 className={s.sectionTitle}>Datos del paciente (los pide la CX)</h4>
          {faltan.length ? (
            <span className={s.cxFaltan}>Faltan {faltan.length}: {faltan.map((d) => d.label).join(", ")}</span>
          ) : (
            <span className={s.cxOk}>Completo</span>
          )}
        </div>
        <div className={s.grid}>
          <label className={s.field}>
            Sexo
            <select className={s.select} value={f.sexo} onChange={set("sexo")} data-falta={!f.sexo || undefined}>
              <option value="">-</option>
              <option value="M">Masculino</option>
              <option value="F">Femenino</option>
              <option value="X">X</option>
            </select>
          </label>
          <label className={s.field}>
            Fecha de nacimiento
            <FechaInput inputClassName={s.input} value={f.nacimiento} onChange={(iso) => setF((p) => ({ ...p, nacimiento: iso }))} />
          </label>
          {campo("telefono", "Teléfono", { inputMode: "tel" })}
          {campo("calle", "Calle / domicilio")}
          {campo("numero", "Número")}
          {campo("localidad", "Localidad")}
          {campo("provincia", "Provincia")}
          {campo("cp", "CP", { inputMode: "numeric" })}
          {campo("lugarNacimiento", "Lugar de nacimiento")}
          {campo("famNombre", "Familiar o contacto")}
          {campo("famParentezco", "Parentesco")}
          {campo("famTelefono", "Teléfono del familiar", { inputMode: "tel" })}
        </div>
      </div>
    </>
  );
}
