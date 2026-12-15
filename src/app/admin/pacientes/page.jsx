"use client";
import { aMayusculasUpdate } from "@/lib/mayusculas";
import { onSharedValue } from "@/lib/dbCache";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";

import { DB_URL } from "@/lib/config";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ref, onValue } from "firebase/database";
import { db } from "@/lib/firebase";
import { espejarARTSilencioso } from "@/lib/personas";
import styles from "./page.module.css";

const FIREBASE_URL = DB_URL;

// [clave de orden, etiqueta, clases de columna (optLg/optMd se ocultan en pantallas angostas)]
const SORT_OPTIONS = [
  ["nombre", "Paciente", "colPaciente"],
  ["dni", "DNI", "colDni optMd"],
  ["edad", "Edad", "colEdad optLg"],
  ["art", "ART", "colArt"],
  ["nroSiniestro", "N° Siniestro", "colSiniestro optLg"],
  ["fechaIngreso", "Ingreso", "colIngreso optLg"],
  ["estado", "Estado", "colEstado"],
];

function pacienteIncompleto(p) {
  const t = p.trabajador || {};
  const art = p.ART || {};
  const fi = p.fechaIngreso || {};

  const faltan = [];

  if (!t.apellido?.trim()) faltan.push("Apellido");
  if (!t.nombre?.trim()) faltan.push("Nombre");
  if (!t.dni?.trim()) faltan.push("DNI");
  if (!art.nombre?.trim()) faltan.push("ART");
  if (!t.telefono?.trim()) faltan.push("Teléfono");
  if (!fi.dia || !fi.mes || !fi.anio) faltan.push("Fecha Ingreso");

  return faltan.length > 0 ? faltan : false;
}

/* Panel de estadísticas colapsable */
function StatsPanel({ title, subtitle, badge = null, large = false, defaultOpen = true, children }) {
  return (
    <details className={`${styles.statsPanel} ${large ? styles.statsPanelLarge : ""}`} open={defaultOpen}>
      <summary className={styles.panelSummary}>
        <div className={styles.panelSummaryText}>
          <h3 className={styles.panelTitle}>{title}</h3>
          {subtitle && <p className={styles.panelSubtitle}>{subtitle}</p>}
        </div>
        {badge != null && <span className={styles.panelBadge}>{badge}</span>}
        <span className={styles.chevron} aria-hidden="true">▾</span>
      </summary>
      <div className={styles.panelBody}>{children}</div>
    </details>
  );
}

/* Fila desplegable: resumen arriba, detalle al abrir */
function AccordionRow({ title, value, hint, pct, children }) {
  const width = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <details className={styles.accRow}>
      <summary className={styles.accSummary}>
        <span className={styles.accTitle}>{title}</span>
        <span className={styles.accValue}>
          {value}
          {hint && <small className={styles.accHint}>{hint}</small>}
        </span>
        <span className={styles.chevron} aria-hidden="true">▾</span>
        {pct != null && (
          <span className={styles.accBar}><span className={styles.accBarFill} style={{ width: `${width}%` }} /></span>
        )}
      </summary>
      <div className={styles.accBody}>{children}</div>
    </details>
  );
}

function AccMetric({ label, children }) {
  return (
    <div className={styles.accMetric}>
      <span className={styles.accMetricLabel}>{label}</span>
      <strong className={styles.accMetricValue}>{children}</strong>
    </div>
  );
}

