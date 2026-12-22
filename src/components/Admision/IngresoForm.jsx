"use client";
// Formulario único de ingreso (ocupar cama o atención sin cama).
// Paso 1: buscar el paciente (buscador general: padrón + historias clínicas, sin decir la cobertura;
//         o dentro de Privados, ART, PAMI u OS) o cargarlo a mano. Elegido o no, los datos quedan
//         editables: se pueden completar los que falten y cambiar la cobertura si estaba mal.
// Paso 2: datos del ingreso. Guarda el PACIENTE en el nodo de su cobertura (completa sin borrar)
//         y crea el INGRESO.
// No abre el formulario de ART ni genera su PDF: eso se hace desde Siniestros.
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/context/SessionContext";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import {
  TIPOS_INGRESO, onlyDigits, tieneDni,
  buscarPorDni, buscarEnCobertura, formDesdeExistente, buscarHC, resolverHC, guardarPaciente, crearIngreso,
  coberturaTexto, siniestrosPorDni,
} from "@/lib/ingresoUnico";
import { buscarGeneral, fichaPorDni, camposDesdeFicha } from "@/lib/buscadorGeneral";
import { dniCanon } from "@/lib/dni";
import { datosPacientePorDni } from "@/lib/pami/datosPorDni";
import PacienteCampos from "./PacienteCampos";
import s from "./admision.module.css";

