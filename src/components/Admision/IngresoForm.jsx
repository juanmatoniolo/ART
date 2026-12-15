"use client";
// Formulario único de ingreso (ocupar cama o atención sin cama).
// Paso 1: buscar el paciente en Privados, ART, PAMI u OS, o cargarlo a mano (datos mínimos).
// Paso 2: datos del ingreso. Guarda el PACIENTE (si es nuevo) en el nodo de su cobertura y crea el INGRESO.
// No abre el formulario de ART ni genera su PDF: eso se hace desde Siniestros.
import { useState } from "react";
import { ref, update } from "firebase/database";
import { db } from "@/lib/firebase";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import {
  ART_OPTIONS, COBERTURAS, TIPOS_INGRESO, onlyDigits, tieneDni,
  buscarPorDni, buscarEnCobertura, formDesdeExistente, buscarHC, crearHC, guardarPaciente, crearIngreso,
  coberturaTexto,
} from "@/lib/ingresoUnico";
import s from "./admision.module.css";
import FechaInput from "@/components/FechaInput/FechaInput";

const ahora = () => Date.now();
const pad = (n) => String(n).padStart(2, "0");
function ahoraPartes() {
  const d = new Date();
  return { fecha: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hora: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

function formInicial(tipoIngreso, cobertura = "") {
  const { fecha, hora } = ahoraPartes();
  return {
    tipoDoc: "DNI", documento: "", apellido: "", nombre: "", cobertura, tipoIngreso,
    sexo: "", nacimiento: "", telefono: "", calle: "", numero: "", piso: "", depto: "",
    localidad: "", provincia: "", cp: "", lugarNacimiento: "",
    famNombre: "", famParentezco: "", famTelefono: "",
    afiliado: "", obraSocial: "", artNombre: "", nroSiniestro: "", motivo: "AT", artId: "",
    fechaIngreso: fecha, fechaDenuncia: fecha, horaIngreso: hora, medico: "", diagnostico: "", historiaClinica: "",
  };
}

const FUENTES = [
  { id: "PRIVADO", label: "Privados" },
  { id: "ART", label: "ART" },
  { id: "PAMI", label: "PAMI" },
  { id: "OS", label: "Obra social" },
  { id: "MANUAL", label: "Cargar manual" },
];

/**
 * @param {object|null} cama   { id, nombre, habNombre, tipo: "PISO"|"UTI" } o null (sin cama)
 * @param {Array}  camasOcupadas camas ocupadas, para avisar si el paciente ya está internado
 * @param {(pac) => Promise} onGuardado recibe el resumen del paciente para la cama
 * @param {() => void} onCancelar
 */
export default function IngresoForm({ cama = null, camasOcupadas = [], onGuardado, onCancelar }) {
  const { usuario } = useSession();
  const quien = usuario?.nombre || usuario?.email || "sistema";
  const tipoInicial = cama ? cama.tipo : "AMBULATORIO";
  const [f, setF] = useState(() => formInicial(tipoInicial));
  const [fuente, setFuente] = useState("");
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState(null); // null = sin buscar
  const [buscando, setBuscando] = useState(false);
  const [textoBuscado, setTextoBuscado] = useState(""); // texto de la última búsqueda ("" = últimos cargados)
  const [existente, setExistente] = useState(null); // paciente elegido de la búsqueda
  const [duplicados, setDuplicados] = useState(null); // carga manual: mismo DNI ya cargado
  const [hc, setHc] = useState(null); // { numero } | { siguiente }
  const [errores, setErrores] = useState({});

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setVal = (k, v) => setF((p) => ({ ...p, [k]: v }));

  const cargarLista = async (cob, texto) => {
    setBuscando(true);
    try {
      setResultados(await buscarEnCobertura(cob, texto));
      setTextoBuscado(texto.trim());
    } catch (e) {
      notify.error("No se pudo buscar: " + (e.message || e));
    } finally {
      setBuscando(false);
    }
  };

  const elegirFuente = (id) => {
    setFuente(id);
    setQ("");
    setResultados(null);
    setExistente(null);
    setDuplicados(null);
    setHc(null);
    setErrores({});
    setF(formInicial(tipoInicial, id === "MANUAL" ? "" : id));
    if (id !== "MANUAL") cargarLista(id, ""); // muestra los últimos 30 cargados
  };

  // Vacío: vuelve a mostrar los últimos 30 cargados
  const buscar = () => {
    if (q.trim().length === 1) return notify.warning("Escribí al menos 2 letras del apellido o 3 números del DNI.");
    return cargarLista(fuente, q);
  };

  const elegir = (r) => {
    setExistente(r);
    setDuplicados(null);
    setHc(null);
    setF((p) => ({ ...formInicial(tipoInicial), fechaIngreso: p.fechaIngreso, horaIngreso: p.horaIngreso, ...formDesdeExistente(r) }));
  };

  const pasarAManual = () => {
    const cob = fuente;
    elegirFuente("MANUAL");
    setVal("cobertura", cob);
  };

  const revisarDuplicado = async () => {
    if (!tieneDni(f)) return;
    try {
      const r = await buscarPorDni(f.documento);
      setDuplicados(r.length ? r : null);
    } catch {
      /* sin acceso: se sigue con la carga manual */
    }
  };

  const tipoHC = f.tipoIngreso === "UTI" ? "UTI" : "PISO";
  const verHC = async () => {
    if (!tieneDni(f)) return notify.warning("La búsqueda de HC necesita el DNI.");
    try {
      const r = await buscarHC(f.documento, tipoHC);
      setHc(r);
      if (r.numero) setVal("historiaClinica", r.numero);
    } catch (e) {
      notify.error("No se pudo buscar la HC: " + (e.message || e));
    }
  };
  const nuevaHC = singleFlight("ing-hc", async () => {
    if (!f.apellido.trim() || !f.nombre.trim()) return notify.warning("Completá apellido y nombre antes de crear la HC.");
    if (!window.confirm(`¿Crear una historia clínica ${tipoHC} para ${f.apellido} ${f.nombre}?`)) return;
    try {
      const numero = await crearHC({ apellido: f.apellido, nombre: f.nombre, dni: f.documento, tipo: tipoHC, usuario: quien });
      setVal("historiaClinica", numero);
      setHc({ numero });
      notify.success(`HC ${tipoHC} N° ${numero} creada.`);
    } catch (e) {
      notify.error("No se pudo crear la HC: " + (e.message || e));
    }
  });

  const validar = () => {
    const e = {};
    if (!f.tipoIngreso) e.tipoIngreso = "Elegí el tipo de ingreso";
    if (existente) return e;
    if (!f.apellido.trim()) e.apellido = "Falta el apellido";
    if (!f.nombre.trim()) e.nombre = "Falta el nombre";
    if (!f.cobertura) e.cobertura = "Elegí la cobertura";
    if (f.tipoDoc === "DNI" && !tieneDni(f)) e.documento = "DNI inválido. Si no tiene, elegí otro tipo de documento.";
    if (f.tipoDoc === "PASAPORTE" && !f.documento.trim()) e.documento = "Falta el número de pasaporte";
    if (f.cobertura === "OS" && !f.obraSocial.trim()) e.obraSocial = "Falta la obra social";
    return e;
  };

  const guardar = singleFlight("ing-guardar", async () => {
    const e = validar();
    setErrores(e);
    if (Object.keys(e).length) return notify.warning(Object.values(e)[0]);

    const dni = f.tipoDoc === "DNI" ? onlyDigits(f.documento) : "";
    const otra = dni && camasOcupadas.find((c) => c.id !== cama?.id && onlyDigits(c.paciente?.dni) === dni);
    if (otra && !window.confirm(`${f.apellido} ${f.nombre} ya figura en ${otra.nombre}. ¿Guardar igual?`)) return;

    try {
      let pacienteRef;
      if (existente) {
        const path = COBERTURAS.find((c) => c.id === existente.cobertura).path;
        pacienteRef = { nodo: path, key: existente.key };
        // Si se le asignó HC y el paciente no la tenía, se guarda en su ficha (no en ART: su forma no la tiene)
        if (existente.cobertura !== "ART" && f.historiaClinica.trim() && !existente.datos?.historiaClinica) {
          await update(ref(db, `${path}/${existente.key}`), { historiaClinica: f.historiaClinica.trim().toUpperCase(), updatedAt: ahora() });
        }
      } else {
        pacienteRef = await guardarPaciente(f, quien);
      }
      const ingresoId = await crearIngreso(f, { pacienteRef, cama, usuario: quien });
      await onGuardado?.({
        origen: f.cobertura,
        ref: pacienteRef.key,
        nodo: pacienteRef.nodo,
        ingresoId,
        nombre: `${f.apellido} ${f.nombre}`.trim().toUpperCase(),
        dni,
        documento: f.tipoDoc === "DNI" ? "" : `${f.tipoDoc} ${f.documento}`.trim(),
        cobertura: coberturaTexto(f),
        hc: f.historiaClinica.trim(),
        tipoIngreso: f.tipoIngreso,
        medico: f.medico.trim().toUpperCase(),
        diagnostico: f.diagnostico.trim().toUpperCase(),
      });
    } catch (err) {
      console.error(err);
      notify.error("No se pudo guardar: " + (err.message || err));
    }
  });

  const campo = (k, label, { full, ...props } = {}) => (
    <label className={`${s.field} ${full ? s.full : ""}`}>
      {label}
      <input className={s.input} value={f[k]} onChange={set(k)} aria-invalid={Boolean(errores[k])} {...props} />
      {errores[k] && <span className={s.error}>{errores[k]}</span>}
    </label>
  );

  const etiqueta = (id) => (id === "PRIVADO" ? "P" : id);
  const listo = Boolean(existente) || fuente === "MANUAL";

  return (
    <div className={s.section}>
      {/* 1. Paciente */}
      <div className={`${s.card} ${s.section}`}>
        <h3 className={s.sectionTitle}>1. Buscar paciente en</h3>
        <div className={s.tabs}>
          {FUENTES.map((x) => (
            <button key={x.id} type="button" className={`${s.btn} ${fuente === x.id ? s.btnActive : ""}`} onClick={() => elegirFuente(x.id)}>{x.label}</button>
          ))}
        </div>

        {/* Búsqueda en una cobertura */}
        {fuente && fuente !== "MANUAL" && !existente && (
          <>
            <form className={s.row} onSubmit={(e) => { e.preventDefault(); buscar(); }}>
              <input className={s.input} style={{ flex: "1 1 220px" }} autoFocus value={q} onChange={(e) => setQ(e.target.value)}
                placeholder={`Apellido, nombre o DNI en ${FUENTES.find((x) => x.id === fuente).label}`} />
              <button type="submit" className={s.btn} disabled={buscando}>{buscando ? "Buscando..." : "Buscar"}</button>
            </form>
            {buscando && !resultados && <div className={s.muted}>Cargando pacientes...</div>}
            {resultados && (
              resultados.length === 0 ? (
                <div className={s.muted}>{textoBuscado ? "No se encontraron pacientes." : "Todavía no hay pacientes cargados."}</div>
              ) : (
                <div className={s.results}>
                  {!textoBuscado && <div className={s.muted}>Últimos {resultados.length} cargados. Escribí para buscar entre todos.</div>}
                  {resultados.map((r) => (
                    <button key={r.key} type="button" className={s.result} onClick={() => elegir(r)}>
                      <span><b>{r.nombre}</b> {r.detalle && <span className={s.muted}>· {r.detalle}</span>}</span>
                      <span className={s.tag}>Elegir</span>
                    </button>
                  ))}
                </div>
              )
            )}
            <div className={s.row}>
              <span className={s.muted}>¿No está cargado?</span>
              <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={pasarAManual}>Cargar manual</button>
            </div>
          </>
        )}

        {/* Paciente elegido */}
        {existente && (
          <div className={`${s.result} ${s.item}`}>
            <span><span className={s.tag}>{etiqueta(existente.cobertura)}</span> <b>{existente.nombre}</b> {existente.detalle && <span className={s.muted}>· {existente.detalle}</span>}</span>
            <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => setExistente(null)}>Cambiar</button>
          </div>
        )}

        {/* Carga manual (datos mínimos) */}
        {fuente === "MANUAL" && (
          <>
            <div className={s.grid}>
              <label className={s.field}>
                Tipo de documento
                <select className={s.select} value={f.tipoDoc} onChange={(e) => { setVal("tipoDoc", e.target.value); setDuplicados(null); }}>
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
                    onBlur={revisarDuplicado} />
                  {errores.documento && <span className={s.error}>{errores.documento}</span>}
                </label>
              )}
              {campo("apellido", "Apellido *")}
              {campo("nombre", "Nombre *")}
            </div>
            {f.tipoDoc === "SIN" && <div className={s.muted}>Se guarda con una clave provisoria. El documento se puede completar después.</div>}

            {duplicados && (
              <div className={s.results}>
                <div className={s.notice}>Este DNI ya está cargado. Elegí uno para usarlo:</div>
                {duplicados.map((r) => (
                  <button key={`${r.cobertura}-${r.key}`} type="button" className={s.result} onClick={() => elegir(r)}>
                    <span><span className={s.tag}>{etiqueta(r.cobertura)}</span> <b>{r.nombre}</b> {r.detalle && <span className={s.muted}>· {r.detalle}</span>}</span>
                    <span className={s.tag}>Usar</span>
                  </button>
                ))}
              </div>
            )}

            <div className={s.field}>
              Cobertura *
              <div className={s.tabs}>
                {COBERTURAS.map((c) => (
                  <button key={c.id} type="button" className={`${s.btn} ${f.cobertura === c.id ? s.btnActive : ""}`} onClick={() => setVal("cobertura", c.id)}>{c.label}</button>
                ))}
              </div>
              {errores.cobertura && <span className={s.error}>{errores.cobertura}</span>}
            </div>
            {f.cobertura && f.cobertura !== "PRIVADO" && (
              <div className={s.grid}>
                {f.cobertura === "ART" && (
                  <label className={s.field}>
                    ART
                    <select className={s.select} value={f.artNombre} onChange={set("artNombre")}>
                      <option value="">Sin definir</option>
                      {ART_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </label>
                )}
                {f.cobertura === "OS" && campo("obraSocial", "Obra social *")}
                {(f.cobertura === "OS" || f.cobertura === "PAMI") && campo("afiliado", "N° de afiliado")}
              </div>
            )}
            {f.cobertura === "ART" && <div className={s.muted}>Los datos del siniestro se completan después desde Siniestros ART.</div>}

            <details>
              <summary className={s.muted} style={{ cursor: "pointer" }}>Más datos del paciente (opcional)</summary>
              <div className={s.grid} style={{ marginTop: 8 }}>
                <label className={s.field}>
                  Sexo
                  <select className={s.select} value={f.sexo} onChange={set("sexo")}>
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
                {campo("localidad", "Localidad")}
                {campo("famNombre", "Familiar o contacto")}
                {campo("famTelefono", "Teléfono del familiar", { inputMode: "tel" })}
              </div>
            </details>
          </>
        )}
      </div>

      {/* 2. Ingreso */}
      {listo && (
        <div className={`${s.card} ${s.section}`}>
          <h3 className={s.sectionTitle}>2. Ingreso</h3>
          {cama ? (
            <div className={s.muted}>{TIPOS_INGRESO.find((t) => t.id === cama.tipo)?.label} · {cama.habNombre} · {cama.nombre}</div>
          ) : (
            <div className={s.tabs}>
              {TIPOS_INGRESO.map((t) => (
                <button key={t.id} type="button" className={`${s.btn} ${f.tipoIngreso === t.id ? s.btnActive : ""}`} onClick={() => setVal("tipoIngreso", t.id)}>{t.label}</button>
              ))}
            </div>
          )}
          <div className={s.grid}>
            {campo("fechaIngreso", "Fecha", { type: "date" })}
            {campo("horaIngreso", "Hora", { type: "time" })}
            {campo("medico", "Médico solicitante")}
            {campo("diagnostico", "Diagnóstico / motivo", { full: true })}
            {campo("historiaClinica", "Historia clínica")}
            {tieneDni(f) && (
              <div className={s.field}>
                &nbsp;
                <button type="button" className={s.btn} onClick={verHC}>Buscar HC {tipoHC === "UTI" ? "UTI" : ""}</button>
              </div>
            )}
          </div>
          {hc?.numero && <div className={s.muted}>HC encontrada: N° {hc.numero}</div>}
          {hc?.siguiente && (
            <div className={s.row}>
              <span className={s.muted}>No tiene HC {tipoHC}. El próximo número es {hc.siguiente}.</span>
              <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={nuevaHC}>Crear HC</button>
            </div>
          )}
        </div>
      )}

      <div className={s.row}>
        {listo && <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={guardar}>{cama ? "Ocupar la cama" : "Guardar ingreso"}</button>}
        <button type="button" className={s.btn} onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}
