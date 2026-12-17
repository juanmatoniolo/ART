"use client";
import { getShared } from "@/lib/dbCache";
import { reservarNumeroHC, proximoNumeroHC } from "@/lib/hcNumero";
import { mismoDni, dniBuscable, dniCanon } from "@/lib/dni";
import { notify } from "@/lib/notify";

import { DB_URL } from "@/lib/config";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { db } from "@/lib/firebase";
import { push, ref, set, get, child } from "firebase/database";
import { getSession } from "@/utils/session";
import { guardarPacienteCX, guardarCirugiaSinDuplicar } from "@/lib/cxPaciente";
import { formDeCirugia, formEnBlanco, imprimirCX, payloadDeCirugia, pdfCX } from "@/lib/cxRegistros";
import { imprimirPdf } from "@/lib/imprimirPdf";
import { creadoPorDe } from "@/lib/fojaDueno";
import { useSession } from "@/context/SessionContext";
import { normalizarFecha } from "@/lib/fechas";
import styles from "./cx-common.module.css";

// ── Componentes ──
import FormularioCX from "./_components/FormularioCX";
import SolicitudesTab from "./_components/SolicitudesTab";
import PacienteSelector from "@/components/PacienteCoberturaSelector/PacienteCoberturaSelector"; // ART, PAMI, OS y privados
import {
  ModalEstudio, ModalRealizacion, ModalEdicion, ModalFicha,
} from "./_components/Modales";

// ── Helpers ──
import {
  isCanonCX, isCanonDoctor, isCanonApellido, isCanonNombre, isCanonDNI,
  isCanonEdad, isCanonEdadPaciente, isCanonDia, isCanonMes, isCanonAnio,
  isCanonLocalidad, isCanonProvincia, isCanonDomicilioPaciente,
  isCanonNacimientoPaciente, isCanonHCPaciente, isCanonART, isCanonTelefono,
  isCanonNombresPaciente, isCanonServicio, isCanonEdadPacienteUI,
  isCanonDiaInt, isCanonMesInt, isCanonAnioInt, isCanonFamiliarNombre,
  isCanonFamiliarParentezco, isCanonFamiliarTelefono, isCanonDocumento,
  isCanonHabitacionCama, loadSuggestions, saveSuggestions, addSuggestion,
  computeAgeYears, formatNumberWithThousands, generateSafeFilename,
  onlyDigits, parseHCNumber,
} from "./_utils/helpers";

// ── Constantes ──
const MAPPING_URL = "/mappings/cd-campos_fields_rects.json";
const CIRUGIAS_DB_URL = `${DB_URL}/cirugias`;

const HC_PATH = "historias-clinicas";
const COUNTER_GENERAL_PATH = "counters/historias-clinicas/lastNumber";