const pad = (n) => String(n).padStart(2, "0");
function ahoraPartes() {
  const d = new Date();
  return { fecha: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hora: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function formInicial(tipoIngreso, cobertura = "") {
  const { fecha, hora } = ahoraPartes();
  return {
    tipoDoc: "DNI", documento: "", apellido: "", nombre: "", cobertura, tipoIngreso,
    sexo: "", nacimiento: "", telefono: "", calle: "", numero: "", piso: "", depto: "",
    localidad: "", provincia: "", cp: "", lugarNacimiento: "",
    famNombre: "", famParentezco: "", famTelefono: "",
    afiliado: "", obraSocial: "", artNombre: "", nroSiniestro: "", motivo: "AT", artId: "", pacienteKey: "",
    fechaIngreso: fecha, fechaDenuncia: fecha, horaIngreso: hora, medico: "", diagnostico: "", historiaClinica: "",
  };
}

/** Completa solo los campos vacíos del formulario. */
const completarVacios = (f, datos) => {
  const out = { ...f };
  for (const [k, v] of Object.entries(datos)) if (!String(out[k] ?? "").trim() && String(v ?? "").trim()) out[k] = v;
  return out;
};

/** Al guardar: el registro elegido solo se reutiliza si la cobertura sigue siendo la misma. */
export function formParaGuardar(f, origen) {
  const misma = origen && origen.cobertura === f.cobertura && f.cobertura !== "ART";
  // PAMI / OS / privados usan el DNI de clave: si se corrigió el DNI va a la ficha del DNI nuevo
  const key = misma ? String(origen.key || "") : "";
  const mismaClave = key && (key.startsWith("SD-") || !tieneDni(f) || dniCanon(key) === dniCanon(f.documento));
  return {
    ...f,
    artId: f.cobertura === "ART" ? f.artId : "",
    pacienteKey: mismaClave ? key : "",
  };
}

export function validarPaciente(f) {
  const e = {};
  if (!f.apellido.trim()) e.apellido = "Falta el apellido";
  if (!f.nombre.trim()) e.nombre = "Falta el nombre";
  if (!f.cobertura) e.cobertura = "Elegí la cobertura";
  if (f.tipoDoc === "DNI" && !tieneDni(f)) e.documento = "DNI inválido. Si no tiene, elegí otro tipo de documento.";
  if (f.tipoDoc === "PASAPORTE" && !f.documento.trim()) e.documento = "Falta el número de pasaporte";
  if (f.cobertura === "OS" && !f.obraSocial.trim()) e.obraSocial = "Falta la obra social";
  return e;
}

const FUENTES = [
  { id: "GENERAL", label: "Buscador general" },
  { id: "PRIVADO", label: "Privados" },
  { id: "ART", label: "ART" },
  { id: "PAMI", label: "PAMI" },
  { id: "OS", label: "Obra social" },
  { id: "MANUAL", label: "Cargar manual" },
];

const hcTexto = (g) => [g.hcPiso.length && `HC piso ${g.hcPiso.join(" / ")}`, g.hcUti.length && `HC UTI ${g.hcUti.join(" / ")}`].filter(Boolean).join(" · ");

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
  const [fuente, setFuente] = useState("GENERAL");
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState(null); // null = sin buscar
  const [buscando, setBuscando] = useState(true); // al abrir se cargan los últimos del buscador general
  const [textoBuscado, setTextoBuscado] = useState("");
  const [elegido, setElegido] = useState(null); // { texto, origen: { cobertura, key } | null }
  const [enFormulario, setEnFormulario] = useState(false);
  const [duplicados, setDuplicados] = useState(null); // mismo DNI ya cargado en alguna cobertura
  const [aviso, setAviso] = useState(""); // datos traídos de la HC / padrón al escribir el DNI
  const [siniestros, setSiniestros] = useState(null);
  const [germenes, setGermenes] = useState(false); // aislamiento (marca de la cama)
  const [hc, setHc] = useState(null); // { numero } | { siguiente }
  const [errores, setErrores] = useState({});
  // Carga manual: el DNI escrito ya está en el sistema -> se ofrece cargar todos sus datos.
  const [encontrado, setEncontrado] = useState(null); // { dni, nombre, hcs, datos, cuantos }
  const consulta = useRef(0); // descarta respuestas viejas del buscador
  const montado = useRef(false);

  // Al abrir: últimos pacientes del buscador general
  useEffect(() => {
    let vivo = true;
    buscarGeneral("")
      .then((r) => vivo && setResultados(r))
      .catch(() => vivo && setResultados([]))
      .finally(() => vivo && setBuscando(false));
    return () => { vivo = false; };
  }, []);

  const setVal = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const tipoHC = f.tipoIngreso === "UTI" ? "UTI" : "PISO";

  const cargarLista = async (fte, texto) => {
    const n = ++consulta.current;
    setBuscando(true);
    try {
      const r = fte === "GENERAL" ? await buscarGeneral(texto) : await buscarEnCobertura(fte, texto);
      if (n !== consulta.current) return; // llegó otra búsqueda después
      setResultados(r);
      setTextoBuscado(texto.trim());
    } catch (e) {
      if (n === consulta.current) notify.error("No se pudo buscar: " + (e.message || e));
    } finally {
      if (n === consulta.current) setBuscando(false);
    }
  };

  // Busca solo mientras se escribe (300 ms después de la última tecla); Enter busca al instante.
  useEffect(() => {
    if (!montado.current) { montado.current = true; return undefined; }
    if (fuente === "MANUAL" || q.trim().length === 1) return undefined;
    const t = setTimeout(() => cargarLista(fuente, q), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const reiniciar = () => {
    setElegido(null);
    setEnFormulario(false);
    setDuplicados(null);
    setAviso("");
    setSiniestros(null);
    setHc(null);
    setErrores({});
    setGermenes(false);
    setEncontrado(null);
  };

  const elegirFuente = (id) => {
    setFuente(id);
    setQ("");
    setResultados(null);
    reiniciar();
    setF(formInicial(tipoInicial, ["PRIVADO", "ART", "PAMI", "OS"].includes(id) ? id : ""));
    if (id === "MANUAL") setEnFormulario(true);
    else cargarLista(id, ""); // últimos cargados
  };

  const buscar = () => {
    if (q.trim().length === 1) return;
    return cargarLista(fuente, q);
  };

  const cargarSiniestros = async (dni) => {
    try {
      setSiniestros(await siniestrosPorDni(dni));
    } catch {
      setSiniestros(null);
    }
  };

  // Resultado de una cobertura: queda su registro como origen (se completa al guardar)
  const elegirDeCobertura = (r) => {
    reiniciar();
    const base = { ...formInicial(tipoInicial), fechaIngreso: f.fechaIngreso, horaIngreso: f.horaIngreso, ...formDesdeExistente(r) };
    if (r.cobertura !== "ART") base.pacienteKey = r.key;
    setF(base);
    setElegido({ texto: `${r.nombre}${r.detalle ? ` · ${r.detalle}` : ""}`, origen: { cobertura: r.cobertura, key: r.key } });
    setEnFormulario(true);
    if (r.cobertura === "ART" && base.documento) cargarSiniestros(base.documento);
    if (tieneDni(base)) previaHC(base.documento, tipoHC);
  };

  // Resultado del buscador general: trae los datos y la HC, la cobertura se elige ahora
  const elegirGeneral = async (g) => {
    reiniciar();
    setF({ ...formInicial(tipoInicial), fechaIngreso: f.fechaIngreso, horaIngreso: f.horaIngreso, ...camposDesdeFicha(g, tipoHC) });
    setElegido({ texto: [`${g.apellido} ${g.nombre}`.trim(), g.dni && `DNI ${g.dni}`, hcTexto(g)].filter(Boolean).join(" · "), origen: null });
    setEnFormulario(true);
    if (g.dni) previaHC(g.dni, tipoHC);
    if (g.dni) {
      try {
        const r = await buscarPorDni(g.dni);
        setDuplicados(r.length ? r : null);
      } catch {
        /* sin acceso */
      }
    }
  };

  // Sugerencia al escribir apellido y nombre: usa ese paciente (DNI, HC y datos) sin perder la cobertura
  // ni lo ya cargado del ingreso (ver components/SugerenciasPaciente).
  const usarSugerencia = async (g) => {
    setF((p) => ({ ...p, ...camposDesdeFicha(g, tipoHC) }));
    setElegido((e) => ({ texto: [`${g.apellido} ${g.nombre}`.trim(), g.dni && `DNI ${g.dni}`, hcTexto(g)].filter(Boolean).join(" · "), origen: e?.origen || null }));
    if (g.dni) previaHC(g.dni, tipoHC);
    if (g.dni) {
      try {
        const r = await buscarPorDni(g.dni);
        setDuplicados(r.length ? r : null);
      } catch {
        /* sin acceso */
      }
    }
  };

  // Al escribir el DNI: busca si ese paciente ya está en el sistema (padrón, HC, coberturas,
  // internaciones y cirugías) y ofrece cargar todos sus datos. No pisa lo ya escrito.
  const revisarDni = async (doc) => {
    const dni = dniCanon(doc);
    if (dni.length < 7) { setEncontrado(null); return; }
    try {
      const [ficha, dup, otros] = await Promise.all([
        fichaPorDni(dni).catch(() => null),
        buscarPorDni(dni).catch(() => []),
        datosPacientePorDni(dni).catch(() => ({ datos: {} })),
      ]);
      if (dniCanon(fRef.current.documento) !== dni) return; // cambió el DNI mientras buscaba
      setDuplicados(dup.length ? dup : null);
      const o = otros.datos || {};
      const conValor = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => String(v ?? "").trim()));
      // Lo de la ficha general (padrón + HC) manda; las coberturas, internaciones y cirugías completan lo que falta
      const datos = {
        ...conValor({
          nacimiento: o.fechaNacimiento, sexo: o.sexo, telefono: o.telefono, calle: o.domicilio,
          localidad: o.localidad, provincia: o.provincia, afiliado: o.afiliado,
          famNombre: o.famNombre, famParentezco: o.famParentezco, famTelefono: o.famTelefono,
        }),
        ...(ficha ? conValor(camposDesdeFicha(ficha, tipoHC)) : {}),
      };
      delete datos.documento;
      delete datos.tipoDoc;
      const nombre = ficha ? `${ficha.apellido} ${ficha.nombre}`.trim() : dup[0]?.nombre || "";
      const cuantos = Object.keys(datos).length;
      setEncontrado(nombre || cuantos ? { dni, nombre, hcs: ficha ? hcTexto(ficha) : "", datos, cuantos } : null);
      if (fRef.current.cobertura === "ART") cargarSiniestros(dni);
      previaHC(dni, tipoHC);
    } catch {
      /* sin acceso: se sigue con la carga manual */
    }
  };
  const alSalirDelDni = () => revisarDni(f.documento);

  const cargarEncontrado = () => {
    if (!encontrado) return;
    const antes = f;
    const nuevo = completarVacios(antes, encontrado.datos);
    const n = Object.keys(encontrado.datos).filter((k) => nuevo[k] !== antes[k]).length;
    setF(nuevo);
    setAviso(n
      ? `Se cargaron ${n} dato${n === 1 ? "" : "s"} de ${encontrado.nombre || "este paciente"}. Lo que ya habías escrito no se cambió; revisalo.`
      : "Los datos que tiene el sistema ya estaban escritos.");
    setEncontrado(null);
  };

  // Mientras se escribe el DNI en la carga manual (500 ms después de la última tecla)
  const fRef = useRef(f);
  useEffect(() => { fRef.current = f; });
  const dniEscrito = enFormulario && !elegido ? dniCanon(f.documento) : "";
  useEffect(() => {
    if (dniEscrito.length < 7) return undefined;
    const t = setTimeout(() => revisarDni(dniEscrito), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dniEscrito]);

  const alCambiarCobertura = (id) => {
    if (id === "ART" && tieneDni(f)) cargarSiniestros(f.documento);
    if (id !== "ART") setVal("artId", "");
  };

  // Vista previa de la HC (se resuelve sola al guardar: la existente del DNI o una nueva)
  const previaHC = async (doc, tipo) => {
    if (dniCanon(doc).length < 6) return setHc(null);
    try {
      const r = await buscarHC(doc, tipo);
      setHc(r);
      if (r.numero) setVal("historiaClinica", r.numero);
    } catch {
      setHc(null);
    }
  };

  const guardar = singleFlight("ing-guardar", async () => {
    const e = validarPaciente(f);
    if (!f.tipoIngreso) e.tipoIngreso = "Elegí el tipo de ingreso";
    setErrores(e);
    if (Object.keys(e).length) return notify.warning(Object.values(e)[0]);

    const dni = f.tipoDoc === "DNI" ? dniCanon(f.documento) : "";
    const otra = dni && camasOcupadas.find((c) => c.id !== cama?.id && dniCanon(c.paciente?.dni) === dni);
    if (otra && !window.confirm(`${f.apellido} ${f.nombre} ya figura en ${otra.nombre}. ¿Guardar igual?`)) return;

    try {
      // Historia clínica: la que ya tiene el DNI, la escrita (si existe se vincula) o una nueva
      const h = await resolverHC({
        dni: f.tipoDoc === "DNI" ? f.documento : "", apellido: f.apellido, nombre: f.nombre,
        manual: f.historiaClinica, tipo: tipoHC, usuario: quien,
      });
      if (h.escrito) notify.warning(`El paciente ya tenía la HC ${tipoHC} N° ${h.numero}: se usó esa en lugar de ${h.escrito}.`);
      else if (h.estado === "creada") notify.success(`Se creó la HC ${tipoHC} N° ${h.numero}.`);
      else if (h.estado === "vinculada") notify.info(`La HC N° ${h.numero} quedó vinculada al DNI.`);
      else if (h.estado === "manual") notify.warning(`La HC N° ${h.numero} no está en el registro de historias clínicas: se guardó como se escribió.`);
      setVal("historiaClinica", h.numero);
      const fx = formParaGuardar({ ...f, historiaClinica: h.numero }, elegido?.origen);
      const pacienteRef = await guardarPaciente(fx, quien);
      const ingresoId = await crearIngreso(fx, { pacienteRef, cama, usuario: quien });
      await onGuardado?.({
        origen: fx.cobertura,
        ref: pacienteRef.key,
        nodo: pacienteRef.nodo,
        ingresoId,
        nombre: `${fx.apellido} ${fx.nombre}`.trim().toUpperCase(),
        dni: f.tipoDoc === "DNI" ? onlyDigits(f.documento) : "",
        documento: f.tipoDoc === "DNI" ? "" : `${f.tipoDoc} ${f.documento}`.trim(),
        cobertura: coberturaTexto(fx),
        hc: h.numero,
        tipoIngreso: f.tipoIngreso,
        medico: f.medico.trim().toUpperCase(),
        diagnostico: f.diagnostico.trim().toUpperCase(),
        germenes: (cama && germenes) || undefined,
      });
    } catch (err) {
      console.error(err);
      notify.error("No se pudo guardar: " + (err.message || err));
    }
  });

  const campo = (k, label, { full, ...props } = {}) => (
    <label className={`${s.field} ${full ? s.full : ""}`}>
      {label}
      <input className={s.input} value={f[k]} onChange={(e) => setVal(k, e.target.value)} aria-invalid={Boolean(errores[k])} {...props} />
      {errores[k] && <span className={s.error}>{errores[k]}</span>}
    </label>
  );

  const etiqueta = (id) => (id === "PRIVADO" ? "P" : id);
  const buscador = fuente !== "MANUAL" && !enFormulario;

  return (
    <div className={s.section}>
      {/* 1. Paciente */}
      <div className={`${s.card} ${s.section}`}>
        <h3 className={s.sectionTitle}>1. Paciente</h3>
        <div className={s.tabs}>
          {FUENTES.map((x) => (
            <button key={x.id} type="button" className={`${s.btn} ${fuente === x.id ? s.btnActive : ""}`} onClick={() => elegirFuente(x.id)}>{x.label}</button>
          ))}
        </div>

        {buscador && (
          <>
            <form className={s.row} onSubmit={(e) => { e.preventDefault(); buscar(); }}>
              <input className={s.input} style={{ flex: "1 1 220px" }} autoFocus value={q} onChange={(e) => setQ(e.target.value)}
                placeholder={fuente === "GENERAL" ? "Apellido y nombre, DNI o N° de HC" : `Apellido, nombre o DNI en ${FUENTES.find((x) => x.id === fuente).label}`} />
              {buscando && <span className={s.muted}>Buscando...</span>}
            </form>
            {fuente === "GENERAL" && <div className={s.muted}>Busca en todos los pacientes y en las historias clínicas de piso y UTI. La cobertura se elige en el ingreso.</div>}
            {buscando && !resultados && <div className={s.muted}>Cargando pacientes...</div>}
            {resultados && (
              resultados.length === 0 ? (
                <div className={s.muted}>{textoBuscado ? "No se encontraron pacientes." : "Todavía no hay pacientes cargados."}</div>
              ) : (
                <div className={s.results}>
                  {!textoBuscado && <div className={s.muted}>Últimos {resultados.length} {fuente === "GENERAL" ? "modificados" : "cargados"}. Escribí para buscar entre todos.</div>}
                  {fuente === "GENERAL"
                    ? resultados.map((g) => (
                      <button key={g.id} type="button" className={s.result} onClick={() => elegirGeneral(g)}>
                        <span>
                          <b>{`${g.apellido} ${g.nombre}`.trim() || "(sin nombre)"}</b>
                          <span className={s.muted}> · {g.dni ? `DNI ${g.dni}` : "Sin DNI"}{hcTexto(g) ? ` · ${hcTexto(g)}` : ""}</span>
                        </span>
                        <span className={s.tag}>Elegir</span>
                      </button>
                    ))
                    : resultados.map((r) => (
                      <button key={r.key} type="button" className={s.result} onClick={() => elegirDeCobertura(r)}>
                        <span><b>{r.nombre}</b> {r.detalle && <span className={s.muted}>· {r.detalle}</span>}</span>
                        <span className={s.tag}>Elegir</span>
                      </button>
                    ))}
                </div>
              )
            )}
            <div className={s.row}>
              <span className={s.muted}>¿No está cargado?</span>
              <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => elegirFuente("MANUAL")}>Cargar manual</button>
            </div>
          </>
        )}

        {enFormulario && (
          <>
            {elegido && (
              <div className={`${s.result} ${s.item}`}>
                <span><b>{elegido.texto}</b></span>
                <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => { reiniciar(); setF(formInicial(tipoInicial)); }}>Buscar otro</button>
              </div>
            )}
            <PacienteCampos f={f} setF={setF} errores={errores} coberturaOriginal={elegido?.origen?.cobertura || ""}
              siniestros={siniestros} onDocumentoBlur={alSalirDelDni} onCobertura={alCambiarCobertura} onSugerencia={usarSugerencia}>
              {encontrado && !elegido && (
                <div className={s.notice}>
                  <b>Este paciente ya está cargado:</b> {encontrado.nombre || "sin nombre"} · DNI {encontrado.dni}
                  {encontrado.hcs ? ` · ${encontrado.hcs}` : ""}.{" "}
                  {encontrado.cuantos ? `El sistema tiene ${encontrado.cuantos} dato${encontrado.cuantos === 1 ? "" : "s"} suyos.` : ""}
                  <div className={s.row} style={{ marginTop: 8 }}>
                    {encontrado.cuantos > 0 && (
                      <button type="button" className={`${s.btn} ${s.btnActive}`} onClick={cargarEncontrado}>Cargar todos sus datos</button>
                    )}
                    <button type="button" className={`${s.btn} ${s.btnSm}`} onClick={() => setEncontrado(null)}>Ahora no</button>
                  </div>
                </div>
              )}
              {aviso && <div className={s.notice}>{aviso}</div>}
              {duplicados && !elegido?.origen && (
                <div className={s.results}>
                  <div className={s.muted}>Este DNI ya está cargado. Podés usar ese registro (se completa con lo que cargues):</div>
                  {duplicados.map((r) => (
                    <button key={`${r.cobertura}-${r.key}`} type="button" className={s.result} onClick={() => elegirDeCobertura(r)}>
                      <span><span className={s.tag}>{etiqueta(r.cobertura)}</span> <b>{r.nombre}</b> {r.detalle && <span className={s.muted}>· {r.detalle}</span>}</span>
                      <span className={s.tag}>Usar</span>
                    </button>
                  ))}
                </div>
              )}
            </PacienteCampos>
          </>
        )}
      </div>

      {/* 2. Ingreso */}
      {enFormulario && (
        <div className={`${s.card} ${s.section}`}>
          <h3 className={s.sectionTitle}>2. Ingreso</h3>
          {cama ? (
            <div className={s.muted}>{TIPOS_INGRESO.find((t) => t.id === cama.tipo)?.label} · {cama.habNombre} · {cama.nombre}</div>
          ) : (
            <div className={s.tabs}>
              {TIPOS_INGRESO.map((t) => (
                <button key={t.id} type="button" className={`${s.btn} ${f.tipoIngreso === t.id ? s.btnActive : ""}`} onClick={() => { setVal("tipoIngreso", t.id); setVal("historiaClinica", ""); if (tieneDni(f)) previaHC(f.documento, t.id === "UTI" ? "UTI" : "PISO"); }}>{t.label}</button>
              ))}
            </div>
          )}
          <div className={s.grid}>
            {campo("fechaIngreso", "Fecha", { type: "date" })}
            {campo("horaIngreso", "Hora", { type: "time" })}
            {campo("medico", "Médico solicitante")}
            {campo("diagnostico", "Diagnóstico / motivo", { full: true })}
            {campo("historiaClinica", `Historia clínica ${tipoHC === "UTI" ? "UTI" : "piso"}`, { placeholder: "Se asigna sola" })}
          </div>
          {cama && (
            <label className={`${s.checkGermen} ${germenes ? s.checkGermenOn : ""}`}>
              <input type="checkbox" checked={germenes} onChange={(e) => setGermenes(e.target.checked)} />
              🦠 Aislamiento
            </label>
          )}
          {hc?.numero ? (
            <div className={s.muted}>El paciente ya tiene la HC {tipoHC === "UTI" ? "UTI" : "piso"} N° {hc.numero}: se usa esa.</div>
          ) : hc?.siguiente && !f.historiaClinica.trim() ? (
            <div className={s.muted}>No tiene HC {tipoHC === "UTI" ? "UTI" : "piso"}: al guardar se crea con el próximo número (N° {hc.siguiente} aprox.).</div>
          ) : !f.historiaClinica.trim() ? (
            <div className={s.muted}>Al guardar se busca la HC por DNI; si no tiene, se crea una nueva. Escribí un número solo si es una HC vieja sin DNI.</div>
          ) : null}
        </div>
      )}

      <div className={s.row}>
        {enFormulario && <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={guardar}>{cama ? "Ocupar la cama" : "Guardar ingreso"}</button>}
        <button type="button" className={s.btn} onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}
