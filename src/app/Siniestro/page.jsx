"use client";
import SugerenciasPaciente from "@/components/SugerenciasPaciente/SugerenciasPaciente";
import { getShared } from "@/lib/dbCache";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";

import { useEffect, useMemo, useRef, useState } from "react";
import { db } from "@/lib/firebase";
import { push, ref, set, get, child, update } from "firebase/database";
import styles from "./SiniestroPage.module.css";
import Header from "@/components/Header/Header";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { useAreaAccess, MODO_CARGA_TEXTO } from "@/components/RoleGate/useAreaAccess";
import { obtenerPersona, sincronizarSiniestroART, coberturasActivas, personaId } from "@/lib/personas";
import { useSession } from "@/context/SessionContext";
import BuscadorPersona from "@/components/Admision/BuscadorPersona";
import { calcularEdad as edadDesdeFecha, normalizarFecha } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";

const STORAGE_KEY = "siniestro_form_v2";
const THEME_KEY = "siniestro_theme";

const PRESTADOR_CONST = {
  nombre: "CLINICA DE LA UNION S.A",
  cuit: "30-70754530-1",
  calle: "Av. Siburu",
  nro: "1085",
  piso: "-",
  depto: "-",
  localidad: "Chajari",
  provincia: "Entre Rios",
  cp: "3228",
  celular: "3456-441580",
  mail: "clinicadelaunionart@gmail.com",
};

const ART_OPTIONS = [
  "ASOCIART",
  "COMFYE",
  "FEDERACION PATRONAL AP",
  "FEDERACION PATRONAL ART",
  "IAPS AP",
  "IAPS ART",
  "LA SEGUNDA ART",
  "LA SEGUNDA PERSONAS",
  "MEDICAR WORK",
  "VICTORIA SEGUROS",
  "RECONQUISTA ART",
];

// --- Helpers de fecha ---
// Antes eran constantes a nivel módulo (se calculaban una sola vez al abrir la página).
// Ahora son funciones para que la fecha se recalcule cada vez que se necesita.
function getTodayParts() {
  const t = new Date();
  return {
    dia: String(t.getDate()).padStart(2, "0"),
    mes: String(t.getMonth() + 1).padStart(2, "0"),
    anio: String(t.getFullYear()),
  };
}

function getInitialForm() {
  const { dia, mes, anio } = getTodayParts();
  return {
    ART: "",
    nroSiniestro: "",
    empleadorNombre: "",
    empleadorCuitDni: "",
    trabajadorApellido: "",
    trabajadorNombre: "",
    trabajadorDni: "",
    trabajadorNacimiento: "",
    trabajadorSexo: "",
    trabajadorCalle: "",
    trabajadorNumero: "",
    trabajadorPiso: "",
    trabajadorDepto: "",
    trabajadorLocalidad: "",
    trabajadorProvincia: "",
    trabajadorCP: "",
    trabajadorTelefono: "",
    consultaTipo: "AT",
    diaIngreso: dia,
    mesIngreso: mes,
    anioIngreso: anio,
    diaDenuncia: dia,
    mesDenuncia: mes,
    anioDenuncia: anio,
    trabajadorEdad: "",
    familiarNombre: "",
    familiarParentesco: "",
    familiarTelefono: "",
  };
}

/** Datos generales de la persona -> campos del formulario (solo completa los que estén vacíos). */
function completarDesdePersona(form, p) {
  const sexo = String(p.sexo || "").trim().toUpperCase()[0] || "";
  const desdePersona = {
    trabajadorApellido: p.apellido,
    trabajadorNombre: p.nombre,
    trabajadorNacimiento: normalizarFecha(p.nacimiento),
    trabajadorSexo: sexo === "M" || sexo === "F" ? sexo : "",
    trabajadorTelefono: p.telefono,
    trabajadorCalle: p.calle,
    trabajadorNumero: p.numero,
    trabajadorPiso: p.piso,
    trabajadorDepto: p.depto,
    trabajadorLocalidad: p.localidad,
    trabajadorProvincia: p.provincia,
    trabajadorCP: p.cp,
    familiarNombre: p.familiar?.nombre,
    familiarParentesco: p.familiar?.parentesco,
    familiarTelefono: p.familiar?.telefono,
  };
  const out = { ...form };
  for (const [k, v] of Object.entries(desdePersona)) if (!String(out[k] ?? "").trim() && v) out[k] = String(v);
  return out;
}

// --- helpers ---
function onlyDigits(s) {
  return (s ?? "").toString().replace(/\D/g, "");
}