export default function Page() {
  const router = useRouter();
  const { usuario: usuarioSesion } = useSession();

  // ── Estados formulario ──
  const [loading, setLoading] = useState(true);
  const [mapping, setMapping] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({});
  const [suggestions, setSuggestions] = useState({});

  const [selectedPaciente, setSelectedPaciente] = useState(null);

  const [fechaEstimada, setFechaEstimada] = useState("");
  const [saving, setSaving] = useState(false);
  const [mensajeExito, setMensajeExito] = useState("");

  // ── HC lookup ──
  const [hcLookup, setHcLookup] = useState({
    loading: false, searched: false, dni: "", match: null, nextNumber: null, loadingNext: false,
  });
  const lastLookupDniRef = useRef("");
  const [creatingHc, setCreatingHc] = useState(false);

  // ── Estados generales ──
  const [activeTab, setActiveTab] = useState("form");
  const [enEdicion, setEnEdicion] = useState(null); // cirugía guardada que se está editando
  const [recienGuardada, setRecienGuardada] = useState(null); // para imprimirla sin volver a buscarla

  // ── Estados programadas ──
  const [cirugias, setCirugias] = useState([]);
  const [loadingCirugias, setLoadingCirugias] = useState(true);

  const [modalRealizar, setModalRealizar] = useState(null);
  const [modalEditar, setModalEditar] = useState(null);
  const [modalFicha, setModalFicha] = useState(null);
  const [modalEstudio, setModalEstudio] = useState(null);

  // ── Carga de mapping ──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setLoading(true);
        setError("");

        const res = await fetch(MAPPING_URL, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!alive) return;
        setMapping(json);

      } catch (e) {
        if (alive) setError(e?.message || "Error cargando datos");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  // Construir canonical
  const canonical = useMemo(() => {
    if (!mapping) return null;
    const canonicalToInternal = {};
    const internalToCanonical = {};
    for (const internalName of Object.keys(mapping)) {
      const canon = (internalName || "")
        .toLowerCase().trim().replace(/\s+/g, "-").replace(/[()]/g, "")
        .replace(/__\d+$/g, "").replace(/-\d+$/g, "");
      internalToCanonical[internalName] = canon;
      if (!canonicalToInternal[canon]) canonicalToInternal[canon] = [];
      canonicalToInternal[canon].push(internalName);
    }
    for (const k of Object.keys(canonicalToInternal)) {
      canonicalToInternal[k] = Array.from(new Set(canonicalToInternal[k])).sort();
    }
    return { canonicalToInternal, internalToCanonical };
  }, [mapping]);

  const canonKeys = useMemo(() => (canonical ? Object.keys(canonical.canonicalToInternal) : []), [canonical]);

  const canonCX = useMemo(() => canonKeys.find(isCanonCX), [canonKeys]);
  const canonDoctor = useMemo(() => canonKeys.find(isCanonDoctor), [canonKeys]);
  const canonApellido = useMemo(() => canonKeys.find(isCanonApellido), [canonKeys]);
  const canonNombre = useMemo(() => canonKeys.find(isCanonNombre), [canonKeys]);
  const canonDNI = useMemo(() => canonKeys.find(isCanonDNI), [canonKeys]);
  const canonEdad = useMemo(() => canonKeys.find(isCanonEdad), [canonKeys]);
  const canonEdadPaciente = useMemo(() => canonKeys.find(isCanonEdadPaciente), [canonKeys]);
  const canonDia = useMemo(() => canonKeys.find(isCanonDia), [canonKeys]);
  const canonMes = useMemo(() => canonKeys.find(isCanonMes), [canonKeys]);
  const canonAnio = useMemo(() => canonKeys.find(isCanonAnio), [canonKeys]);
  const canonLocalidad = useMemo(() => canonKeys.find(isCanonLocalidad), [canonKeys]);
  const canonProvincia = useMemo(() => canonKeys.find(isCanonProvincia), [canonKeys]);
  const canonDomicilioPaciente = useMemo(() => canonKeys.find(isCanonDomicilioPaciente), [canonKeys]);
  const canonNacimientoPaciente = useMemo(() => canonKeys.find(isCanonNacimientoPaciente), [canonKeys]);
  const canonHCPaciente = useMemo(() => canonKeys.find(isCanonHCPaciente), [canonKeys]);
  const canonNombres = useMemo(() => canonKeys.find(isCanonNombresPaciente), [canonKeys]);
  const canonServicio = useMemo(() => canonKeys.find(isCanonServicio), [canonKeys]);
  const canonART = useMemo(() => canonKeys.find(isCanonART), [canonKeys]);
  const canonTelefono = useMemo(() => canonKeys.find(isCanonTelefono), [canonKeys]);

  // Inicializar formulario
  useEffect(() => {
    if (!canonical || !mapping) return;
    const initial = {};
    for (const k of Object.keys(canonical.canonicalToInternal).sort((a, b) => a.localeCompare(b, "es"))) initial[k] = "";
    if (Object.keys(mapping).some(k => k.includes("masculino-paciente") || k.includes("femenino-paciente"))) initial["sexo"] = "";
    if (Object.keys(canonical.canonicalToInternal).some(isCanonServicio)) initial["servicio"] = "PISO";

    // FORZAMOS PAMI POR DEFECTO
    if (canonART) initial[canonART] = "PAMI";

    initial.__familiarNombre = "";
    initial.__familiarParentezco = "";
    initial.__familiarTelefono = "";
    initial.__hcExtra = "";
    initial.__artOtra = "";
    initial.__habitacionCama = "";
    initial.__afiliadoPaciente = "";

    setForm(initial);
  }, [canonical, mapping]);

  // Sugerencias iniciales
  useEffect(() => {
    if (!canonical) return;
    let seeded = loadSuggestions();
    if (canonLocalidad) seeded = addSuggestion(seeded, canonLocalidad, "CHAJARÍ");
    if (canonProvincia) seeded = addSuggestion(seeded, canonProvincia, "ENTRE RIOS");
    if (canonNacimientoPaciente) {
      seeded = addSuggestion(seeded, canonNacimientoPaciente, "CHAJARÍ, ENTRE RIOS");
      seeded = addSuggestion(seeded, canonNacimientoPaciente, "CONCORDIA, ENTRE RIOS");
      seeded = addSuggestion(seeded, canonNacimientoPaciente, "PARANÁ, ENTRE RIOS");
    }
    setSuggestions(seeded);
    saveSuggestions(seeded);
    setForm((prev) => {
      const out = { ...prev };
      let changed = false;
      if (canonLocalidad && !(out?.[canonLocalidad] ?? "").toString().trim()) { out[canonLocalidad] = "CHAJARÍ"; changed = true; }
      if (canonProvincia && !(out?.[canonProvincia] ?? "").toString().trim()) { out[canonProvincia] = "ENTRE RIOS"; changed = true; }
      return changed ? out : prev;
    });
  }, [canonical, canonLocalidad, canonProvincia, canonNacimientoPaciente]);

  // Sugerencias de médicos
  useEffect(() => {
    if (!canonDoctor) return;
    let seeded = loadSuggestions();
    const doctoresLista = ["BRARDA AGUSTIN", "CANAGLIA GUSTAVO", "CIANCIOSI SEBASTIAN", "DEL PUERTO RODRIGO", "GIMENEZ MARTIN", "PERTUS DIEGO"];
    doctoresLista.forEach((dr) => { seeded = addSuggestion(seeded, canonDoctor, dr); });
    setSuggestions(seeded);
    saveSuggestions(seeded);
  }, [canonDoctor]);

  // Precargar datos del paciente seleccionado
  useEffect(() => {
    if (selectedPaciente) {
      const newForm = { ...form };
      if (canonApellido) newForm[canonApellido] = selectedPaciente.apellido || "";
      if (canonNombre) newForm[canonNombre] = selectedPaciente.nombre || "";
      if (canonDNI) newForm[canonDNI] = selectedPaciente.dni || "";
      if (canonTelefono && selectedPaciente.telefono) newForm[canonTelefono] = selectedPaciente.telefono;
      if (canonDomicilioPaciente && selectedPaciente.domicilio) newForm[canonDomicilioPaciente] = selectedPaciente.domicilio;
      if (canonLocalidad && selectedPaciente.localidad) newForm[canonLocalidad] = selectedPaciente.localidad;
      if (canonProvincia && selectedPaciente.provincia) newForm[canonProvincia] = selectedPaciente.provincia;
      if (selectedPaciente.sexo) newForm.sexo = selectedPaciente.sexo;

      if (selectedPaciente.fechaNacimiento) {
        const [y, m, d] = selectedPaciente.fechaNacimiento.split("-");
        if (canonDia) newForm[canonDia] = d || "";
        if (canonMes) newForm[canonMes] = m || "";
        if (canonAnio) newForm[canonAnio] = y || "";
      }

      if (selectedPaciente.afiliado) newForm.__afiliadoPaciente = selectedPaciente.afiliado;
      if (canonART) newForm[canonART] = selectedPaciente.coberturaNombre || "PAMI";

      if (selectedPaciente.familiar) {
        newForm.__familiarNombre = selectedPaciente.familiar.nombre || "";
        newForm.__familiarParentezco = selectedPaciente.familiar.parentezco || "";
        newForm.__familiarTelefono = selectedPaciente.familiar.telefono || "";
      }

      if (selectedPaciente.historiaClinica) newForm.__hcExtra = selectedPaciente.historiaClinica;

      setForm(newForm);
      if (selectedPaciente.dni) {
        lastLookupDniRef.current = "";
        lookupDniInHC(onlyDigits(selectedPaciente.dni));
      }
    }
  }, [selectedPaciente, canonical]);

  function setValue(name, value) { setForm((prev) => ({ ...prev, [name]: value })); }
  function commitSuggestion(canonName, value) {
    const nextSug = addSuggestion(suggestions, canonName, value);
    if (nextSug === suggestions) return;
    setSuggestions(nextSug); saveSuggestions(nextSug);
  }

  const edadCalculada = useMemo(() => {
    const d = canonDia ? form?.[canonDia] : "";
    const m = canonMes ? form?.[canonMes] : "";
    const y = canonAnio ? form?.[canonAnio] : "";
    return computeAgeYears(d, m, y);
  }, [form, canonDia, canonMes, canonAnio]);

  useEffect(() => {
    const next = edadCalculada ? `${edadCalculada} años` : "";
    if (!canonEdad && !canonEdadPaciente) return;
    setForm((prev) => {
      let changed = false;
      const out = { ...prev };
      if (canonEdad && (out?.[canonEdad] ?? "") !== next) { out[canonEdad] = next; changed = true; }
      if (canonEdadPaciente && (out?.[canonEdadPaciente] ?? "") !== next) { out[canonEdadPaciente] = next; changed = true; }
      return changed ? out : prev;
    });
  }, [edadCalculada, canonEdad, canonEdadPaciente]);

  function generateFilename(type) {
    const apellido = canonApellido ? (form?.[canonApellido] ?? "").toString().trim() : "";
    const nombre = canonNombre ? (form?.[canonNombre] ?? "").toString().trim() : "";
    const baseName = apellido && nombre ? `${apellido} ${nombre}` : apellido || nombre || "Paciente";
    const safeName = generateSafeFilename(baseName);
    return !safeName || safeName.trim() === "" ? `Paciente-${type}-${Date.now()}` : `${safeName}-${type}`;
  }

  // ══════════════════════════════════════════════════════════════
  // HC LOOKUP
  // ══════════════════════════════════════════════════════════════
  const calcularProximoNumeroHC = async () => proximoNumeroHC("PISO"); // último número cargado + 1

  const lookupDniInHC = async (dniDigits) => {
    if (!dniDigits || !dniBuscable(dniDigits)) return;
    if (lastLookupDniRef.current === dniDigits) return;
    lastLookupDniRef.current = dniDigits;

    setHcLookup({ loading: true, searched: false, dni: dniDigits, match: null, nextNumber: null, loadingNext: false });

    try {
      const snap = await getShared(HC_PATH);
      const matchesDni = (itemDniRaw) => mismoDni(itemDniRaw, dniDigits);

      let match = null;
      if (snap.exists()) {
        for (const [id, v] of Object.entries(snap.val())) {
          if (matchesDni(v.dni || v.documento)) {
            match = { id, nombre_apellido: v.nombre_apellido || v.nombre || "", dni: v.dni || v.documento || "", historia_clinica: v.historia_clinica || v.historia_clinica_1 || "" };
            break;
          }
        }
      }

      setHcLookup({ loading: false, searched: true, dni: dniDigits, match, nextNumber: null, loadingNext: !match });

      if (!match) {
        try {
          const next = await calcularProximoNumeroHC();
          setHcLookup((prev) => ({ ...prev, nextNumber: next, loadingNext: false }));
        } catch (err) {
          setHcLookup((prev) => ({ ...prev, loadingNext: false }));
        }
      }
    } catch (err) {
      setHcLookup({ loading: false, searched: true, dni: dniDigits, match: null, nextNumber: null, loadingNext: false });
    }
  };

  const handleDNIBlur = (rawDni) => {
    const digits = onlyDigits(rawDni);
    if (dniBuscable(digits)) lookupDniInHC(digits);
  };

  const forceLookupDni = () => {
    const digits = onlyDigits(canonDNI ? form?.[canonDNI] : "");
    if (!dniBuscable(digits)) return notify("Ingresá el DNI (6 a 8 dígitos) o el CUIL");
    lastLookupDniRef.current = "";
    lookupDniInHC(digits);
  };

  const aplicarHistoriaClinica = (hc) => {
    if (!hc) return;
    const numero = String(hc.historia_clinica || "");
    if (canonHCPaciente) setValue(canonHCPaciente, numero);
    setValue("__hcExtra", numero);

    const partes = (hc.nombre_apellido || "").split(",").map((s) => s.trim());
    if (partes[0] && canonApellido && !(form[canonApellido] || "").trim()) setValue(canonApellido, partes[0]);
    if (partes[1] && canonNombre && !(form[canonNombre] || "").trim()) setValue(canonNombre, partes[1]);

    setMensajeExito(`HC #${numero} aplicada al formulario.`);
    setTimeout(() => setMensajeExito(""), 3000);
  };

  const crearHistoriaClinica = async () => {
    const dniDigits = onlyDigits(canonDNI ? form?.[canonDNI] : "");
    if (!dniBuscable(dniDigits)) return notify("Ingresá el DNI (6 a 8 dígitos) o el CUIL");
    const apellido = canonApellido ? form?.[canonApellido] : "";
    const nombre = canonNombre ? form?.[canonNombre] : "";
    if (!apellido || !nombre) return notify("Completá apellido y nombre antes de crear la HC");

    const numeroPreview = hcLookup.nextNumber ? ` (se asignará el N° ${hcLookup.nextNumber})` : "";
    const ok = window.confirm(`¿Crear una nueva historia clínica PISO para "${apellido} ${nombre}" (DNI ${dniDigits})${numeroPreview}?`);
    if (!ok) return;

    setCreatingHc(true);
    try {
      const newNumber = await reservarNumeroHC("PISO");
      const session = (typeof getSession === "function" && getSession()) || {};
      const userName = session.user || session.usuario || session.nombre || "sistema";
      const userKey = session.id || session.key || "";
      const now = Date.now();
      const newRefCorrect = push(ref(db, HC_PATH));
      const nombreCompleto = `${apellido} ${nombre}`.trim().toUpperCase();

      await set(newRefCorrect, {
        nombre_apellido: nombreCompleto,
        dni: dniCanon(dniDigits) || dniDigits,
        historia_clinica: newNumber,
        alertas: [],
        createdBy: userName, createdByUserKey: userKey, createdAt: now,
        modifiedBy: userName, modifiedByUserKey: userKey, modifiedAt: now,
      });

      if (canonHCPaciente) setValue(canonHCPaciente, newNumber);
      setValue("__hcExtra", newNumber);
      lastLookupDniRef.current = "";
      await lookupDniInHC(dniDigits);
      setMensajeExito(`✅ HC PISO #${newNumber} creada correctamente`);
      setTimeout(() => setMensajeExito(""), 4000);
    } catch (err) {
      console.error("Error creando HC:", err);
      notify("No se pudo crear la historia clínica.");
    } finally {
      setCreatingHc(false);
    }
  };

  // ══════════════════════════════════════════════════════════════
  // PDF vía API
  // ══════════════════════════════════════════════════════════════

  function buildPdfPayloadFromForm() {
    const formularioLimpio = {};
    Object.keys(form).forEach((k) => { if (!k.startsWith("__")) formularioLimpio[k] = form[k]; });

    const hcFromForm = form?.__hcExtra || (canonHCPaciente ? form?.[canonHCPaciente] || "" : "");
    const dniValue = canonDNI ? form?.[canonDNI] || "" : "";
    const lugarNacimientoValue = canonNacimientoPaciente ? form?.[canonNacimientoPaciente] || "" : "";

    return {
      pacienteDatos: {
        apellido: canonApellido ? form?.[canonApellido] || "" : "",
        nombre: canonNombre ? form?.[canonNombre] || "" : "",
        dni: dniValue,
        afiliadoPaciente: form?.__afiliadoPaciente || "",
        edad: edadCalculada || "",
        sexo: form?.sexo || "",
        fechaNacimiento: form?.[canonAnio] && form?.[canonMes] && form?.[canonDia] ? `${form[canonAnio]}-${String(form[canonMes]).padStart(2, "0")}-${String(form[canonDia]).padStart(2, "0")}` : "",
        localidad: canonLocalidad ? form?.[canonLocalidad] || "" : "",
        provincia: canonProvincia ? form?.[canonProvincia] || "" : "",
        domicilio: canonDomicilioPaciente ? form?.[canonDomicilioPaciente] || "" : "",
        telefono: canonTelefono ? form?.[canonTelefono] || "" : "",
        historiaClinica: hcFromForm,
        habitacionCama: form?.__habitacionCama || "",
        lugarNacimiento: lugarNacimientoValue,
      },
      familiar: {
        nombre: form?.__familiarNombre || "",
        parentezco: form?.__familiarParentezco || "",
        telefono: form?.__familiarTelefono || "",
      },
      formulario: formularioLimpio,
      fechaEstimada: fechaEstimada || "",
      fechaCirugia: (() => {
        if (!fechaEstimada) return null;
        const [y, m, d] = fechaEstimada.split("-");
        return { dia: d || "", mes: m || "", anio: y || "" };
      })(),
      servicio: "PISO",
      habitacionCama: form?.__habitacionCama || "",
      lugarNacimiento: lugarNacimientoValue,
    };
  }

  // Abre el cuadro de impresión con los datos que están en pantalla
  async function imprimirHoja(type) {
    try {
      setError("");
      await imprimirCX(buildPdfPayloadFromForm(), type, `${generateFilename(type)}.pdf`);
    } catch (e) {
      setError(e?.message || "Error al generar el PDF");
      console.error(e);
    }
  }

  // Genera el frente, guarda y abre la impresión. El dorso se imprime desde el aviso de guardado
  // (son dos trabajos de impresión: hay que dar vuelta las hojas en el medio).
  async function guardarEImprimir() {
    const apellido = canonApellido ? form[canonApellido] : "";
    const nombre = canonNombre ? form[canonNombre] : "";
    if (!apellido || !nombre) return notify("Por favor complete al menos apellido y nombre del paciente");
    const nombreArchivo = `${generateFilename("Frente")}.pdf`;
    setSaving(true);
    let frente;
    try {
      frente = await pdfCX(buildPdfPayloadFromForm(), "Frente", nombreArchivo);
    } catch (e) {
      console.error(e);
      setSaving(false);
      return notify.error("No se pudo generar el PDF; la cirugía no se guardó.");
    }
    if (await guardarCX()) imprimirPdf(frente, nombreArchivo);
  }

  const imprimirGuardada = async (type) => {
    const pd = recienGuardada.pacienteDatos;
    try {
      await imprimirCX(payloadDeCirugia(recienGuardada), type, `${generateSafeFilename(`${pd.apellido} ${pd.nombre}`)}-${type}.pdf`);
    } catch (e) {
      console.error(e);
      notify.error(`No se pudo imprimir: ${e.message || e}`);
    }
  };

  // ── Guardar cirugía ──
  async function guardarCX(optionalData = null) {
    let fecha = fechaEstimada;
    let formData = form;
    let pacienteId = selectedPaciente?.id || null;

    if (optionalData) {
      fecha = optionalData.fechaEstimada || fecha;
      formData = optionalData.formulario || formData;
      pacienteId = optionalData.pacienteId || pacienteId;
    }

    const apellido = canonApellido ? formData[canonApellido] : "";
    const nombre = canonNombre ? formData[canonNombre] : "";
    if (!apellido || !nombre) return notify("Por favor complete al menos apellido y nombre del paciente");

    setSaving(true);
    try {
      const formularioLimpio = {};
      Object.keys(formData).forEach((k) => { if (!k.startsWith("__")) formularioLimpio[k] = formData[k]; });

      const hcValue = formData.__hcExtra || (canonHCPaciente ? formData[canonHCPaciente] || "" : "");
      const dniValue = formData[canonDNI] || "";
      const lugarNacimientoValue = canonNacimientoPaciente ? formData[canonNacimientoPaciente] || "" : "";

      const fechaCirugia = (() => {
        if (!fecha) return { dia: "", mes: "", anio: "" };
        const [y, m, d] = fecha.split("-");
        return { dia: d || "", mes: m || "", anio: y || "" };
      })();

      const data = {
        pacienteId,
        pacienteDatos: {
          apellido, nombre,
          dni: dniValue,
          afiliado: dniValue,
          afiliadoPaciente: formData.__afiliadoPaciente || "",
          fechaNacimiento: formData[canonAnio] && formData[canonMes] && formData[canonDia] ? `${formData[canonAnio]}-${formData[canonMes]}-${formData[canonDia]}` : "",
          edad: edadCalculada,
          sexo: formData.sexo,
          localidad: formData[canonLocalidad] || "",
          provincia: formData[canonProvincia] || "",
          domicilio: formData[canonDomicilioPaciente] || "",
          telefono: formData[canonTelefono] || "",
          historiaClinica: hcValue,
          habitacionCama: formData.__habitacionCama || "",
          lugarNacimiento: lugarNacimientoValue,
          familiar: {
            nombre: formData.__familiarNombre || "",
            parentezco: formData.__familiarParentezco || "",
            telefono: formData.__familiarTelefono || "",
          },
        },
        fechaEstimada: fecha || "",
        fechaCirugia,
        formulario: formularioLimpio,
        realizada: false,
        creadoPor: creadoPorDe(usuarioSesion),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      // Paciente: se crea en su cobertura si no existe; si existe se completan solo sus datos vacíos
      const ses = (typeof getSession === "function" && getSession()) || {};
      const usuario = ses.user || ses.usuario || ses.nombre || "sistema";
      let avisoPaciente = "";
      try {
        const pd = data.pacienteDatos;
        // Al editar sin DNI no se toca el paciente: no hay con qué encontrarlo y se duplicaría
        if (enEdicion && !dniBuscable(pd.dni)) throw new Error("sin DNI");
        const rp = await guardarPacienteCX({
          apellido: pd.apellido, nombre: pd.nombre, dni: pd.dni, sexo: pd.sexo,
          fechaNacimiento: normalizarFecha(pd.fechaNacimiento) || "", telefono: pd.telefono, domicilio: pd.domicilio,
          localidad: pd.localidad, provincia: pd.provincia, lugarNacimiento: pd.lugarNacimiento,
          historiaClinica: pd.historiaClinica, afiliado: pd.afiliadoPaciente, familiar: pd.familiar,
          coberturaTexto: canonART ? formData[canonART] || "" : "", fechaCirugia: fecha || "",
        }, { seleccionado: selectedPaciente, usuario });
        avisoPaciente = rp.omitido ? `Paciente no guardado: ${rp.omitido}.`
          : rp.creado ? `Paciente nuevo creado en ${rp.cobertura}.`
            : rp.completados ? `Paciente existente: se completaron ${rp.completados} datos que estaban vacíos.`
              : "Paciente existente: no había datos vacíos para completar.";
      } catch (e) {
        console.error(e);
        avisoPaciente = `No se pudo guardar el paciente (${e.message || e}).`;
      }

      // Cirugía: mismo DNI + misma fecha + sin realizar -> se actualiza en lugar de duplicarse
      // (o la que se está editando, por su id)
      const rc = await guardarCirugiaSinDuplicar(data, { id: enEdicion?.id, modificadoPor: creadoPorDe(usuarioSesion) });

      setMensajeExito(`${enEdicion ? "Cambios de la cirugía guardados." : rc.actualizada ? "Cirugía actualizada (ya estaba cargada para ese paciente y fecha)." : "Cirugía guardada."} ${avisoPaciente}`);
      setTimeout(() => setMensajeExito(""), 6000);
      setRecienGuardada(data);
      setEnEdicion(null);
      setFechaEstimada("");
      setForm((prev) => {
        const reset = {};
        Object.keys(prev).forEach((k) => (reset[k] = ""));
        if (canonART) reset[canonART] = "PAMI";
        return reset;
      });
      setSelectedPaciente(null);
      lastLookupDniRef.current = "";
      setHcLookup({ loading: false, searched: false, dni: "", match: null, nextNumber: null, loadingNext: false });
      return true;
    } catch (err) {
      console.error(err); notify("Error al guardar la cirugía");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Limpiar Formulario ──
  const resetForm = () => {
    if (!confirm("¿Limpiar todo el formulario? Se perderán los datos no guardados.")) return;
    setForm((prev) => {
      const reset = {};
      Object.keys(prev).forEach((k) => (reset[k] = ""));
      if (canonART) reset[canonART] = "PAMI";
      return reset;
    });
    setFechaEstimada("");
    setSelectedPaciente(null);
    lastLookupDniRef.current = "";
    setHcLookup({ loading: false, searched: false, dni: "", match: null, nextNumber: null, loadingNext: false });
    setEnEdicion(null);
    setMensajeExito("Formulario limpiado.");
    setTimeout(() => setMensajeExito(""), 2000);
  };

  // Abre una cirugía guardada en el formulario; al guardar se actualiza la misma
  const editarCirugia = (cx) => {
    setSelectedPaciente(null);
    setForm((prev) => ({ ...formEnBlanco(prev), ...formDeCirugia(cx) }));
    setFechaEstimada(cx.fechaEstimada || "");
    setEnEdicion(cx);
    setRecienGuardada(null);
    setActiveTab("form");
    const dni = onlyDigits(cx.pacienteDatos?.dni);
    lastLookupDniRef.current = "";
    if (dniBuscable(dni)) lookupDniInHC(dni);
    else setHcLookup({ loading: false, searched: false, dni: "", match: null, nextNumber: null, loadingNext: false });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const goToIngresos = () => router.push("/administrador/ingresos");

  if (loading) {
    return (
      <main className={styles.page}>
        <div className={styles.loadingState}>
          <div className={styles.loadingSpinner} />
          <p>Cargando datos…</p>
        </div>
      </main>
    );
  }

  if (!mapping || !canonical) {
    return (
      <main className={styles.page}>
        <div className={styles.bannerError}><strong>Error:</strong> {error || "No se pudo cargar el mapping."}</div>
      </main>
    );
  }

  const hasSexo = form?.sexo !== undefined;
  const hasLocation = canonDomicilioPaciente || canonNacimientoPaciente || canonLocalidad || canonProvincia;

  return (
    <main className={styles.page}>
      <div style={{ maxWidth: 1400, margin: "0 auto", padding: "28px 24px 60px" }}>
        <div className={styles.formColumn}>
          {error && <div className={styles.bannerError}>{error}</div>}
          {mensajeExito && <div className={styles.bannerSuccess}>{mensajeExito}</div>}
          {recienGuardada && (
            <div className={styles.bannerSuccess} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ flex: "1 1 220px" }}>
                Guardada: <strong>{recienGuardada.pacienteDatos.apellido} {recienGuardada.pacienteDatos.nombre}</strong>
              </span>
              <button type="button" className={styles.cancelBtn} onClick={() => imprimirGuardada("Frente")}>🖨️ Frente</button>
              <button type="button" className={styles.cancelBtn} onClick={() => imprimirGuardada("Dorso")}>🖨️ Dorso</button>
              <button type="button" className={styles.cancelBtn} aria-label="Cerrar aviso" onClick={() => setRecienGuardada(null)}>✕</button>
            </div>
          )}
          {enEdicion && activeTab === "form" && (
            <div className={styles.bannerSuccess} style={{ borderColor: "#3b82f6", background: "rgba(59,130,246,0.12)", color: "#bfdbfe" }}>
              ✏️ Estás editando la cirugía de <strong>{enEdicion.pacienteDatos?.apellido} {enEdicion.pacienteDatos?.nombre}</strong>.
              Al guardar se actualiza la misma. Para salir sin cambios, tocá &quot;Limpiar Formulario&quot;.
            </div>
          )}

          {/* TABS */}
          <div className={styles.tabsContainer} style={{ marginBottom: "1rem" }}>
            <button className={`${styles.tabButton} ${activeTab === "form" ? styles.activeTab : ""}`} onClick={() => setActiveTab("form")}>
              📋 Formulario
            </button>
            <button className={`${styles.tabButton} ${activeTab === "solicitudes" ? styles.activeTab : ""}`} onClick={() => setActiveTab("solicitudes")}>
              📝 Mis cirugías
            </button>
            <button className={styles.tabButton} onClick={goToIngresos}>
              🏥 Ir a Ingresos
            </button>
          </div>

          {/* 🔍 BUSCADOR DE PACIENTE */}
          {activeTab === "form" && <section className={styles.section} style={{ borderColor: "#6fa17b", marginBottom: "1.5rem", overflow: "visible" }}>
            <div className={styles.sectionHeader} style={{ background: "rgba(111, 161, 123, 0.1)" }}>
              <span className={styles.sectionIcon}>🔍</span>
              <h2 className={styles.sectionTitle} style={{ color: "#6fa17b" }}>Importar Paciente PAMI</h2>
            </div>
            <div className={styles.sectionBody} style={{ padding: "1.5rem" }}>
              {selectedPaciente ? (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#1a2335", padding: "1rem", borderRadius: "8px", border: "1px solid #6fa17b" }}>
                  <div>
                    <strong style={{ fontSize: "1.1rem", color: "#f1f5f9" }}>{selectedPaciente.nombreCompleto}</strong>
                    <div style={{ fontSize: "0.9rem", color: "#94a3b8", marginTop: "4px" }}>
                      DNI: {selectedPaciente.dni} · Afiliado: {selectedPaciente.afiliado || "—"}
                    </div>
                  </div>
                  <button type="button" onClick={() => { setSelectedPaciente(null); resetForm(); }} className={styles.secondaryBtn} style={{ padding: "8px 16px", fontSize: "13px", display: "flex", gap: "6px", alignItems: "center" }}>
                    ✕ Quitar y limpiar formulario
                  </button>
                </div>
              ) : (
                <PacienteSelector onSelect={setSelectedPaciente} selectedPacienteId={null} />
              )}
            </div>
          </section>}

          {activeTab === "solicitudes" && <SolicitudesTab conSolicitudes={false} onEditarCirugia={editarCirugia} />}

          {activeTab === "form" && (
            <FormularioCX
              form={form} setValue={setValue} suggestions={suggestions} commitSuggestion={commitSuggestion}
              canonicalObj={canonical} mapping={mapping}
              selectedPaciente={selectedPaciente} setSelectedPaciente={setSelectedPaciente}
              canonCX={canonCX} canonDoctor={canonDoctor} canonApellido={canonApellido} canonNombre={canonNombre}
              canonDNI={canonDNI} canonEdad={canonEdad} canonEdadPaciente={canonEdadPaciente}
              canonDia={canonDia} canonMes={canonMes} canonAnio={canonAnio} canonLocalidad={canonLocalidad}
              canonProvincia={canonProvincia} canonDomicilioPaciente={canonDomicilioPaciente}
              canonNacimientoPaciente={canonNacimientoPaciente} canonHCPaciente={canonHCPaciente}
              canonART={canonART} canonTelefono={canonTelefono} canonNombres={canonNombres} canonServicio={canonServicio}
              hasSexo={hasSexo} hasLocation={hasLocation}
              fechaEstimada={fechaEstimada} setFechaEstimada={setFechaEstimada}
              saving={saving} edadCalculada={edadCalculada}
              hcLookup={hcLookup} onDNIBlur={handleDNIBlur} onForceLookupDni={forceLookupDni}
              onAplicarHC={aplicarHistoriaClinica} onCrearHC={crearHistoriaClinica} creatingHc={creatingHc}
              imprimirHoja={imprimirHoja}
              onGuardar={() => guardarCX()} editando={Boolean(enEdicion)}
              onGuardarEImprimir={guardarEImprimir}
              resetForm={resetForm}
            />
          )}
        </div>
      </div>

      {modalRealizar && <ModalRealizacion cx={modalRealizar} onConfirm={(fecha) => marcarRealizada(modalRealizar, fecha)} onCancel={() => setModalRealizar(null)} />}
      {modalEditar && <ModalEdicion cx={modalEditar} onSave={(form) => guardarEdicion(modalEditar, form)} onCancel={() => setModalEditar(null)} />}
      {modalFicha && <ModalFicha cx={modalFicha} mapping={mapping} canonical={canonical} onClose={() => setModalFicha(null)} />}
      {modalEstudio && <ModalEstudio cx={modalEstudio.cx} estudio={modalEstudio.tipo} onSave={(prof, fecha) => guardarEstudio(modalEstudio.cx, modalEstudio.tipo, prof, fecha)} onCancel={() => setModalEstudio(null)} />}
    </main>
  );
}