export default function PacientesPage() {
  const router = useRouter();

  const [pacientes, setPacientes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [error, setError] = useState(null);

  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [filtroArt, setFiltroArt] = useState("todas");
  const [filtroCompletitud, setFiltroCompletitud] = useState("todos");
  const [filtroFechaDesde, setFiltroFechaDesde] = useState("");
  const [filtroFechaHasta, setFiltroFechaHasta] = useState("");

  // Filtros propios de la vista estadísticas
  const [statsFechaDesde, setStatsFechaDesde] = useState("");
  const [statsFechaHasta, setStatsFechaHasta] = useState("");
  const [statsFiltroArt, setStatsFiltroArt] = useState("todas");

  const [activeView, setActiveView] = useState("listado");
  const [printingId, setPrintingId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  const [ordenColumna, setOrdenColumna] = useState("fechaIngreso");
  const [ordenDireccion, setOrdenDireccion] = useState("desc");

  const [showUnionModal, setShowUnionModal] = useState(false);
  const [pacientesDuplicados, setPacientesDuplicados] = useState([]);
  const [principalId, setPrincipalId] = useState(null);

  const [facturacionData, setFacturacionData] = useState({});

  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");

  // ---- Carga de pacientes ----
  const fetchPacientes = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${FIREBASE_URL}/pacientes.json`);
      if (!res.ok) throw new Error("Error al cargar pacientes");
      const data = await res.json();
      if (!data) {
        setPacientes([]);
        return;
      }
      const arr = Object.entries(data).map(([id, value]) => ({
        id,
        ...value,
      }));
      arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setPacientes(arr);
    } catch (err) {
      console.error(err);
      setError("No se pudieron cargar los pacientes.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const unsub = onSharedValue("Facturacion",
      (snap) => setFacturacionData(snap.exists() ? snap.val() : {}),
      (err) => {
        console.error("Error al cargar facturación:", err);
        setFacturacionData({});
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    fetchPacientes();
  }, []);

  // ---- Lista de ART únicas ----
  const artOptions = useMemo(() => {
    const uniqueArts = Array.from(
      new Set(pacientes.map((p) => p.ART?.nombre?.trim()).filter(Boolean))
    );
    return uniqueArts.sort((a, b) => a.localeCompare(b, "es"));
  }, [pacientes]);

  // ---- Conversión de fecha ingreso a timestamp ----
  const fechaIngresoToTs = (fechaIngreso) => {
    if (!fechaIngreso) return null;
    const { dia, mes, anio } = fechaIngreso;
    if (!dia || !mes || !anio) return null;
    const d = new Date(`${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}T00:00:00`);
    return isNaN(d.getTime()) ? null : d.getTime();
  };

  // ---- Filtrado y ordenamiento para el listado ----
  const filteredPacientes = useMemo(() => {
    const tsDesde = filtroFechaDesde ? new Date(filtroFechaDesde + "T00:00:00").getTime() : null;
    const tsHasta = filtroFechaHasta ? new Date(filtroFechaHasta + "T23:59:59.999").getTime() : null;

    const filtrados = pacientes.filter((p) => {
      const fullName = `${p.trabajador?.apellido || ""} ${p.trabajador?.nombre || ""}`.toLowerCase();
      const dni = p.trabajador?.dni || "";
      const artNombre = p.ART?.nombre || "";
      const estado = p.estado || "abierto";
      const incompleto = pacienteIncompleto(p);

      const matchSearch = fullName.includes(searchTerm.toLowerCase()) || dni.includes(searchTerm);
      const matchEstado = filtroEstado === "todos" || estado === filtroEstado;
      const matchArt = filtroArt === "todas" || artNombre === filtroArt;
      const matchCompletitud =
        filtroCompletitud === "todos" ||
        (filtroCompletitud === "completos" && !incompleto) ||
        (filtroCompletitud === "incompletos" && !!incompleto);

      if (tsDesde !== null || tsHasta !== null) {
        const tsIngreso = fechaIngresoToTs(p.fechaIngreso);
        if (tsIngreso === null) return false;
        if (tsDesde !== null && tsIngreso < tsDesde) return false;
        if (tsHasta !== null && tsIngreso > tsHasta) return false;
      }

      return matchSearch && matchEstado && matchArt && matchCompletitud;
    });

    const sorted = [...filtrados];
    sorted.sort((a, b) => {
      let valA, valB;
      switch (ordenColumna) {
        case "nombre":
          valA = `${a.trabajador?.apellido || ""} ${a.trabajador?.nombre || ""}`.toLowerCase();
          valB = `${b.trabajador?.apellido || ""} ${b.trabajador?.nombre || ""}`.toLowerCase();
          break;
        case "dni":
          valA = a.trabajador?.dni || "";
          valB = b.trabajador?.dni || "";
          break;
        case "edad":
          valA = parseInt(a.trabajador?.edad, 10) || 0;
          valB = parseInt(b.trabajador?.edad, 10) || 0;
          break;
        case "art":
          valA = a.ART?.nombre || "";
          valB = b.ART?.nombre || "";
          break;
        case "nroSiniestro":
          valA = a.ART?.nroSiniestro || "";
          valB = b.ART?.nroSiniestro || "";
          break;
        case "fechaIngreso":
          valA = a.fechaIngreso?.iso || "";
          valB = b.fechaIngreso?.iso || "";
          break;
        case "estado":
          valA = a.estado || "abierto";
          valB = b.estado || "abierto";
          break;
        default:
          valA = a.createdAt || 0;
          valB = b.createdAt || 0;
      }
      if (typeof valA === "string") {
        return ordenDireccion === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return ordenDireccion === "asc" ? valA - valB : valB - valA;
    });

    return sorted;
  }, [
    pacientes, searchTerm, filtroEstado, filtroArt, filtroCompletitud,
    filtroFechaDesde, filtroFechaHasta, ordenColumna, ordenDireccion,
  ]);

  // ---- Pacientes para estadísticas ----
  const filteredPatientsForStats = useMemo(() => {
    const tsDesde = statsFechaDesde ? new Date(statsFechaDesde + "T00:00:00").getTime() : null;
    const tsHasta = statsFechaHasta ? new Date(statsFechaHasta + "T23:59:59.999").getTime() : null;

    return pacientes.filter((p) => {
      const artNombre = p.ART?.nombre || "";
      const matchArt = statsFiltroArt === "todas" || artNombre === statsFiltroArt;

      if (tsDesde !== null || tsHasta !== null) {
        const tsIngreso = fechaIngresoToTs(p.fechaIngreso);
        if (tsIngreso === null) return false;
        if (tsDesde !== null && tsIngreso < tsDesde) return false;
        if (tsHasta !== null && tsIngreso > tsHasta) return false;
      }

      return matchArt;
    });
  }, [pacientes, statsFechaDesde, statsFechaHasta, statsFiltroArt]);

  // ---- Estadísticas de pacientes ----
  const stats = useMemo(() => {
    const lista = filteredPatientsForStats;
    const total = lista.length;
    const abiertos = lista.filter((p) => (p.estado || "abierto") === "abierto").length;
    const cerrados = lista.filter((p) => (p.estado || "abierto") === "cerrado").length;
    const incompletos = lista.filter((p) => pacienteIncompleto(p)).length;
    const completos = total - incompletos;

    const edades = lista
      .map((p) => Number(p.trabajador?.edad))
      .filter((edad) => Number.isFinite(edad) && edad > 0);
    const promedioEdad = edades.length ? (edades.reduce((acc, n) => acc + n, 0) / edades.length).toFixed(1) : "—";
    const edadMin = edades.length ? Math.min(...edades) : "—";
    const edadMax = edades.length ? Math.max(...edades) : "—";

    const rangos = { "0-17": 0, "18-30": 0, "31-45": 0, "46-60": 0, "60+": 0 };
    edades.forEach((edad) => {
      if (edad <= 17) rangos["0-17"] += 1;
      else if (edad <= 30) rangos["18-30"] += 1;
      else if (edad <= 45) rangos["31-45"] += 1;
      else if (edad <= 60) rangos["46-60"] += 1;
      else rangos["60+"] += 1;
    });

    const sexos = lista.reduce(
      (acc, p) => {
        const sexo = String(p.trabajador?.sexo || "").toUpperCase();
        if (sexo === "M" || sexo === "MASCULINO") acc.m += 1;
        else if (sexo === "F" || sexo === "FEMENINO") acc.f += 1;
        else acc.sinDato += 1;
        return acc;
      },
      { m: 0, f: 0, sinDato: 0 }
    );

    const porArt = lista.reduce((acc, p) => {
      const art = p.ART?.nombre?.trim() || "Sin ART";
      const estado = p.estado || "abierto";
      const edad = Number(p.trabajador?.edad);
      const incompleto = pacienteIncompleto(p);
      if (!acc[art]) acc[art] = { art, total: 0, abiertos: 0, cerrados: 0, incompletos: 0, completos: 0, edades: [] };
      acc[art].total += 1;
      if (estado === "cerrado") acc[art].cerrados += 1;
      else acc[art].abiertos += 1;
      if (incompleto) acc[art].incompletos += 1;
      else acc[art].completos += 1;
      if (Number.isFinite(edad) && edad > 0) acc[art].edades.push(edad);
      return acc;
    }, {});

    const porArtArray = Object.values(porArt)
      .map((item) => ({
        ...item,
        porcentaje: total > 0 ? ((item.total / total) * 100).toFixed(1) : "0.0",
        promedioEdad: item.edades.length
          ? (item.edades.reduce((acc, n) => acc + n, 0) / item.edades.length).toFixed(1)
          : "—",
      }))
      .sort((a, b) => b.total - a.total || a.art.localeCompare(b.art, "es"));

    const ingresosPorMes = lista.reduce((acc, p) => {
      const fi = p.fechaIngreso || {};
      if (fi.anio && fi.mes) {
        const key = `${fi.anio}-${String(fi.mes).padStart(2, "0")}`;
        if (!acc[key]) acc[key] = { mes: key, total: 0, abiertos: 0, cerrados: 0 };
        acc[key].total += 1;
        if ((p.estado || "abierto") === "cerrado") acc[key].cerrados += 1;
        else acc[key].abiertos += 1;
      }
      return acc;
    }, {});

    const ingresosPorMesArray = Object.values(ingresosPorMes)
      .sort((a, b) => b.mes.localeCompare(a.mes))
      .slice(0, 12);

    const conTelefono = lista.filter((p) => p.trabajador?.telefono?.trim()).length;
    const conSiniestro = lista.filter((p) => p.ART?.nroSiniestro?.trim()).length;
    const sinSiniestro = total - conSiniestro;
    const tasaCierre = total > 0 ? ((cerrados / total) * 100).toFixed(1) : "0.0";
    const tasaCompletitud = total > 0 ? ((completos / total) * 100).toFixed(1) : "0.0";
    const artMasFrecuente = porArtArray[0]?.art || "—";
    const artMasFrecuenteCantidad = porArtArray[0]?.total || 0;

    return {
      total, abiertos, cerrados, incompletos, completos,
      promedioEdad, edadMin, edadMax, rangos, sexos,
      porArtArray, topArts: porArtArray.slice(0, 5),
      ingresosPorMesArray, conTelefono, conSiniestro, sinSiniestro,
      tasaCierre, tasaCompletitud, artMasFrecuente, artMasFrecuenteCantidad,
    };
  }, [filteredPatientsForStats]);

  // ---- Estadísticas de facturación ----
  const facturacionStats = useMemo(() => {
    const facturas = Object.values(facturacionData || {});
    if (!facturas.length) return null;

    const desdeTs = fechaDesde ? new Date(fechaDesde + "T00:00:00").getTime() : null;
    const hastaTs = fechaHasta ? new Date(fechaHasta + "T23:59:59.999").getTime() : null;

    let totalFacturado = 0;
    let totalBorradores = 0;
    const porArtMap = {};
    const porMesMap = {};

    facturas.forEach((f) => {
      const total = Number(
        f?.totales?.total ??
        f?.total ??
        (Number(f?.totales?.honorarios || 0) + Number(f?.totales?.gastos || 0)) ??
        0
      );
      const estado = f?.estado || (f?.cerradoAt ? "cerrado" : "borrador");
      const esCerrado = estado === "cerrado";
      const ts = esCerrado ? (f?.cerradoAt || f?.createdAt) : (f?.updatedAt || f?.createdAt);
      const tsNum = Number(ts) || 0;
      if (desdeTs !== null && tsNum < desdeTs) return;
      if (hastaTs !== null && tsNum > hastaTs) return;

      if (esCerrado) totalFacturado += total;
      else totalBorradores += total;

      const art = (
        f?.paciente?.artSeguro?.trim() ||
        f?.artNombre?.trim() ||
        f?.artSeguro?.trim() ||
        "Sin ART"
      );

      if (!porArtMap[art]) {
        porArtMap[art] = {
          art,
          cerrado: { total: 0, count: 0 },
          borrador: { total: 0, count: 0 },
        };
      }
      if (esCerrado) {
        porArtMap[art].cerrado.total += total;
        porArtMap[art].cerrado.count += 1;
      } else {
        porArtMap[art].borrador.total += total;
        porArtMap[art].borrador.count += 1;
      }

      if (tsNum) {
        const fecha = new Date(tsNum);
        if (!isNaN(fecha.getTime())) {
          const key = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}`;
          if (!porMesMap[key]) {
            porMesMap[key] = {
              mes: key,
              cerrado: { total: 0, count: 0 },
              borrador: { total: 0, count: 0 },
            };
          }
          if (esCerrado) {
            porMesMap[key].cerrado.total += total;
            porMesMap[key].cerrado.count += 1;
          } else {
            porMesMap[key].borrador.total += total;
            porMesMap[key].borrador.count += 1;
          }
        }
      }
    });

    const porArtArray = Object.values(porArtMap)
      .map((item) => ({
        ...item,
        totalGeneral: item.cerrado.total + item.borrador.total,
        countGeneral: item.cerrado.count + item.borrador.count,
      }))
      .sort((a, b) => b.totalGeneral - a.totalGeneral)
      .slice(0, 10);

    const porMesArray = Object.values(porMesMap)
      .map((item) => ({
        ...item,
        totalGeneral: item.cerrado.total + item.borrador.total,
        countGeneral: item.cerrado.count + item.borrador.count,
      }))
      .sort((a, b) => b.mes.localeCompare(a.mes))
      .slice(0, 12);

    return {
      totalFacturado,
      totalBorradores,
      totalGeneral: totalFacturado + totalBorradores,
      porArtArray,
      porMesArray,
    };
  }, [facturacionData, fechaDesde, fechaHasta]);

  // ---- Estadísticas de prácticas y médicos ----
  const consultasStats = useMemo(() => {
    const facturas = Object.values(facturacionData || {});
    if (!facturas.length) return null;

    const desdeTs = fechaDesde ? new Date(fechaDesde + "T00:00:00").getTime() : null;
    const hastaTs = fechaHasta ? new Date(fechaHasta + "T23:59:59.999").getTime() : null;

    const practicasCount = {};
    const medicosCount = {};

    facturas.forEach((f) => {
      const ts = Number(f?.cerradoAt || f?.updatedAt || f?.createdAt || 0);
      if (desdeTs !== null && ts < desdeTs) return;
      if (hastaTs !== null && ts > hastaTs) return;

      const procesarItems = (items) => {
        if (!Array.isArray(items)) return;
        items.forEach((item) => {
          const codigo = item?.codigo || item?.descripcion || item?.nombre || "Sin código";
          practicasCount[codigo] = (practicasCount[codigo] || 0) + 1;
          const medico = item?.prestadorNombre?.trim();
          if (medico) medicosCount[medico] = (medicosCount[medico] || 0) + 1;
        });
      };

      procesarItems(f.practicas);
      procesarItems(f.cirugias);
      procesarItems(f.laboratorios);
    });

    const topPracticas = Object.entries(practicasCount)
      .map(([nombre, count]) => ({ nombre, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const topMedicos = Object.entries(medicosCount)
      .map(([nombre, count]) => ({ nombre, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return { topPracticas, topMedicos };
  }, [facturacionData, fechaDesde, fechaHasta]);

  // ---- Handlers ----
  const handleSort = (columna) => {
    if (ordenColumna === columna) {
      setOrdenDireccion((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setOrdenColumna(columna);
    setOrdenDireccion("asc");
  };

  const handleToggleEstado = async (id, estadoActual) => {
    const nuevoEstado = estadoActual === "abierto" ? "cerrado" : "abierto";
    if (!confirm(`¿Cambiar estado a ${nuevoEstado.toUpperCase()}?`)) return;
    try {
      await fetch(`${FIREBASE_URL}/pacientes/${id}.json`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: nuevoEstado }),
      });
      espejarARTSilencioso(id);
      await fetchPacientes();
    } catch (error) {
      console.error(error);
      notify("Error al cambiar el estado.");
    }
  };

  const handleUnionClickGlobal = () => {
    const mapa = new Map();
    pacientes.forEach((p) => {
      const dni = p.trabajador?.dni?.replace(/\D/g, "");
      const nombre = `${p.trabajador?.apellido || ""} ${p.trabajador?.nombre || ""}`.trim().toLowerCase();
      const clave = dni || nombre;
      if (!clave) return;
      if (mapa.has(clave)) {
        mapa.get(clave).push(p);
      } else {
        mapa.set(clave, [p]);
      }
    });
    const grupos = [];
    for (const grupo of mapa.values()) {
      if (grupo.length > 1) grupos.push(grupo);
    }
    if (grupos.length === 0) {
      notify("No se encontraron duplicados.");
      return;
    }
    const primerGrupo = grupos[0];
    setPacientesDuplicados(primerGrupo);
    setPrincipalId(primerGrupo[0].id);
    setShowUnionModal(true);
  };

  const fusionarPacientes = async () => {
    if (!principalId) {
      notify("Selecciona un paciente principal.");
      return;
    }
    const principal = pacientesDuplicados.find((p) => p.id === principalId);
    const secundarios = pacientesDuplicados.filter((p) => p.id !== principalId);
    if (!principal) return;

    const combinarObjeto = (objPrincipal = {}, objSecundario = {}) => {
      const resultado = { ...objPrincipal };
      for (const key in objSecundario) {
        if (
          Object.prototype.hasOwnProperty.call(objSecundario, key) &&
          (!resultado[key] || resultado[key] === "" || resultado[key] === null)
        ) {
          resultado[key] = objSecundario[key];
        }
      }
      return resultado;
    };

    const nuevoData = {
      ART: combinarObjeto(principal.ART, secundarios[0]?.ART),
      empleador: combinarObjeto(principal.empleador, secundarios[0]?.empleador),
      trabajador: combinarObjeto(principal.trabajador, secundarios[0]?.trabajador),
      fechaIngreso: combinarObjeto(principal.fechaIngreso, secundarios[0]?.fechaIngreso),
      fechaDenuncia: combinarObjeto(principal.fechaDenuncia, secundarios[0]?.fechaDenuncia),
      prestador: principal.prestador || {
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
      },
      estado: principal.estado || "abierto",
      updatedAt: Date.now(),
    };

    try {
      await fetch(`${FIREBASE_URL}/pacientes/${principalId}.json`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(aMayusculasUpdate(`pacientes/${principalId}`, nuevoData)),
      });
      await Promise.all(secundarios.map((sec) => fetch(`${FIREBASE_URL}/pacientes/${sec.id}.json`, { method: "DELETE" })));
      // Las atenciones de los fusionados no se borran: quedan marcadas como eliminadas
      espejarARTSilencioso(principalId, secundarios.map((sec) => sec.id));
      await fetchPacientes();
      setShowUnionModal(false);
      notify("Pacientes fusionados correctamente.");
    } catch (error) {
      console.error(error);
      notify("Error al fusionar pacientes.");
    }
  };

  const handleDelete = async (id) => {
    if (!confirm("¿Estás seguro de eliminar este paciente?")) return;
    try {
      await fetch(`${FIREBASE_URL}/pacientes/${id}.json`, { method: "DELETE" });
      espejarARTSilencioso(id);
      await fetchPacientes();
    } catch (error) {
      console.error(error);
      notify("Error al eliminar.");
    }
  };

  const verEstosPacientes = () => {
    setFiltroFechaDesde(statsFechaDesde);
    setFiltroFechaHasta(statsFechaHasta);
    setFiltroArt(statsFiltroArt);
    setFiltroEstado("todos");
    setFiltroCompletitud("todos");
    setSearchTerm("");
    setActiveView("listado");
  };

  // ---- Impresión ----
  const getPrestadorDefault = (paciente) =>
    paciente.prestador || {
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

  const buildPayloadByType = (paciente, type) => {
    const basePayload = { ...paciente, prestador: getPrestadorDefault(paciente) };
    if (type === "evolucion") {
      return { ...basePayload, fechaIngreso: { ...basePayload.fechaIngreso, dia: "", mes: "", anio: "" } };
    }
    return basePayload;
  };

  const buildFileNameByType = (payload, type) => {
    const apellido = payload.trabajador?.apellido || "SIN_APELLIDO";
    const dni = payload.trabajador?.dni?.replace(/\D/g, "") || "SIN_DNI";
    const nroSiniestro = payload.ART?.nroSiniestro || "SINIESTRO";
    return type === "evolucion"
      ? `EVOLUCION_${apellido}_${dni}_${nroSiniestro}.pdf`
      : `ART_${apellido}_${dni}_${nroSiniestro}.pdf`;
  };

  const handlePrint = async (paciente, type = "art") => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      notify("El navegador bloqueó la ventana de impresión.");
      return;
    }
    printWindow.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8" /><title>Cargando...</title><style>html,body{margin:0;height:100%;display:grid;place-items:center;font-family:Arial,sans-serif;background:#f3f4f6}.loader{text-align:center;color:#111827}</style></head><body><div class="loader">Generando vista de impresión...</div></body></html>`);
    printWindow.document.close();
    setPrintingId(`${paciente.id}-${type}`);

    try {
      const payload = buildPayloadByType(paciente, type);
      const fileName = buildFileNameByType(payload, type);
      const res = await fetch("/api/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, fileName, templateName: type === "evolucion" ? "EVOLUCION.pdf" : "ART-COMPLETOS.pdf", pdfType: type }),
      });
      if (!res.ok) throw new Error(`Error ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      printWindow.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error(err);
      printWindow.document.open();
      printWindow.document.write(`<html><body><h2>Error</h2><pre>${String(err.message)}</pre></body></html>`);
      printWindow.document.close();
    } finally {
      setPrintingId(null);
    }
  };

  const handleWhatsAppClick = (paciente) => {
    const t = paciente.trabajador || {};
    const fullName = `${t.apellido || ""} ${t.nombre || ""}`.trim();
    const phone = t.telefono || "";
    const params = new URLSearchParams();
    if (phone) params.set("phone", phone);
    if (fullName) params.set("name", fullName);
    if (paciente.id) params.set("pacienteId", paciente.id);
    router.push(`/admin/comunicador?${params.toString()}`);
  };

  // ===== RENDER =====
  if (loading) {
    return (
      <div className={styles.loadingScreen}>
        <div className={styles.spinner} />
        <span>Cargando pacientes...</span>
      </div>
    );
  }

  if (error) {
    return <div className={styles.errorScreen}>{error}</div>;
  }

  return (
    <main className={styles.container}>
      {/* Header */}
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1 className={styles.pageTitle}>Pacientes</h1>
          <div className={styles.statsRow}>
            <span className={styles.statBadge} data-type="abierto">🟢 {stats.abiertos} abiertos</span>
            <span className={styles.statBadge} data-type="cerrado">🔴 {stats.cerrados} cerrados</span>
            <span className={styles.statBadge} data-type="total">{stats.total} total</span>
            <span className={styles.statBadge} data-type="incompleto">⚠️ {stats.incompletos} incompletos</span>
          </div>
        </div>
        <button type="button" className={styles.newBtn} onClick={() => router.push("/admin/pacientes/nuevo")}>
          <span>+</span> Nuevo Paciente
        </button>
      </header>

      {/* Tabs de vista + filtro de estado (switch) */}
      <nav className={styles.viewTabs} style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button className={`${styles.viewTab} ${activeView === "listado" ? styles.viewTabActive : ""}`} onClick={() => setActiveView("listado")}>📋 Listado</button>
          <button className={`${styles.viewTab} ${activeView === "estadisticas" ? styles.viewTabActive : ""}`} onClick={() => setActiveView("estadisticas")}>📊 Estadísticas</button>
        </div>
        <div style={{ display: "flex", gap: "0.25rem", background: "var(--tab-bg)", padding: "0.2rem", borderRadius: "0.6rem", border: "1px solid var(--border-color)" }}>
          <button
            className={`${styles.tab} ${filtroEstado === "todos" ? styles.tabActive : ""}`}
            onClick={() => setFiltroEstado("todos")}
            style={{ fontSize: "0.8rem", padding: "0.3rem 0.8rem" }}
          >
            Todos
          </button>
          <button
            className={`${styles.tab} ${filtroEstado === "abierto" ? styles.tabActive : ""}`}
            onClick={() => setFiltroEstado("abierto")}
            style={{ fontSize: "0.8rem", padding: "0.3rem 0.8rem" }}
          >
            🟢 Abiertos
          </button>
          <button
            className={`${styles.tab} ${filtroEstado === "cerrado" ? styles.tabActive : ""}`}
            onClick={() => setFiltroEstado("cerrado")}
            style={{ fontSize: "0.8rem", padding: "0.3rem 0.8rem" }}
          >
            🔴 Cerrados
          </button>
        </div>
      </nav>

      {activeView === "listado" ? (
        <>
          {/* Filtros del listado */}
          <section className={styles.filterBarNew}>
            {/* Fila 1: Filtros (ART, Carga, Ingreso) + botones de acción */}
            <div className={styles.filterRow} style={{ flexWrap: "wrap" }}>
              <div className={styles.filterInputGroup}>
                <span className={styles.filterLabel}>ART</span>
                <select value={filtroArt} onChange={(e) => setFiltroArt(e.target.value)} className={styles.selectInputNew}>
                  <option value="todas">Todas</option>
                  {artOptions.map((art) => (<option key={art} value={art}>{art.toUpperCase()}</option>))}
                </select>
              </div>
              <div className={styles.filterInputGroup}>
                <span className={styles.filterLabel}>Carga</span>
                <select value={filtroCompletitud} onChange={(e) => setFiltroCompletitud(e.target.value)} className={styles.selectInputNew}>
                  <option value="todos">Todos</option>
                  <option value="completos">✅ Completos</option>
                  <option value="incompletos">⚠️ Incompletos</option>
                </select>
              </div>
              <div className={styles.filterInputGroup}>
                <span className={styles.filterLabel}>📅 Ingreso</span>
                <div className={styles.dateRangeGroup}>
                  <input type="date" value={filtroFechaDesde} onChange={(e) => setFiltroFechaDesde(e.target.value)} className={styles.dateInput} max={filtroFechaHasta || undefined} />
                  <span className={styles.dateSeparator}>—</span>
                  <input type="date" value={filtroFechaHasta} onChange={(e) => setFiltroFechaHasta(e.target.value)} className={styles.dateInput} min={filtroFechaDesde || undefined} />
                </div>
              </div>
              {/* Botones de acción en la misma fila */}
              <button type="button" className={styles.clearAllBtn} onClick={() => {
                setFiltroEstado("todos");
                setFiltroArt("todas");
                setFiltroCompletitud("todos");
                setFiltroFechaDesde("");
                setFiltroFechaHasta("");
                setSearchTerm("");
              }}>
                ✕ Limpiar filtros
              </button>
              <button type="button" className={styles.duplicadosBtnNew} onClick={handleUnionClickGlobal}>🔍 Duplicados</button>
            </div>

            {/* Fila 2: Buscador (ocupa todo el ancho) */}
            <div className={styles.filterRow} style={{ marginTop: "0.5rem" }}>
              <div className={styles.filterInputGroup} style={{ flex: "1 1 100%", minWidth: "200px" }}>
                <span className={styles.filterLabel}>🔍</span>
                <input
                  type="search"
                  placeholder="Buscar por nombre o DNI..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className={styles.searchInputNew}
                  style={{ width: "100%", minWidth: "unset" }}
                />
              </div>
            </div>
          </section>

          <div className={styles.resultsSummary}>
            <span>Mostrando <strong>{filteredPacientes.length}</strong> de <strong>{pacientes.length}</strong> pacientes</span>
            <div className={styles.sortControls}>
              <label className={styles.filterLabel} htmlFor="ordenPacientes">Ordenar</label>
              <select id="ordenPacientes" value={ordenColumna} onChange={(e) => setOrdenColumna(e.target.value)} className={styles.sortSelect}>
                {SORT_OPTIONS.map(([key, label]) => (<option key={key} value={key}>{label}</option>))}
              </select>
              <button type="button" className={styles.iconBtn} title={ordenDireccion === "asc" ? "Ascendente" : "Descendente"} onClick={() => setOrdenDireccion((prev) => (prev === "asc" ? "desc" : "asc"))}>
                {ordenDireccion === "asc" ? "↑" : "↓"}
              </button>
            </div>
          </div>

          {filteredPacientes.length === 0 ? (
            <div className={styles.empty}><div className={styles.emptyIcon}>🔍</div><p>No se encontraron pacientes con esos filtros.</p></div>
          ) : (
            <section className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {SORT_OPTIONS.map(([key, label, colClass]) => (
                      <th key={key} className={`${styles.sortable} ${colClass.split(" ").map((c) => styles[c]).join(" ")}`}>
                        <button type="button" className={styles.sortButton} onClick={() => handleSort(key)}>
                          <span>{label}</span>
                          {ordenColumna === key && <span className={styles.sortArrow}>{ordenDireccion === "asc" ? "↑" : "↓"}</span>}
                        </button>
                      </th>
                    ))}
                    <th className={`${styles.accionesHeader} ${styles.colAcciones} ${styles.optMd}`}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPacientes.map((paciente) => {
                    const t = paciente.trabajador || {};
                    const art = paciente.ART || {};
                    const fi = paciente.fechaIngreso || {};
                    const estado = paciente.estado || "abierto";
                    const incompleto = pacienteIncompleto(paciente);
                    const nombreCompleto = `${t.apellido || ""} ${t.nombre || ""}`.trim() || "—";
                    const expanded = expandedId === paciente.id;
                    const ingreso = fi.dia && fi.mes && fi.anio ? `${fi.dia}/${fi.mes}/${fi.anio}` : "—";
                    const acciones = (
                      <div className={styles.actionsCellContent}>
                        <button className={styles.iconBtn} title="Editar" onClick={() => router.push(`/admin/pacientes/editar/${paciente.id}`)}>✏️</button>
                        <button className={`${styles.iconBtn} ${styles.iconBtnDanger}`} title="Eliminar" onClick={singleFlight("app/admin/pacientes/page:handleDelete", () => handleDelete(paciente.id))}>🗑️</button>
                        {t.telefono && <button className={`${styles.iconBtn} ${styles.iconBtnWa}`} title="WhatsApp" onClick={() => handleWhatsAppClick(paciente)}>📱</button>}
                        <button className={`${styles.iconBtn} ${styles.iconBtnPrint}`} title="ART completo" onClick={() => handlePrint(paciente, "art")} disabled={printingId === `${paciente.id}-art`}>{printingId === `${paciente.id}-art` ? "⏳" : "🖨️"}</button>
                        <button className={`${styles.iconBtn} ${styles.iconBtnPrint}`} title="Evolución" onClick={() => handlePrint(paciente, "evolucion")} disabled={printingId === `${paciente.id}-evolucion`}>{printingId === `${paciente.id}-evolucion` ? "⏳" : "📄"}</button>
                      </div>
                    );
                    return (
                      <Fragment key={paciente.id}>
                      <tr className={`${estado === "cerrado" ? styles.rowCerrado : ""} ${expanded ? styles.rowExpanded : ""}`}>
                        <td data-label="Paciente">
                          <div className={styles.cellNameContent}>
                            <button
                              type="button"
                              className={styles.rowToggle}
                              aria-expanded={expanded}
                              aria-label={expanded ? "Ocultar detalle" : "Ver detalle"}
                              onClick={() => setExpandedId(expanded ? null : paciente.id)}
                            >
                              <span className={styles.chevron} aria-hidden="true">▾</span>
                            </button>
                            <span className={styles.patientName}>{nombreCompleto}</span>
                            {incompleto && <span className={styles.incompletoIcon} title={`Faltan: ${incompleto.join(", ")}`}>⚠️</span>}
                          </div>
                        </td>
                        <td data-label="DNI" className={styles.optMd}><span className={styles.cellTextWrap}>{t.dni || "—"}</span></td>
                        <td data-label="Edad" className={styles.optLg}>{t.edad ? `${t.edad}` : "—"}</td>
                        <td data-label="ART"><span className={styles.artTag}>{(art.nombre || "—").toUpperCase()}</span></td>
                        <td data-label="N° Siniestro" className={`${styles.mono} ${styles.optLg}`}><span className={styles.cellTextWrap}>{art.nroSiniestro || "—"}</span></td>
                        <td data-label="Ingreso" className={`${styles.mono} ${styles.optLg}`}>{ingreso}</td>
                        <td data-label="Estado" onDoubleClick={() => handleToggleEstado(paciente.id, estado)} style={{ cursor: "pointer" }} title="Doble clic para cambiar estado">
                          <span className={estado === "abierto" ? styles.bolitaVerde : styles.bolitaRoja} />
                        </td>
                        <td data-label="Acciones" className={styles.optMd}>{acciones}</td>
                      </tr>
                      {expanded && (
                        <tr className={styles.detailRow}>
                          <td colSpan={8}>
                            <div className={styles.detailGrid}>
                              <div className={styles.accMetric}><span className={styles.accMetricLabel}>DNI</span><strong className={styles.accMetricValue}>{t.dni || "—"}</strong></div>
                              <div className={styles.accMetric}><span className={styles.accMetricLabel}>Edad</span><strong className={styles.accMetricValue}>{t.edad || "—"}</strong></div>
                              <div className={styles.accMetric}><span className={styles.accMetricLabel}>N° Siniestro</span><strong className={`${styles.accMetricValue} ${styles.mono}`}>{art.nroSiniestro || "—"}</strong></div>
                              <div className={styles.accMetric}><span className={styles.accMetricLabel}>Ingreso</span><strong className={`${styles.accMetricValue} ${styles.mono}`}>{ingreso}</strong></div>
                              {incompleto && <div className={`${styles.accMetric} ${styles.detailWide}`}><span className={styles.accMetricLabel}>⚠️ Faltan datos</span><strong className={styles.accMetricValue}>{incompleto.join(", ")}</strong></div>}
                            </div>
                            <div className={styles.detailActions}>{acciones}</div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
        </>
      ) : (
        /* VISTA ESTADÍSTICAS */
        <section className={styles.statsLayout}>
          <div className={styles.statsHeader}>
            <div>
              <h2 className={styles.statsTitle}>Estadísticas de pacientes</h2>
              <p className={styles.statsSubtitle}>Filtra por fecha de ingreso y ART para ver métricas específicas.</p>
            </div>
            <span className={styles.statsTotalBadge}>{stats.total} pacientes en el período</span>
          </div>

          <div className={styles.statsFilterRow}>
            <div className={styles.filterInputGroup}>
              <span className={styles.filterLabel}>📅 Ingreso</span>
              <input type="date" value={statsFechaDesde} onChange={(e) => setStatsFechaDesde(e.target.value)} className={styles.dateInput} max={statsFechaHasta || undefined} />
              <span className={styles.dateSeparator}>—</span>
              <input type="date" value={statsFechaHasta} onChange={(e) => setStatsFechaHasta(e.target.value)} className={styles.dateInput} min={statsFechaDesde || undefined} />
            </div>
            <div className={styles.filterInputGroup}>
              <span className={styles.filterLabel}>ART</span>
              <select value={statsFiltroArt} onChange={(e) => setStatsFiltroArt(e.target.value)} className={styles.selectInputNew}>
                <option value="todas">Todas</option>
                {artOptions.map((art) => (<option key={art} value={art}>{art.toUpperCase()}</option>))}
              </select>
            </div>
            <button type="button" className={styles.clearAllBtn} onClick={() => { setStatsFechaDesde(""); setStatsFechaHasta(""); setStatsFiltroArt("todas"); }}>Limpiar filtros</button>
            <button type="button" className={styles.duplicadosBtnNew} onClick={verEstosPacientes}>👁️ Ver estos pacientes</button>
          </div>

          <div className={styles.kpiGrid}>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>👥</span><div><span className={styles.kpiLabel}>Total pacientes</span><strong className={styles.kpiValue}>{stats.total}</strong></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>🟢</span><div><span className={styles.kpiLabel}>Abiertos</span><strong className={styles.kpiValue}>{stats.abiertos}</strong><small className={styles.kpiHint}>{stats.total ? ((stats.abiertos / stats.total) * 100).toFixed(1) : 0}%</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>🔴</span><div><span className={styles.kpiLabel}>Cerrados</span><strong className={styles.kpiValue}>{stats.cerrados}</strong><small className={styles.kpiHint}>{stats.tasaCierre}% cierre</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>✅</span><div><span className={styles.kpiLabel}>Completitud</span><strong className={styles.kpiValue}>{stats.tasaCompletitud}%</strong><small className={styles.kpiHint}>{stats.completos} completos / {stats.incompletos} incompletos</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>🎂</span><div><span className={styles.kpiLabel}>Edad promedio</span><strong className={styles.kpiValue}>{stats.promedioEdad === "—" ? "—" : `${stats.promedioEdad}`}</strong><small className={styles.kpiHint}>Min {stats.edadMin} / Max {stats.edadMax}</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>🏥</span><div><span className={styles.kpiLabel}>ART principal</span><strong className={styles.kpiValueSmall}>{stats.artMasFrecuente.toUpperCase()}</strong><small className={styles.kpiHint}>{stats.artMasFrecuenteCantidad} pacientes</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>📱</span><div><span className={styles.kpiLabel}>Con teléfono</span><strong className={styles.kpiValue}>{stats.conTelefono}</strong><small className={styles.kpiHint}>{stats.total ? ((stats.conTelefono / stats.total) * 100).toFixed(1) : 0}% contactables</small></div></article>
            <article className={styles.kpiCard}><span className={styles.kpiIcon}>📄</span><div><span className={styles.kpiLabel}>Sin N° siniestro</span><strong className={styles.kpiValue}>{stats.sinSiniestro}</strong><small className={styles.kpiHint}>Revisar carga administrativa</small></div></article>
          </div>

          <div className={styles.statsGrid}>
            <StatsPanel large title="Resumen por ART" subtitle="Tocá una ART para ver estado, completitud y edad.">
              <div className={styles.accList}>
                {stats.porArtArray.length === 0 ? <div className={styles.emptyMini}>No hay datos.</div> :
                  stats.porArtArray.map((item) => (
                    <AccordionRow key={item.art} title={item.art.toUpperCase()} value={item.total} hint={`${item.porcentaje}%`} pct={Number(item.porcentaje)}>
                      <AccMetric label="Abiertos"><span className={styles.statusPillGreen}>{item.abiertos}</span></AccMetric>
                      <AccMetric label="Cerrados"><span className={styles.statusPillRed}>{item.cerrados}</span></AccMetric>
                      <AccMetric label="Incompletos"><span className={item.incompletos > 0 ? styles.statusPillYellow : styles.statusPillNeutral}>{item.incompletos}</span></AccMetric>
                      <AccMetric label="Prom. edad">{item.promedioEdad === "—" ? "—" : `${item.promedioEdad} años`}</AccMetric>
                    </AccordionRow>
                  ))
                }
              </div>
            </StatsPanel>

            <StatsPanel title="Distribución por sexo">
              <div className={styles.compactList}>
                <div className={styles.compactItem}><span>👨 Masculino</span><strong>{stats.sexos.m} <small>({stats.total ? ((stats.sexos.m / stats.total) * 100).toFixed(1) : 0}%)</small></strong></div>
                <div className={styles.compactItem}><span>👩 Femenino</span><strong>{stats.sexos.f} <small>({stats.total ? ((stats.sexos.f / stats.total) * 100).toFixed(1) : 0}%)</small></strong></div>
                <div className={styles.compactItem} style={{ background: "var(--btn-ghost-hover)" }} title="Sin dato de sexo">
                  <span>❔ Sin dato</span><strong>{stats.sexos.sinDato} <small>({stats.total ? ((stats.sexos.sinDato / stats.total) * 100).toFixed(1) : 0}%)</small></strong>
                </div>
              </div>
            </StatsPanel>

            <StatsPanel title="Rango etario">
              <div className={styles.compactList}>
                {Object.entries(stats.rangos).map(([rango, count]) => {
                  const pct = stats.total ? ((count / stats.total) * 100).toFixed(1) : 0;
                  return (<div key={rango} className={styles.compactItem}><span>{rango} años</span><strong>{count} <small>({pct}%)</small></strong></div>);
                })}
              </div>
            </StatsPanel>

            <StatsPanel title="Ingresos por mes" badge={stats.ingresosPorMesArray.length || null} defaultOpen={false}>
              <div className={styles.compactList}>
                {stats.ingresosPorMesArray.length === 0 ? <div className={styles.emptyMini}>No hay datos.</div> :
                  stats.ingresosPorMesArray.map((item) => (<div key={item.mes} className={styles.compactItem}><span>{item.mes}</span><strong>{item.total}</strong></div>))
                }
              </div>
            </StatsPanel>

            <StatsPanel title="Calidad de datos">
              <div className={styles.compactList}>
                <div className={styles.compactItem}><span>✅ Completos</span><strong>{stats.completos}</strong></div>
                <div className={styles.compactItem}><span>⚠️ Incompletos</span><strong>{stats.incompletos}</strong></div>
                <div className={styles.compactItem}><span>📱 Con teléfono</span><strong>{stats.conTelefono}</strong></div>
                <div className={styles.compactItem}><span>📄 Con siniestro</span><strong>{stats.conSiniestro}</strong></div>
              </div>
            </StatsPanel>
          </div>

          {/* Facturación */}
          <div className={styles.statsHeader} style={{ marginTop: "1rem" }}>
            <div><h2 className={styles.statsTitle}>💰 Facturación</h2><p className={styles.statsSubtitle}>Usa los filtros de fecha para analizar la facturación.</p></div>
            <span className={styles.statsTotalBadge}>{facturacionStats ? `Total general: $${facturacionStats.totalGeneral.toLocaleString()}` : "Sin datos"}</span>
          </div>
          <div className={styles.statsFilterRow} style={{ justifyContent: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", color: "var(--text-secondary)", fontSize: "0.9rem" }}>
              Desde <input type="date" className={styles.selectInput} value={fechaDesde} onChange={(e) => setFechaDesde(e.target.value)} max={fechaHasta || undefined} />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", color: "var(--text-secondary)", fontSize: "0.9rem" }}>
              Hasta <input type="date" className={styles.selectInput} value={fechaHasta} onChange={(e) => setFechaHasta(e.target.value)} min={fechaDesde || undefined} />
            </label>
            {(fechaDesde || fechaHasta) && <button type="button" className={styles.clearAllBtn} onClick={() => { setFechaDesde(""); setFechaHasta(""); }}>Limpiar fechas</button>}
          </div>
          {facturacionStats && (
            <>
              <div className={styles.kpiGrid}>
                <article className={styles.kpiCard}><span className={styles.kpiIcon}>✅</span><div><span className={styles.kpiLabel}>Facturado (cerrado)</span><strong className={styles.kpiValue}>${facturacionStats.totalFacturado.toLocaleString()}</strong></div></article>
                <article className={styles.kpiCard}><span className={styles.kpiIcon}>📝</span><div><span className={styles.kpiLabel}>Borradores</span><strong className={styles.kpiValue}>${facturacionStats.totalBorradores.toLocaleString()}</strong></div></article>
              </div>
              <div className={styles.statsGrid}>
                <StatsPanel large title="Facturación por ART" subtitle="Tocá una ART para ver facturado y borradores.">
                  <div className={styles.accList}>
                    {facturacionStats.porArtArray.length === 0 ? <div className={styles.emptyMini}>No hay datos.</div> :
                      facturacionStats.porArtArray.map((item) => {
                        const pct = facturacionStats.totalGeneral ? (item.totalGeneral / facturacionStats.totalGeneral) * 100 : 0;
                        return (
                          <AccordionRow key={item.art} title={item.art.toUpperCase()} value={`$${item.totalGeneral.toLocaleString()}`} hint={`${pct.toFixed(1)}%`} pct={pct}>
                            <AccMetric label={`Facturado (${item.cerrado.count})`}>${item.cerrado.total.toLocaleString()}</AccMetric>
                            <AccMetric label={`Borradores (${item.borrador.count})`}>${item.borrador.total.toLocaleString()}</AccMetric>
                          </AccordionRow>
                        );
                      })
                    }
                  </div>
                </StatsPanel>
                <StatsPanel title="Facturación mensual" badge={facturacionStats.porMesArray.length || null}>
                  <div className={styles.accList}>
                    {facturacionStats.porMesArray.length === 0 ? <div className={styles.emptyMini}>No hay datos.</div> :
                      facturacionStats.porMesArray.map((item) => (
                        <AccordionRow key={item.mes} title={item.mes} value={`$${item.totalGeneral.toLocaleString()}`}>
                          <AccMetric label="Facturado">${item.cerrado.total.toLocaleString()}</AccMetric>
                          <AccMetric label="Borradores">${item.borrador.total.toLocaleString()}</AccMetric>
                        </AccordionRow>
                      ))
                    }
                  </div>
                </StatsPanel>
              </div>
            </>
          )}

          {/* Prácticas y médicos */}
          {consultasStats && (
            <>
              <div className={styles.statsHeader} style={{ marginTop: "1rem" }}><div><h2 className={styles.statsTitle}>🩺 Atenciones</h2><p className={styles.statsSubtitle}>Prácticas más frecuentes y médicos que más atienden.</p></div></div>
              <div className={styles.statsGrid}>
                <StatsPanel title="Prácticas más usadas">
                  <div className={styles.compactList}>
                    {consultasStats.topPracticas.map((p) => {
                      const pct = consultasStats.topPracticas[0].count > 0 ? ((p.count / consultasStats.topPracticas[0].count) * 100).toFixed(0) : 0;
                      return (<div key={p.nombre} className={styles.compactItem}><span>{p.nombre}</span><strong>{p.count} <small>({pct}%)</small></strong></div>);
                    })}
                  </div>
                </StatsPanel>
                <StatsPanel title="Médicos con más atenciones">
                  <div className={styles.compactList}>
                    {consultasStats.topMedicos.map((m) => {
                      const pct = consultasStats.topMedicos[0].count > 0 ? ((m.count / consultasStats.topMedicos[0].count) * 100).toFixed(0) : 0;
                      return (<div key={m.nombre} className={styles.compactItem}><span>{m.nombre}</span><strong>{m.count} <small>({pct}%)</small></strong></div>);
                    })}
                  </div>
                </StatsPanel>
              </div>
            </>
          )}
          {!facturacionStats && !consultasStats && <div className={styles.emptyMini} style={{ textAlign: "center", padding: "2rem" }}>No hay datos de facturación ni consultas para mostrar.</div>}
        </section>
      )}

      {/* Modal unión duplicados */}
      {showUnionModal && (
        <div className={styles.unionOverlay}>
          <div className={styles.unionPanel}>
            <div className={styles.unionHeader}><h3>Fusionar pacientes duplicados</h3><button type="button" className={styles.closeBtn} onClick={() => setShowUnionModal(false)}>✕</button></div>
            <p>Selecciona el paciente principal. Se conservarán sus datos y se completarán con los de los demás.</p>
            <div className={styles.unionList}>
              {pacientesDuplicados.map((p) => {
                const t = p.trabajador || {};
                const fullName = `${t.apellido || ""} ${t.nombre || ""}`.trim() || "Sin nombre";
                const dni = t.dni || "Sin DNI";
                return (
                  <label key={p.id} className={styles.unionItem}>
                    <input type="radio" name="principal" value={p.id} checked={principalId === p.id} onChange={() => setPrincipalId(p.id)} />
                    <span>{fullName} ({dni})</span>
                  </label>
                );
              })}
            </div>
            <div className={styles.unionActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setShowUnionModal(false)}>Cancelar</button>
              <button type="button" className={styles.saveBtn} onClick={singleFlight("app/admin/pacientes/page:fusionarPacientes", fusionarPacientes)}>Fusionar</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}