function formatCuil(digits) {
  if (digits.length !== 11) return digits;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}.${digits.slice(4, 7)}.${digits.slice(7, 10)}-${digits.slice(10)}`;
}

function formatDni(digits) {
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatIdField(value) {
  const d = onlyDigits(value);
  if (!d) return value;
  if (d.length === 11) return formatCuil(d);
  return formatDni(d);
}

// Acepta cualquier formato de fecha guardado (ver lib/fechas.js)
function calcularEdad(nacimiento) {
	return edadDesdeFecha(nacimiento);
}

function validate(f) {
  const e = {};

  // --- Empleador ---
  const empId = onlyDigits(f.empleadorCuitDni);
  if (empId && empId.length < 8 && empId.length > 0) {
    e.empleadorCuitDni = "Debe tener al menos 8 números si se completa";
  }

  // --- Trabajador ---
  const dni = onlyDigits(f.trabajadorDni);
  if (dni && !((dni.length >= 7 && dni.length <= 9) || dni.length === 11)) {
    e.trabajadorDni = "Documento inválido (debe tener 7 a 9 dígitos para DNI o 11 para CUIL)";
  }

  // Teléfono obligatorio
  const tel = onlyDigits(f.trabajadorTelefono);
  if (!tel) {
    e.trabajadorTelefono = "El teléfono es obligatorio";
  } else if (tel.length < 8) {
    e.trabajadorTelefono = "Teléfono inválido (mínimo 8 dígitos)";
  }

  // Sexo obligatorio
  if (!f.trabajadorSexo) {
    e.trabajadorSexo = "El sexo es obligatorio";
  } else if (!["M", "F"].includes(f.trabajadorSexo)) {
    e.trabajadorSexo = "Sexo inválido";
  }

  // Fechas
  const validarFecha = (dia, mes, anio, prefix) => {
    const d = Number(dia), m = Number(mes), a = Number(anio);
    if (dia && (d < 1 || d > 31)) e[`${prefix}Dia`] = "Día inválido";
    if (mes && (m < 1 || m > 12)) e[`${prefix}Mes`] = "Mes inválido";
    if (anio && (a < 1900 || a > 2100)) e[`${prefix}Anio`] = "Año inválido";
  };
  validarFecha(f.diaIngreso, f.mesIngreso, f.anioIngreso, "ingreso");
  validarFecha(f.diaDenuncia, f.mesDenuncia, f.anioDenuncia, "denuncia");

  return e;
}

function cx(...cls) {
  return cls.filter(Boolean).join(" ");
}

// --- Componentes auxiliares ---
function Section({ title, subtitle, children }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <div>
          <h3 className={styles.sectionTitle}>{title}</h3>
          {subtitle && <div className={styles.sectionHint}>{subtitle}</div>}
        </div>
      </div>
      {children}
    </section>
  );
}

function DatePartInput({ label, value, onChange, placeholder, maxLength, error, className }) {
  return (
    <div className={cx(styles.datePartField, className)}>
      <label className={styles.label}>{label}</label>
      <input
        className={cx(styles.input, error && styles.inputError)}
        value={value}
        onChange={onChange}
        inputMode="numeric"
        placeholder={placeholder}
        maxLength={maxLength}
      />
      {error && <div className={styles.errorText}>{error}</div>}
    </div>
  );
}

// --- Componente principal ---
export default function SiniestroPage() {
  // Pantalla pública: sin sesión solo se puede cargar un siniestro nuevo (sin buscar ni editar)
  const autorizado = useAreaAccess("/Siniestro");
  // Dentro de Admisión (/admision/...) abre en el listado y sin la cabecera pública
  const enAdmision = usePathname()?.startsWith("/admision");
  const [activeTab, setActiveTab] = useState("nuevo"); // Siempre abre en "Nuevo" (también en Admisión y Enfermería, pedido 2026-12-16)
  // useState con función perezosa: se recalcula con la fecha actual cada vez que se inicializa
  const [form, setForm] = useState(() => getInitialForm());
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [pdfFileName, setPdfFileName] = useState(null);
  const [pdfError, setPdfError] = useState(null);
  const [theme, setTheme] = useState("dark");
  const [shouldFocusError, setShouldFocusError] = useState(false);

  const [pacientes, setPacientes] = useState([]);
  const [loadingPacientes, setLoadingPacientes] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [currentEstado, setCurrentEstado] = useState(null);
  // Paciente general encontrado por DNI (personas/{dni}): sus datos completan el formulario
  const [persona, setPersona] = useState(null);
  const [buscandoPersona, setBuscandoPersona] = useState(false);
  const { usuario } = useSession();

  const submittingRef = useRef(false);

  // --- Tema claro/oscuro ---
  useEffect(() => {
    const savedTheme = localStorage.getItem(THEME_KEY) || "dark";
    setTheme(savedTheme);
    document.body.classList.toggle("light-mode", savedTheme === "light");
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === "dark" ? "light" : "dark";
    setTheme(newTheme);
    localStorage.setItem(THEME_KEY, newTheme);
    document.body.classList.toggle("light-mode", newTheme === "light");
  };

  // --- Persistencia local del formulario ---
  // Restauramos los campos guardados, pero SIEMPRE forzamos las fechas a las de hoy
  // para cumplir con "la fecha se tome la actual".
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        const fresh = getInitialForm();
        const {
          diaIngreso,
          mesIngreso,
          anioIngreso,
          diaDenuncia,
          mesDenuncia,
          anioDenuncia,
          ...rest
        } = saved;
        setForm({ ...fresh, ...rest });
      }
    } catch {}
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(form));
      } catch {}
    }, 250);
    return () => clearTimeout(t);
  }, [form]);

  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      trabajadorEdad: calcularEdad(prev.trabajadorNacimiento),
    }));
  }, [form.trabajadorNacimiento]);

  // --- Auto-foco en el primer error ---
  useEffect(() => {
    if (shouldFocusError && Object.keys(errors).length > 0) {
      const timer = setTimeout(() => {
        const errorField = document.querySelector(`.${styles.inputError}`);
        if (errorField) {
          errorField.focus();
          errorField.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        setShouldFocusError(false);
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [shouldFocusError, errors]);

  useEffect(() => {
    if (activeTab === "buscar" && autorizado) {
      fetchAllPacientes();
    }
  }, [activeTab, autorizado]);

  // Si se pierde la sesión estando en "Buscar", volver a la carga
  const tabVisible = autorizado ? activeTab : "nuevo";

  const fetchAllPacientes = async () => {
    setLoadingPacientes(true);
    try {
      const snapshot = await getShared("pacientes");
      if (snapshot.exists()) {
        const data = snapshot.val();
        const arr = Object.entries(data).map(([id, value]) => ({ id, ...value }));
        arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setPacientes(arr);
      } else {
        setPacientes([]);
      }
    } catch (error) {
      console.error("Error cargando pacientes:", error);
    } finally {
      setLoadingPacientes(false);
    }
  };

  const canSubmit = useMemo(() => !saving, [saving]);

  const onChange = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const onBlurCuitDni = () => {
    setForm((p) => ({ ...p, empleadorCuitDni: formatIdField(p.empleadorCuitDni) }));
  };

  // Busca el paciente general por DNI y completa los campos vacíos (solo con sesión: sin login no se lee la base)
  const cargarPersona = async (dni) => {
    if (!autorizado || !personaId(dni)) {
      setPersona(null);
      return;
    }
    setBuscandoPersona(true);
    try {
      const p = await obtenerPersona(dni);
      setPersona(p);
      if (p) setForm((f) => completarDesdePersona(f, p));
    } catch (e) {
      console.warn("No se pudo buscar el paciente general:", e?.message || e);
      setPersona(null);
    } finally {
      setBuscandoPersona(false);
    }
  };

  // Paciente elegido en el buscador (DNI o apellido y nombre): completa el formulario
  const elegirPersona = (p) => {
    setPersona(p);
    setForm((f) => {
      const out = completarDesdePersona(f, p);
      if (!String(out.trabajadorDni || "").trim() && p.dni) out.trabajadorDni = formatIdField(p.dni);
      return out;
    });
  };

  const onBlurTrabajadorDni = () => {
    setForm((p) => ({ ...p, trabajadorDni: formatIdField(p.trabajadorDni) }));
    if (personaId(form.trabajadorDni) !== (persona?.id || "")) cargarPersona(form.trabajadorDni);
  };

  const handleEditPaciente = (paciente) => {
    const t = paciente.trabajador || {};
    const emp = paciente.empleador || {};
    const art = paciente.ART || {};
    const fi = paciente.fechaIngreso || {};
    const fd = paciente.fechaDenuncia || {};
    const consulta = paciente.consulta?.tipo || "";

    const { dia: tDia, mes: tMes, anio: tAnio } = getTodayParts();

    setForm({
      ART: art.nombre || "",
      nroSiniestro: art.nroSiniestro || "",
      empleadorNombre: emp.nombre || "",
      empleadorCuitDni: emp.cuit || "",
      trabajadorApellido: t.apellido || "",
      trabajadorNombre: t.nombre || "",
      trabajadorDni: t.dni || "",
      trabajadorNacimiento: t.nacimiento || "",
      trabajadorSexo: t.sexo || "",
      trabajadorCalle: t.calle || "",
      trabajadorNumero: t.numero || "",
      trabajadorPiso: t.piso || "",
      trabajadorDepto: t.depto || "",
      trabajadorLocalidad: t.localidad || "",
      trabajadorProvincia: t.provincia || "",
      trabajadorCP: t.cp || "",
      trabajadorTelefono: t.telefono || "",
      consultaTipo: consulta,
      diaIngreso: fi.dia || tDia,
      mesIngreso: fi.mes || tMes,
      anioIngreso: fi.anio || tAnio,
      diaDenuncia: fd.dia || tDia,
      mesDenuncia: fd.mes || tMes,
      anioDenuncia: fd.anio || tAnio,
      trabajadorEdad: t.edad || "",
      familiarNombre: "",
      familiarParentesco: "",
      familiarTelefono: "",
    });
    // Trae familiar y HC del paciente general (solo completa vacíos: los datos del siniestro no se pisan)
    setPersona(null);
    cargarPersona(t.dni);
    setEditingId(paciente.id);
    setCurrentEstado(paciente.estado || "abierto");
    setActiveTab("nuevo");
    setCreatedId(null);
    setPdfError(null);
    setPdfUrl(null);
    setPdfFileName(null);
  };

  // type "art": formulario ART completo. "evolucion": solo la hoja de evolución (igual que en
  // ROOT > Pacientes: plantilla EVOLUCION.pdf y sin la fecha de ingreso).
  const handlePrintPaciente = async (paciente, type = "art") => {
    try {
      const evolucion = type === "evolucion";
      const base = {
        ...paciente,
        prestador: paciente.prestador || PRESTADOR_CONST,
      };
      const payload = evolucion
        ? { ...base, fechaIngreso: { ...base.fechaIngreso, dia: "", mes: "", anio: "" } }
        : base;
      const apellido = payload.trabajador?.apellido || "SIN_APELLIDO";
      const dni = onlyDigits(payload.trabajador?.dni) || "SIN_DNI";
      const nroSiniestro = payload.ART?.nroSiniestro || "SINIESTRO";
      const fileName = `${evolucion ? "EVOLUCION" : "ART"}_${apellido}_${dni}_${nroSiniestro}.pdf`;

      const res = await fetch("/api/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          evolucion
            ? { payload, fileName, templateName: "EVOLUCION.pdf", pdfType: "evolucion" }
            : { payload, fileName },
        ),
      });

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Error al generar PDF: ${res.status} ${errorText}`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      notify("No se pudo generar el PDF.");
    }
  };

  function openPdf() {
    if (pdfUrl) window.open(pdfUrl, "_blank", "noopener,noreferrer");
  }

  function downloadPdf() {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = pdfFileName || "FORMULARIO_ART.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;

    setCreatedId(null);
    setPdfError(null);
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    setPdfUrl(null);
    setPdfFileName(null);

    const v = validate(form);
    setErrors(v);
    if (Object.keys(v).length) {
      setShouldFocusError(true);
      submittingRef.current = false;
      return;
    }

    setSaving(true);
    try {
      const empleadorCuitFormatted = formatIdField(form.empleadorCuitDni);
      const trabajadorDniFormatted = formatIdField(form.trabajadorDni);

      const payload = {
        ART: {
          nombre: form.ART.trim().toUpperCase() || "",
          nroSiniestro: form.nroSiniestro.trim().toUpperCase() || "",
        },
        empleador: {
          nombre: form.empleadorNombre.trim().toUpperCase() || "",
          cuit: empleadorCuitFormatted || "",
        },
        trabajador: {
          apellido: form.trabajadorApellido.trim().toUpperCase() || "",
          nombre: form.trabajadorNombre.trim().toUpperCase() || "",
          dni: trabajadorDniFormatted || "",
          nacimiento: form.trabajadorNacimiento || "",
          edad: form.trabajadorEdad,
          sexo: form.trabajadorSexo,
          calle: form.trabajadorCalle.trim().toUpperCase() || "",
          numero: form.trabajadorNumero.trim().toUpperCase() || "",
          piso: form.trabajadorPiso.trim().toUpperCase() || "",
          depto: form.trabajadorDepto.trim().toUpperCase() || "",
          localidad: form.trabajadorLocalidad.trim().toUpperCase() || "",
          provincia: form.trabajadorProvincia.trim().toUpperCase() || "",
          cp: onlyDigits(form.trabajadorCP) || "",
          telefono: onlyDigits(form.trabajadorTelefono),
        },
        consulta: { tipo: form.consultaTipo || "" },
        fechaIngreso: {
          dia: form.diaIngreso,
          mes: form.mesIngreso,
          anio: form.anioIngreso,
          iso: `${form.anioIngreso}-${form.mesIngreso.padStart(2, "0")}-${form.diaIngreso.padStart(2, "0")}`,
        },
        fechaDenuncia: {
          dia: form.diaDenuncia,
          mes: form.mesDenuncia,
          anio: form.anioDenuncia,
          iso: `${form.anioDenuncia}-${form.mesDenuncia.padStart(2, "0")}-${form.diaDenuncia.padStart(2, "0")}`,
        },
        prestador: PRESTADOR_CONST,
        updatedAt: Date.now(),
      };

      let savedId;
      if (editingId) {
        payload.estado = currentEstado;
        await update(ref(db, `pacientes/${editingId}`), payload);
        savedId = editingId;
      } else {
        payload.estado = "abierto";
        payload.createdAt = Date.now();
        const newRef = push(ref(db, "pacientes"));
        await set(newRef, payload);
        savedId = newRef.key;
      }
      setCreatedId(savedId);

      // Modelo nuevo: atención ART + paciente general (el siniestro ya quedó guardado en "pacientes")
      try {
        const familiar = { nombre: form.familiarNombre, parentesco: form.familiarParentesco, telefono: form.familiarTelefono };
        const tocoFamiliar = Object.values(familiar).some((v) => String(v || "").trim()) || !!persona?.familiar;
        await sincronizarSiniestroART(savedId, payload, {
          autorizado,
          familiar: tocoFamiliar ? familiar : undefined,
          usuario: usuario?.nombre || usuario?.email || "",
        });
      } catch (e) {
        console.warn("No se pudo actualizar el paciente general:", e?.message || e);
        if (autorizado)
          notify.warning("El siniestro se guardó, pero no se pudo actualizar la ficha general del paciente. Se completa en la próxima sincronización.");
      }

      const fileName = `ART_${payload.trabajador.apellido || "SIN_APELLIDO"}_${onlyDigits(payload.trabajador.dni) || "SIN_DNI"}_${payload.ART.nroSiniestro || "SINIESTRO"}.pdf`;

      const res = await fetch("/api/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, fileName }),
      });

      const ct = res.headers.get("content-type") || "";
      if (!res.ok || !ct.includes("application/pdf")) {
        const detail = ct.includes("application/json")
          ? JSON.stringify(await res.json().catch(() => ({})), null, 2)
          : await res.text().catch(() => "");
        console.error("PDF FAIL:", { status: res.status, ct, detail });
        setPdfError(`Falló la generación del PDF (${res.status}). Revisá consola.`);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setPdfUrl(url);
      setPdfFileName(fileName);

      // --- LIMPIEZA AUTOMÁTICA POST-GUARDADO EXITOSO ---
      // Resetemos el formulario con la fecha actual para evitar reenvíos o duplicados.
      setForm(getInitialForm());
      setErrors({});
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {}

      setEditingId(null);
      setCurrentEstado(null);
      setPersona(null);
      if (autorizado && activeTab === "buscar") fetchAllPacientes();
    } catch (err) {
      console.error(err);
      setPdfError("Error guardando o generando PDF. Revisá consola.");
    } finally {
      setSaving(false);
      submittingRef.current = false;
    }
  }

  // Busca por DNI (con o sin puntos) o por apellido y nombre en cualquier orden
  const sinTildes = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabras = sinTildes(searchTerm).split(/\s+/).filter(Boolean);
  const digitosBusqueda = onlyDigits(searchTerm);
  const filteredPacientes = pacientes.filter((p) => {
    const t = p.trabajador || {};
    if (!palabras.length) return true;
    if (digitosBusqueda && !/[a-z]/i.test(searchTerm)) return onlyDigits(t.dni).includes(digitosBusqueda);
    const texto = sinTildes(`${t.apellido || ""} ${t.nombre || ""} ${p.ART?.nombre || ""} ${p.ART?.nroSiniestro || ""}`);
    return palabras.every((w) => texto.includes(w));
  });

  return (
    <>
      {!enAdmision && <Header />}
      <div className={cx(styles.page, theme === "light" && styles.lightMode)}>
        <div className={styles.shell}>
          <div className={styles.header}>
            <div>
              <h1 className={styles.title}>Gestión de Siniestros</h1>
              <p className={styles.subtitle}>
                {tabVisible === "nuevo"
                  ? editingId
                    ? "Editando paciente existente"
                    : "Nuevo registro de siniestro"
                  : "Buscar y gestionar pacientes"}
              </p>
              {editingId && currentEstado && (
                <span
                  style={{
                    display: "inline-block",
                    marginTop: "0.5rem",
                    padding: "0.25rem 0.75rem",
                    borderRadius: "999px",
                    fontSize: "0.85rem",
                    fontWeight: 500,
                    background: currentEstado === "abierto" ? "#dcfce7" : "#fee2e2",
                    color: currentEstado === "abierto" ? "#166534" : "#991b1b",
                  }}
                >
                  {currentEstado === "abierto" ? "🟢 Abierto" : "🔴 Cerrado"}
                </span>
              )}
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={toggleTheme}
                title={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
              >
                {theme === "dark" ? "☀️" : "🌙"}
              </button>
              {tabVisible === "nuevo" && (
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={saving}
                  onClick={() => {
                    setForm(getInitialForm());
                    setErrors({});
                    setCreatedId(null);
                    setPdfError(null);
                    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
                    setPdfUrl(null);
                    setPdfFileName(null);
                    setEditingId(null);
                    setCurrentEstado(null);
                    setPersona(null);
                    localStorage.removeItem(STORAGE_KEY);
                  }}
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          {autorizado ? (
            <div className={styles.tabsContainer}>
              <button
                className={cx(styles.tab, tabVisible === "nuevo" && styles.tabActive)}
                onClick={() => setActiveTab("nuevo")}
              >
                📝 Nuevo / Editar
              </button>
              <button
                className={cx(styles.tab, tabVisible === "buscar" && styles.tabActive)}
                onClick={() => setActiveTab("buscar")}
              >
                🔍 Buscar Pacientes
              </button>
            </div>
          ) : (
            <div className={styles.toastInfo} role="note">
              {MODO_CARGA_TEXTO}{" "}
              <Link href="/login?next=/Siniestro" style={{ fontWeight: 700, textDecoration: "underline" }}>
                Iniciar sesión
              </Link>
            </div>
          )}

          {tabVisible === "nuevo" ? (
            <>
              {saving && <div className={styles.toastInfo}>⏳ Guardando datos y generando PDF...</div>}

              <form onSubmit={onSubmit} autoComplete="on">
                <div className={styles.card}>
                  <Section title="1) ART + Motivo" subtitle="Todos los campos son opcionales">
                    <div className={styles.grid}>
                      <div className={styles.field}>
                        <label className={styles.label}>ART</label>
                        <select
                          className={cx(styles.input, errors.ART && styles.inputError)}
                          value={form.ART}
                          onChange={onChange("ART")}
                        >
                          <option value="">Seleccione una ART</option>
                          {ART_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                        {errors.ART && <div className={styles.errorText}>{errors.ART}</div>}
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>N° siniestro</label>
                        <input
                          className={styles.input}
                          value={form.nroSiniestro}
                          onChange={onChange("nroSiniestro")}
                          inputMode="numeric"
                          placeholder="Opcional"
                        />
                      </div>
                      <div className={styles.fieldFull}>
                        <label className={styles.label}>Motivo de consulta</label>
                        <div className={styles.chips}>
                          {[
                            ["AT", "Accidente de trabajo"],
                            ["AIT", "Accidente In Itinere"],
                            ["EP", "Enfermedad Profesional"],
                            ["INT", "Intercurrencia"],
                          ].map(([val, label]) => (
                            <label
                              key={val}
                              className={cx(styles.chip, form.consultaTipo === val && styles.chipActive)}
                              htmlFor={`motivo_${val}`}
                            >
                              <input
                                id={`motivo_${val}`}
                                type="radio"
                                name="motivo"
                                value={val}
                                checked={form.consultaTipo === val}
                                onChange={onChange("consultaTipo")}
                              />
                              {label}
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Section>

                  <Section title="2) Fechas" subtitle="Fecha de ingreso y fecha de denuncia">
                    <div className={styles.fechasWrapper}>
                      <div className={styles.fechaGroup}>
                        <div className={styles.fechaGroupLabel}>Fecha de ingreso</div>
                        <div className={styles.fechaRow}>
                          <DatePartInput
                            label="Día"
                            value={form.diaIngreso}
                            onChange={onChange("diaIngreso")}
                            placeholder="DD"
                            maxLength={2}
                            error={errors.ingresoDia}
                          />
                          <DatePartInput
                            label="Mes"
                            value={form.mesIngreso}
                            onChange={onChange("mesIngreso")}
                            placeholder="MM"
                            maxLength={2}
                            error={errors.ingresoMes}
                          />
                          <DatePartInput
                            label="Año"
                            value={form.anioIngreso}
                            onChange={onChange("anioIngreso")}
                            placeholder="AAAA"
                            maxLength={4}
                            error={errors.ingresoAnio}
                            className={styles.datePartWide}
                          />
                        </div>
                      </div>

                      <div className={styles.fechaGroup}>
                        <div className={styles.fechaGroupLabel}>Fecha de denuncia</div>
                        <div className={styles.fechaRow}>
                          <DatePartInput
                            label="Día"
                            value={form.diaDenuncia}
                            onChange={onChange("diaDenuncia")}
                            placeholder="DD"
                            maxLength={2}
                            error={errors.denunciaDia}
                          />
                          <DatePartInput
                            label="Mes"
                            value={form.mesDenuncia}
                            onChange={onChange("mesDenuncia")}
                            placeholder="MM"
                            maxLength={2}
                            error={errors.denunciaMes}
                          />
                          <DatePartInput
                            label="Año"
                            value={form.anioDenuncia}
                            onChange={onChange("anioDenuncia")}
                            placeholder="AAAA"
                            maxLength={4}
                            error={errors.denunciaAnio}
                            className={styles.datePartWide}
                          />
                        </div>
                      </div>
                    </div>
                  </Section>

                  <Section title="3) Empleador" subtitle="Todos los campos son opcionales">
                    <div className={styles.grid}>
                      <div className={styles.field}>
                        <label className={styles.label}>Nombre empresa</label>
                        <input
                          className={cx(styles.input, errors.empleadorNombre && styles.inputError)}
                          value={form.empleadorNombre}
                          onChange={onChange("empleadorNombre")}
                          placeholder="Razón social (opcional)"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>CUIT / DNI</label>
                        <input
                          className={cx(styles.input, errors.empleadorCuitDni && styles.inputError)}
                          value={form.empleadorCuitDni}
                          onChange={onChange("empleadorCuitDni")}
                          onBlur={onBlurCuitDni}
                          inputMode="numeric"
                          placeholder="Opcional (solo números)"
                        />
                        {errors.empleadorCuitDni && <div className={styles.errorText}>{errors.empleadorCuitDni}</div>}
                      </div>
                    </div>
                  </Section>

                  <Section title="4) Trabajador" subtitle="Campos marcados con * son obligatorios">
                    {autorizado && !editingId && !persona && <BuscadorPersona onElegir={elegirPersona} />}
                    {buscandoPersona && <div className={styles.toastInfo}>Buscando paciente por DNI...</div>}
                    {persona && !buscandoPersona && (
                      <div className={styles.toastInfo} role="status">
                        👤 <b>Paciente ya registrado:</b> {[persona.apellido, persona.nombre].filter(Boolean).join(" ") || "sin nombre"}
                        {" · "}HC piso: <b>{persona.hcPiso || "—"}</b>
                        {" · "}HC UTI: <b>{persona.hcUti || "—"}</b>
                        {coberturasActivas(persona) && <> · Se atiende por: <b>{coberturasActivas(persona)}</b></>}
                        <div style={{ marginTop: 4, opacity: 0.85 }}>
                          Se completaron los campos vacíos. Lo que cambies acá también actualiza la ficha general del paciente.
                        </div>
                      </div>
                    )}
                    <div className={styles.grid}>
                      <div className={styles.field}>
                        <label className={styles.label}>DNI / CUIL (primero)</label>
                        <input
                          className={cx(styles.input, errors.trabajadorDni && styles.inputError)}
                          value={form.trabajadorDni}
                          onChange={onChange("trabajadorDni")}
                          onBlur={onBlurTrabajadorDni}
                          inputMode="numeric"
                          placeholder="DNI o CUIL"
                        />
                        {errors.trabajadorDni && <div className={styles.errorText}>{errors.trabajadorDni}</div>}
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Apellido</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorApellido}
                          onChange={onChange("trabajadorApellido")}
                          placeholder="Apellido"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Nombre</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorNombre}
                          onChange={onChange("trabajadorNombre")}
                          placeholder="Nombre"
                        />
                      </div>
                      {/* Pacientes que ya existen con ese nombre (DNI y HC): para no duplicar */}
                      <div className={styles.fieldFull}>
                        <SugerenciasPaciente activo={autorizado && !editingId && !persona} apellido={form.trabajadorApellido} nombre={form.trabajadorNombre} dni={form.trabajadorDni}
                          onElegir={(g) => elegirPersona({ ...(g.persona || {}), id: g.dni, dni: g.dni, apellido: g.apellido, nombre: g.nombre, hcPiso: g.hcPiso[0] || "", hcUti: g.hcUti[0] || "" })} />
                      </div>

                      <div className={styles.field}>
                        <label className={styles.label}>Fecha de nacimiento</label>
                        <FechaInput
                          inputClassName={styles.input}
                          mostrarEdad={false}
                          value={form.trabajadorNacimiento}
                          onChange={(iso) => onChange("trabajadorNacimiento")({ target: { value: iso } })}
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Edad (calculada)</label>
                        <input
                          className={cx(styles.input, styles.inputReadonly)}
                          value={form.trabajadorEdad ? `${form.trabajadorEdad} años` : ""}
                          readOnly
                          tabIndex={-1}
                          placeholder="Se calcula automáticamente"
                        />
                      </div>

                      {/* SEXO OBLIGATORIO */}
                      <div className={styles.field}>
                        <label className={styles.label}>
                          Sexo <span style={{ color: "#ef4444" }}>*</span>
                        </label>
                        <div className={styles.chips}>
                          {["M", "F"].map((val) => (
                            <label
                              key={val}
                              className={cx(
                                styles.chip,
                                form.trabajadorSexo === val && styles.chipActive,
                                errors.trabajadorSexo && styles.inputError
                              )}
                            >
                              <input
                                type="radio"
                                name="sexo"
                                value={val}
                                checked={form.trabajadorSexo === val}
                                onChange={onChange("trabajadorSexo")}
                              />
                              {val}
                            </label>
                          ))}
                        </div>
                        {errors.trabajadorSexo && <div className={styles.errorText}>{errors.trabajadorSexo}</div>}
                      </div>

                      {/* TELÉFONO OBLIGATORIO */}
                      <div className={styles.field}>
                        <label className={styles.label}>
                          Teléfono <span style={{ color: "#ef4444" }}>*</span>
                        </label>
                        <input
                          className={cx(styles.input, errors.trabajadorTelefono && styles.inputError)}
                          value={form.trabajadorTelefono}
                          onChange={onChange("trabajadorTelefono")}
                          inputMode="numeric"
                          placeholder="Ej: 11 1234 5678"
                        />
                        {errors.trabajadorTelefono && <div className={styles.errorText}>{errors.trabajadorTelefono}</div>}
                      </div>

                      {/* resto de campos opcionales */}
                      <div className={styles.field}>
                        <label className={styles.label}>Calle</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorCalle}
                          onChange={onChange("trabajadorCalle")}
                          placeholder="Calle"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Número</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorNumero}
                          onChange={onChange("trabajadorNumero")}
                          inputMode="numeric"
                          placeholder="N°"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Piso</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorPiso}
                          onChange={onChange("trabajadorPiso")}
                          placeholder="Piso"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Depto</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorDepto}
                          onChange={onChange("trabajadorDepto")}
                          placeholder="Depto"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Localidad</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorLocalidad}
                          onChange={onChange("trabajadorLocalidad")}
                          placeholder="Localidad"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Provincia</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorProvincia}
                          onChange={onChange("trabajadorProvincia")}
                          placeholder="Provincia"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>CP</label>
                        <input
                          className={styles.input}
                          value={form.trabajadorCP}
                          onChange={onChange("trabajadorCP")}
                          inputMode="numeric"
                          placeholder="CP"
                        />
                      </div>
                    </div>
                  </Section>

                  <Section title="5) Familiar / contacto" subtitle="Opcional. Es un dato general del paciente: sirve para ART, PAMI, OS y privado.">
                    <div className={styles.grid}>
                      <div className={styles.field}>
                        <label className={styles.label}>Nombre y apellido</label>
                        <input
                          className={styles.input}
                          value={form.familiarNombre}
                          onChange={onChange("familiarNombre")}
                          placeholder="Familiar o contacto"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Parentesco</label>
                        <input
                          className={styles.input}
                          value={form.familiarParentesco}
                          onChange={onChange("familiarParentesco")}
                          placeholder="Ej: esposa, hijo"
                        />
                      </div>
                      <div className={styles.field}>
                        <label className={styles.label}>Teléfono</label>
                        <input
                          className={styles.input}
                          value={form.familiarTelefono}
                          onChange={onChange("familiarTelefono")}
                          inputMode="numeric"
                          placeholder="Teléfono del familiar"
                        />
                      </div>
                    </div>
                  </Section>

                  <div className={styles.footer}>
                    <button type="submit" className={styles.primaryBtn} disabled={!canSubmit}>
                      {saving
                        ? "Guardando y generando..."
                        : editingId
                          ? "Actualizar y generar PDF"
                          : "Guardar y generar PDF"}
                    </button>

                    <div className={styles.pdfRow}>
                      {createdId && (
                        <div className={styles.toastSuccess}>
                          ✅ {editingId ? "Actualizado" : "Guardado"}. ID: <b>{createdId}</b>
                        </div>
                      )}
                      {pdfError && <div className={styles.toastDanger}>❌ {pdfError}</div>}
                      {pdfUrl && (
                        <div className={styles.toastSuccess}>
                          <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                            <div>
                              📄 PDF generado: <b style={{ wordBreak: "break-word" }}>{pdfFileName}</b>
                            </div>
                            <div className={styles.pdfActions}>
                              <button type="button" className={styles.secondaryBtn} onClick={openPdf}>
                                Abrir
                              </button>
                              <button type="button" className={styles.primaryBtn} style={{ height: 40, width: "auto" }} onClick={downloadPdf}>
                                Descargar
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </form>
            </>
          ) : (
            <div className={styles.searchTab}>
              <div className={styles.searchHeader}>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Buscar por nombre, apellido o DNI..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <button
                  className={styles.ghostBtn}
                  onClick={fetchAllPacientes}
                  disabled={loadingPacientes}
                >
                  🔄 Actualizar
                </button>
              </div>

              {loadingPacientes ? (
                <div className={styles.loading}>Cargando pacientes...</div>
              ) : filteredPacientes.length === 0 ? (
                <div className={styles.empty}>No se encontraron pacientes.</div>
              ) : (
                <div className={styles.tableWrapper}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Paciente</th>
                        <th>DNI</th>
                        <th>ART</th>
                        <th>N° Siniestro</th>
                        <th>Fecha Ingreso</th>
                        <th>Estado</th>
                        <th>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPacientes.map((p) => {
                        const t = p.trabajador || {};
                        const art = p.ART || {};
                        const fi = p.fechaIngreso || {};
                        const estado = p.estado || "abierto";
                        return (
                          <tr key={p.id}>
                            <td>
                              {t.apellido} {t.nombre}
                            </td>
                            <td>{t.dni || "—"}</td>
                            <td>{art.nombre || "—"}</td>
                            <td>{art.nroSiniestro || "—"}</td>
                            <td>
                              {fi.dia && fi.mes && fi.anio
                                ? `${fi.dia}/${fi.mes}/${fi.anio}`
                                : "—"}
                            </td>
                            <td>
                              <span
                                style={{
                                  display: "inline-block",
                                  width: 12,
                                  height: 12,
                                  borderRadius: "50%",
                                  backgroundColor: estado === "abierto" ? "#22c55e" : "#ef4444",
                                }}
                                title={estado === "abierto" ? "Abierto" : "Cerrado"}
                              />
                            </td>
                            <td className={styles.actionsCell}>
                              <button
                                className={styles.iconBtn}
                                title="Editar"
                                onClick={() => handleEditPaciente(p)}
                              >
                                ✏️
                              </button>
                              <button
                                className={styles.iconBtn}
                                title="Imprimir formulario ART completo"
                                aria-label="Imprimir formulario ART completo"
                                onClick={singleFlight("app/Siniestro/page:handlePrintPaciente", () => handlePrintPaciente(p))}
                              >
                                🖨️
                              </button>
                              <button
                                className={styles.iconBtn}
                                title="Imprimir solo la hoja de evolución"
                                aria-label="Imprimir solo la hoja de evolución"
                                onClick={singleFlight("app/Siniestro/page:handlePrintEvolucion", () => handlePrintPaciente(p, "evolucion"))}
                              >
                                📄
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}