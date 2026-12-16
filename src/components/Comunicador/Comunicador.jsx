"use client";
// Comunicador (envío rápido de WhatsApp) compartido por los paneles ROOT, ART, PAMI, Obras sociales
// y Admisión (pedido del usuario, 2026-12-16).
//
// Cada usuario ve solo los pacientes de las coberturas de su rol (lib/coberturaRol.js):
//   ART -> pacientes (ART) · PAMI -> PAMI/pacientes · OS -> OS/pacientes · Admisión, ROOT -> todas
//   (incluye pacientes-privados).
// Si el usuario ve más de una cobertura (Admisión, o alguien con dos roles), cada resultado muestra su
// cobertura con una etiqueta de color, hay filtros por cobertura y se avisa si el mismo DNI figura en
// otra cobertura. Las plantillas de mensajes van según la cobertura del paciente elegido
// (plantillas.js; las nuevas se guardan en el nodo de esa cobertura).
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "@/context/SessionContext";
import { DB_URL } from "@/lib/config";
import { getShared } from "@/lib/dbCache";
import { coberturasPermitidas } from "@/lib/coberturaRol";
import { dniCanon } from "@/lib/dni";
import { notify } from "@/lib/notify";
import { BIOQUIMICOS, CARDIOLOGOS, NODO_PLANTILLAS, PLANTILLAS_DEFECTO } from "./plantillas";
import styles from "./comunicador.module.css";

const RECENT_KEY = "wa-recientes-v2"; // ids "COBERTURA:clave" (v1 solo tenía ART)

export const COBERTURAS_COM = [
  { id: "ART", label: "ART", path: "pacientes", clase: "cobART" },
  { id: "PAMI", label: "PAMI", path: "PAMI/pacientes", clase: "cobPAMI" },
  { id: "OS", label: "Obra social", path: "OS/pacientes", clase: "cobOS" },
  { id: "PRIVADO", label: "Privado", path: "pacientes-privados", clase: "cobPRIVADO" },
];
const COB = Object.fromEntries(COBERTURAS_COM.map((c) => [c.id, c]));

const sinTildes = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const normalizePhone = (value = "") => String(value).replace(/\D/g, "");

const autoPrefixPhone = (raw) => {
  const digits = normalizePhone(raw);
  if (!digits) return "";
  if (digits.startsWith("54")) return digits;
  if (digits.length === 10) return `549${digits}`;
  return digits;
};

/** Registro de cualquier cobertura -> forma común del comunicador. */
function normalizarPaciente(cobertura, key, v) {
  const t = v.trabajador || {};
  const apellido = v.apellido || t.apellido || "";
  const nombre = v.nombre || t.nombre || "";
  const estado = String(v.estado || "").toLowerCase();
  const activo =
    cobertura === "ART" ? estado !== "cerrado" : !["fallecido", "baja", "inactivo", "cerrado"].includes(estado);
  return {
    id: `${cobertura}:${key}`,
    cobertura,
    key,
    apellido,
    nombre,
    fullName: `${apellido} ${nombre}`.trim(),
    dni: String(t.dni ?? v.dni ?? v.documento ?? "").trim(),
    phone: String(v.telefono || t.telefono || "").trim(),
    art: v.ART?.nombre || "",
    siniestro: v.ART?.nroSiniestro || "",
    obraSocial: cobertura === "PAMI" ? "PAMI" : v.obraSocial || "",
    afiliado: v.afiliado || "",
    activo,
    ts: Number(v.updatedAt || v.createdAt || 0),
  };
}

function Etiqueta({ cob }) {
  return <span className={`${styles.cobTag} ${styles[COB[cob].clase]}`}>{COB[cob].label}</span>;
}

/** Texto de {datosCobertura} según la cobertura del mensaje. */
function datosCoberturaTexto(cob, { art, siniestro, obraSocial, afiliado }) {
  if (cob === "ART") {
    return art || siniestro
      ? `\n\n📋 *Datos de la ART:*\n• ART: ${art || "No especificada"}\n• Nro. de Siniestro: ${siniestro || "No especificado"}`
      : "";
  }
  if (cob === "PAMI") return afiliado ? `\n\n📋 *PAMI* · Afiliado N° ${afiliado}` : "";
  if (cob === "OS") {
    return obraSocial || afiliado
      ? `\n\n📋 *Obra social:* ${obraSocial || "No especificada"}${afiliado ? `\n• Afiliado N° ${afiliado}` : ""}`
      : "";
  }
  return "";
}

export default function Comunicador() {
  const searchParams = useSearchParams();
  const { usuario } = useSession();
  const roles = usuario?.roles;
  // Coberturas que puede ver el usuario (en el orden de COBERTURAS_COM)
  const permitidas = useMemo(() => {
    const ok = coberturasPermitidas(roles || []);
    return COBERTURAS_COM.filter((c) => ok.includes(c.id)).map((c) => c.id);
  }, [roles]);
  const varias = permitidas.length > 1;

  // Formulario
  const [phone, setPhone] = useState(() => searchParams.get("phone") || "");
  const [name, setName] = useState(() => searchParams.get("name") || "");
  const [dia, setDia] = useState("");
  const [hora, setHora] = useState("");
  const [bioquimico, setBioquimico] = useState("tabeni");
  const [cardiologo, setCardiologo] = useState("capovilla");
  const [art, setArt] = useState("");
  const [siniestro, setSiniestro] = useState("");
  const [obraSocial, setObraSocial] = useState("");
  const [afiliado, setAfiliado] = useState("");
  const [cobMensaje, setCobMensaje] = useState(null); // cobertura del mensaje (la del paciente elegido)
  const [mensaje, setMensaje] = useState(null);
  const [preview, setPreview] = useState("");
  const [previewEditado, setPreviewEditado] = useState(false);

  // Plantillas guardadas por cobertura (se cargan al usarlas)
  const [guardadas, setGuardadas] = useState({});
  const [modalOpen, setModalOpen] = useState(false);
  const [newMsgLabel, setNewMsgLabel] = useState("");
  const [newMsgText, setNewMsgText] = useState("");
  const [newMsgRequiresDate, setNewMsgRequiresDate] = useState(false);
  const [savingMsg, setSavingMsg] = useState(false);

  // Pacientes
  const [pacientes, setPacientes] = useState([]);
  const [loadingPacientes, setLoadingPacientes] = useState(true);
  const [fallidas, setFallidas] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filtroCob, setFiltroCob] = useState("TODAS");
  const [selectedId, setSelectedId] = useState(null);
  const [soloActivos, setSoloActivos] = useState(false);
  const [recientes, setRecientes] = useState(() => {
    if (typeof window === "undefined") return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [showHistory, setShowHistory] = useState(false);

  const cobActual = cobMensaje && permitidas.includes(cobMensaje) ? cobMensaje : permitidas[0] || "PRIVADO";

  // Pacientes de cada cobertura permitida (una lectura compartida por nodo)
  const permitidasKey = permitidas.join(",");
  useEffect(() => {
    if (!permitidasKey) return undefined;
    let vivo = true;
    (async () => {
      const lista = [];
      const errores = [];
      await Promise.all(
        permitidasKey.split(",").map(async (cob) => {
          try {
            const data = (await getShared(COB[cob].path)).val() || {};
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === "object") lista.push(normalizarPaciente(cob, k, v));
            }
          } catch (e) {
            console.error(`Comunicador: no se pudieron leer los pacientes ${cob}`, e);
            errores.push(cob);
          }
        })
      );
      if (!vivo) return;
      setPacientes(lista);
      setFallidas(errores);
      setLoadingPacientes(false);
    })();
    return () => {
      vivo = false;
    };
  }, [permitidasKey]);

  // Plantillas guardadas de la cobertura en uso
  useEffect(() => {
    if (guardadas[cobActual] !== undefined) return undefined;
    let vivo = true;
    fetch(`${DB_URL}/${NODO_PLANTILLAS[cobActual]}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!vivo) return;
        const lista = data && typeof data === "object" ? Object.entries(data).map(([id, val]) => ({ ...val, id })) : [];
        setGuardadas((prev) => ({ ...prev, [cobActual]: lista }));
      });
    return () => {
      vivo = false;
    };
  }, [cobActual, guardadas]);

  const mensajesList = useMemo(() => {
    const merged = { ...PLANTILLAS_DEFECTO[cobActual] };
    for (const m of guardadas[cobActual] || []) merged[m.id] = m;
    return merged;
  }, [cobActual, guardadas]);

  const mensajeId = mensaje && mensajesList[mensaje] ? mensaje : Object.keys(mensajesList)[0];
  const activeMessageObj = useMemo(() => mensajesList[mensajeId] || {}, [mensajesList, mensajeId]);
  const requiresDateTime = Boolean(activeMessageObj.requiresDate);

  // Debounce de la búsqueda
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // DNI -> coberturas en las que figura (para avisar si el mismo paciente está en otra)
  const coberturasPorDni = useMemo(() => {
    const m = new Map();
    for (const p of pacientes) {
      const d = dniCanon(p.dni);
      if (d.length < 6) continue;
      if (!m.has(d)) m.set(d, new Set());
      m.get(d).add(p.cobertura);
    }
    return m;
  }, [pacientes]);

  const conteo = useMemo(() => {
    const c = { TODAS: pacientes.length };
    for (const p of pacientes) c[p.cobertura] = (c[p.cobertura] || 0) + 1;
    return c;
  }, [pacientes]);

  const sortedFiltered = useMemo(() => {
    const term = sinTildes(debouncedSearch);
    if (!term) return [];
    const palabras = term.split(/\s+/).filter(Boolean);
    const digitos = normalizePhone(term);
    return pacientes
      .filter((p) => filtroCob === "TODAS" || p.cobertura === filtroCob)
      .filter((p) => !soloActivos || p.activo)
      .filter((p) => {
        const nombre = sinTildes(p.fullName);
        if (palabras.every((w) => nombre.includes(w))) return true;
        if (digitos.length >= 3) {
          return normalizePhone(p.dni).includes(digitos) || normalizePhone(p.phone).includes(digitos);
        }
        return false;
      })
      .sort((a, b) => Number(b.activo) - Number(a.activo) || b.ts - a.ts);
  }, [pacientes, debouncedSearch, soloActivos, filtroCob]);

  const recientesPacientes = useMemo(
    () => recientes.map((r) => pacientes.find((p) => p.id === r.id)).filter(Boolean),
    [recientes, pacientes]
  );

  const seleccionado = useMemo(() => pacientes.find((p) => p.id === selectedId) || null, [pacientes, selectedId]);

  const handleSelectPaciente = (p) => {
    setName(p.fullName || "");
    setPhone(autoPrefixPhone(p.phone || ""));
    setArt(p.art || "");
    setSiniestro(p.siniestro || "");
    setObraSocial(p.cobertura === "OS" ? p.obraSocial || "" : "");
    setAfiliado(p.afiliado || "");
    if (p.cobertura !== cobActual) setMensaje(null); // las plantillas cambian con la cobertura
    setCobMensaje(p.cobertura);
    setSearchTerm("");
    setSelectedId(p.id);
    setShowHistory(false);
    setPreviewEditado(false);
    if (!p.phone) notify.warning(`${p.fullName || "Este paciente"} no tiene teléfono cargado: escribilo a mano.`);
  };

  const saveToHistory = () => {
    if (!selectedId) return;
    setRecientes((prev) => {
      const next = [{ id: selectedId }, ...prev.filter((r) => r.id !== selectedId)].slice(0, 10);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // sin almacenamiento: el historial queda solo en esta pestaña
      }
      return next;
    });
  };

  const clearSelection = () => {
    setName("");
    setPhone("");
    setArt("");
    setSiniestro("");
    setObraSocial("");
    setAfiliado("");
    setSearchTerm("");
    setSelectedId(null);
    setDia("");
    setHora("");
    setShowHistory(false);
    setPreviewEditado(false);
  };

  const cambiarCobManual = (cob) => {
    if (cob === cobActual) return;
    setCobMensaje(cob);
    setMensaje(null);
    setPreviewEditado(false);
  };

  // Mensaje armado con los datos actuales
  const mensajeArmado = useMemo(() => {
    const datosCob = datosCoberturaTexto(cobActual, { art, siniestro, obraSocial, afiliado });
    const bioquimicoText =
      bioquimico === "confalonieri"
        ? "🧪 *Bioquímica Confalonieri*\n📍 Belgrano y Corrientes (frente a Pepos)"
        : bioquimico === "marmol"
          ? "🧪 *Bioquímico Mármol*\n📍 Sarmiento 2610"
          : "🧪 *Bioquímica Tabeni*\n📍 Jaime Tabeni 1101";
    const cardiologoText =
      cardiologo === "percara"
        ? "👨‍⚕️ *Médico:* Dr. Percara\n📍 Bolívar 1695 (esquina 9 de Julio)"
        : "👨‍⚕️ *Médico:* Dr. Capovilla\n📍 Bolívar 1645";
    return String(activeMessageObj.text || "")
      .replace(/{name}/g, name || "")
      .replace(/{dia}/g, dia || "")
      .replace(/{hora}/g, hora || "")
      .replace(/{art}/g, art || "")
      .replace(/{siniestro}/g, siniestro || "")
      .replace(/{datosArt}/g, cobActual === "ART" ? datosCob : "")
      .replace(/{datosCobertura}/g, datosCob)
      .replace(/{bioquimico}/g, bioquimicoText)
      .replace(/{cardiologo}/g, cardiologoText);
  }, [activeMessageObj, cobActual, name, dia, hora, art, siniestro, obraSocial, afiliado, bioquimico, cardiologo]);

  // La vista previa sigue al mensaje armado salvo que el usuario la haya editado a mano
  const textoFinal = previewEditado ? preview : mensajeArmado;

  const elegirMensaje = (id) => {
    setMensaje(id);
    setPreviewEditado(false);
  };

  const handleSaveMessage = async () => {
    if (!newMsgLabel.trim() || !newMsgText.trim()) {
      notify.warning("Completá el nombre del botón y el texto del mensaje.");
      return;
    }
    setSavingMsg(true);
    try {
      const payload = {
        label: newMsgLabel.trim(),
        emoji: "📝",
        text: newMsgText.trim(),
        requiresDate: newMsgRequiresDate,
        hasBioquimico: false,
        hasCardiologo: false,
        creadoPor: usuario?.nombre || usuario?.email || "",
        createdAt: Date.now(),
      };
      const res = await fetch(`${DB_URL}/${NODO_PLANTILLAS[cobActual]}.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.name) throw new Error(data.error || `HTTP ${res.status}`);
      setGuardadas((prev) => ({ ...prev, [cobActual]: [...(prev[cobActual] || []), { ...payload, id: data.name }] }));
      setModalOpen(false);
      setNewMsgLabel("");
      setNewMsgText("");
      setNewMsgRequiresDate(false);
      elegirMensaje(data.name);
      notify.success(`Mensaje "${payload.label}" guardado para ${COB[cobActual].label}.`);
    } catch (error) {
      console.error("Error guardando mensaje:", error);
      notify.error(`No se pudo guardar el mensaje (${error.message}).`);
    } finally {
      setSavingMsg(false);
    }
  };

  const cleanPhone = normalizePhone(phone);
  const canSend = Boolean(cleanPhone && name.trim() && (!requiresDateTime || (dia.trim() && hora.trim())));

  const createWaLink = (mode = "web") => {
    if (!cleanPhone) return "#";
    const encodedText = encodeURIComponent(textoFinal);
    if (mode === "web") return `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodedText}`;
    return `https://wa.me/${cleanPhone}?text=${encodedText}`;
  };

  const detalleDe = (p) => {
    if (p.cobertura === "ART") return p.art || "Sin ART";
    if (p.cobertura === "OS") return p.obraSocial || "Obra social";
    if (p.cobertura === "PAMI") return p.afiliado ? `Afil. ${p.afiliado}` : "PAMI";
    return "Particular";
  };

  const renderPill = (p) => {
    const selected = selectedId === p.id;
    const otras = [...(coberturasPorDni.get(dniCanon(p.dni)) || [])].filter((c) => c !== p.cobertura);
    return (
      <button
        key={p.id}
        type="button"
        className={`${styles.pill} ${selected ? styles.pillActive : ""} ${!p.activo ? styles.pillInactive : ""}`}
        onClick={() => handleSelectPaciente(p)}
        title={`${p.fullName} · DNI ${p.dni || "—"} · ${COB[p.cobertura].label}${p.phone ? "" : " · sin teléfono"}`}
      >
        <span className={styles.pillStatus}>{p.activo ? "🟢" : "🔴"}</span>
        {varias && <Etiqueta cob={p.cobertura} />}
        <span className={styles.pillName}>{p.fullName || "(sin nombre)"}</span>
        <span className={styles.pillArt}>{detalleDe(p)}</span>
        <span className={styles.pillDni}>DNI {p.dni || "—"}</span>
        {!p.phone && <span className={styles.sinTel}>Sin teléfono</span>}
        {otras.length > 0 && (
          <span className={styles.otraCob}>También en {otras.map((c) => COB[c].label).join(" y ")}</span>
        )}
        {selected && <span className={styles.pillCheck}>✓</span>}
      </button>
    );
  };

  if (permitidas.length === 0) {
    return (
      <main className={styles.container}>
        <section className={styles.card}>
          <p className={styles.emptyMsg}>Tu usuario no tiene pacientes asignados para el comunicador.</p>
        </section>
      </main>
    );
  }

  return (
    <main className={styles.container}>
      <section className={styles.card}>
        <header className={styles.header}>
          <div className={styles.iconCircle}>💬</div>
          <div>
            <h1 className={styles.title}>Comunicador · WhatsApp</h1>
            <p className={styles.subtitle}>
              Pacientes de {permitidas.map((c) => COB[c].label).join(", ")}. Elegí el paciente, el tipo de mensaje y enviá.
            </p>
          </div>
        </header>

        {fallidas.length > 0 && (
          <p className={styles.warningText}>
            No se pudieron cargar los pacientes de {fallidas.map((c) => COB[c].label).join(", ")}. Recargá la página; si sigue, avisá al administrador.
          </p>
        )}

        <div className={styles.formGrid}>
          {/* ─── BUSCADOR DE PACIENTES ─── */}
          <div className={`${styles.field} ${styles.fullWidth}`}>
            <div className={styles.labelRow}>
              <label className={styles.label} htmlFor="com-buscar">
                1. Buscar paciente
                {!loadingPacientes && <span className={styles.labelStats}> · {conteo.TODAS} cargados</span>}
              </label>
              <button type="button" onClick={clearSelection} className={styles.clearSelectionBtn}>
                🧹 Limpiar selección
              </button>
            </div>

            {varias && (
              <div className={styles.filtrosCob} role="group" aria-label="Filtrar por cobertura">
                {["TODAS", ...permitidas].map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={filtroCob === c}
                    className={`${styles.filtroCob} ${filtroCob === c ? styles.filtroCobActivo : ""}`}
                    onClick={() => setFiltroCob(c)}
                  >
                    {c === "TODAS" ? "Todas" : COB[c].label}
                    <span className={styles.filtroCount}>{conteo[c] || 0}</span>
                  </button>
                ))}
              </div>
            )}

            <div className={styles.searchInputWrapper}>
              <input
                id="com-buscar"
                type="text"
                className={styles.input}
                placeholder="Escribí apellido, nombre, DNI o teléfono…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onFocus={() => setShowHistory(true)}
                onBlur={() => setTimeout(() => setShowHistory(false), 200)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && sortedFiltered.length > 0) {
                    e.preventDefault();
                    handleSelectPaciente(sortedFiltered[0]);
                  }
                }}
                autoComplete="off"
              />
              {searchTerm && (
                <button type="button" className={styles.clearBtn} onClick={() => setSearchTerm("")} aria-label="Borrar búsqueda">
                  ✕
                </button>
              )}
            </div>

            <div className={styles.pillsSection}>
              {searchTerm && (
                <div className={styles.pillsHeader}>
                  <p className={styles.pillsSectionLabel}>Resultados ({sortedFiltered.length})</p>
                  <label className={styles.toggleActivos}>
                    <input type="checkbox" checked={soloActivos} onChange={(e) => setSoloActivos(e.target.checked)} />
                    Solo activos
                  </label>
                </div>
              )}

              {loadingPacientes && searchTerm ? (
                <div className={styles.pillsGrid}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className={styles.pillSkeleton} />
                  ))}
                </div>
              ) : searchTerm ? (
                sortedFiltered.length === 0 ? (
                  <p className={styles.emptyMsg}>
                    No se encontraron pacientes para &quot;{searchTerm}&quot;
                    {filtroCob !== "TODAS" && ` en ${COB[filtroCob].label}`}.
                  </p>
                ) : (
                  <>
                    <div className={styles.pillsGrid}>{sortedFiltered.slice(0, 80).map(renderPill)}</div>
                    {sortedFiltered.length > 80 && (
                      <p className={styles.pillsMore}>Mostrando 80 de {sortedFiltered.length} · refiná la búsqueda</p>
                    )}
                  </>
                )
              ) : showHistory && recientesPacientes.length > 0 ? (
                <>
                  <p className={styles.pillsSectionLabel}>Últimos usados</p>
                  <div className={styles.pillsGrid}>{recientesPacientes.map(renderPill)}</div>
                </>
              ) : null}
            </div>

            {seleccionado && (
              <div className={`${styles.seleccion} ${styles[COB[seleccionado.cobertura].clase]}`}>
                <span>
                  Paciente de <strong>{COB[seleccionado.cobertura].label}</strong>: {seleccionado.fullName}
                  {seleccionado.dni && ` · DNI ${seleccionado.dni}`}
                </span>
                <span className={styles.seleccionNota}>Se usan los mensajes de {COB[seleccionado.cobertura].label}.</span>
              </div>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="phone" className={styles.label}>
              Teléfono (WhatsApp) <span className={styles.required}>*</span>
            </label>
            <input id="phone" type="tel" className={styles.input} placeholder="Ej: 5493456123456" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>

          <div className={styles.field}>
            <label htmlFor="name" className={styles.label}>
              Nombre del paciente <span className={styles.required}>*</span>
            </label>
            <input id="name" type="text" className={styles.input} placeholder="Nombre completo" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          {/* Sin paciente elegido y con varias coberturas: se elige de qué cobertura son los mensajes */}
          {varias && !seleccionado && (
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <label className={styles.label}>Cobertura del paciente</label>
              <div className={styles.filtrosCob} role="group" aria-label="Cobertura del mensaje">
                {permitidas.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={cobActual === c}
                    className={`${styles.filtroCob} ${cobActual === c ? styles.filtroCobActivo : ""}`}
                    onClick={() => cambiarCobManual(c)}
                  >
                    {COB[c].label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {cobActual === "ART" && (
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <div className={styles.rowFields}>
                <div className={styles.halfField}>
                  <label className={styles.label} htmlFor="com-art">ART</label>
                  <input id="com-art" type="text" className={styles.input} value={art} onChange={(e) => setArt(e.target.value)} placeholder="Ej: IAPS ART" />
                </div>
                <div className={styles.halfField}>
                  <label className={styles.label} htmlFor="com-sin">Nro. de Siniestro</label>
                  <input id="com-sin" type="text" className={styles.input} value={siniestro} onChange={(e) => setSiniestro(e.target.value)} placeholder="Ej: 162398" />
                </div>
              </div>
            </div>
          )}

          {(cobActual === "OS" || cobActual === "PAMI") && (
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <div className={styles.rowFields}>
                {cobActual === "OS" && (
                  <div className={styles.halfField}>
                    <label className={styles.label} htmlFor="com-os">Obra social</label>
                    <input id="com-os" type="text" className={styles.input} value={obraSocial} onChange={(e) => setObraSocial(e.target.value)} placeholder="Ej: OSDE" />
                  </div>
                )}
                <div className={styles.halfField}>
                  <label className={styles.label} htmlFor="com-afil">N° de afiliado</label>
                  <input id="com-afil" type="text" className={styles.input} value={afiliado} onChange={(e) => setAfiliado(e.target.value)} />
                </div>
              </div>
            </div>
          )}

          {/* ─── TIPO DE MENSAJE ─── */}
          <div className={`${styles.field} ${styles.fullWidth}`}>
            <div className={styles.labelRow}>
              <label className={styles.label}>
                2. Tipo de mensaje {varias && <Etiqueta cob={cobActual} />}
              </label>
              <button type="button" className={styles.tinyBtn} onClick={() => setModalOpen(true)}>
                + Nuevo
              </button>
            </div>
            <div className={styles.messagePillsGrid}>
              {Object.values(mensajesList).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`${styles.pill} ${mensajeId === m.id ? styles.pillActive : ""}`}
                  onClick={() => elegirMensaje(m.id)}
                >
                  <span className={styles.pillName}>
                    {m.emoji} {m.label}
                  </span>
                  {mensajeId === m.id && <span className={styles.pillCheck}>✓</span>}
                </button>
              ))}
            </div>
          </div>

          {requiresDateTime && (
            <>
              <div className={styles.field}>
                <label htmlFor="dia" className={styles.label}>
                  Día del turno <span className={styles.required}>*</span>
                </label>
                <input id="dia" type="text" className={styles.input} placeholder="Ej: lunes 15/04" value={dia} onChange={(e) => setDia(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label htmlFor="hora" className={styles.label}>
                  Hora del turno <span className={styles.required}>*</span>
                </label>
                <input id="hora" type="text" className={styles.input} placeholder="Ej: 10:30" value={hora} onChange={(e) => setHora(e.target.value)} />
              </div>
            </>
          )}

          {activeMessageObj.hasBioquimico && (
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <label className={styles.label}>Bioquímico</label>
              <div className={styles.messagePillsGrid}>
                {BIOQUIMICOS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`${styles.pill} ${bioquimico === b.id ? styles.pillActive : ""}`}
                    onClick={() => setBioquimico(b.id)}
                  >
                    <span className={styles.pillName}>🧪 {b.label}</span>
                    {bioquimico === b.id && <span className={styles.pillCheck}>✓</span>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeMessageObj.hasCardiologo && (
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <label className={styles.label}>Cardiólogo</label>
              <div className={styles.messagePillsGrid}>
                {CARDIOLOGOS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`${styles.pill} ${cardiologo === c.id ? styles.pillActive : ""}`}
                    onClick={() => setCardiologo(c.id)}
                  >
                    <span className={styles.pillName}>👨‍⚕️ {c.label}</span>
                    {cardiologo === c.id && <span className={styles.pillCheck}>✓</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <section className={styles.previewBox}>
          <div className={styles.previewHeader}>
            <div>
              <label htmlFor="preview" className={styles.label}>
                3. Vista previa del mensaje
              </label>
              <p className={styles.previewSubtitle}>
                Podés editar el texto antes de enviar.
                {previewEditado && (
                  <>
                    {" "}
                    <button type="button" className={styles.linkBtn} onClick={() => setPreviewEditado(false)}>
                      Deshacer mis cambios
                    </button>
                  </>
                )}
              </p>
            </div>
            <span className={styles.previewBadge}>WhatsApp</span>
          </div>
          <textarea
            id="preview"
            className={styles.textarea}
            value={textoFinal}
            onChange={(e) => {
              setPreview(e.target.value);
              setPreviewEditado(true);
            }}
          />
        </section>

        <div className={styles.actionsRow}>
          <a
            href={canSend ? createWaLink("app") : "#"}
            target="_blank"
            rel="noopener noreferrer"
            className={`${styles.secondaryButton} ${!canSend ? styles.buttonDisabled : ""}`}
            onClick={(e) => {
              if (!canSend) return e.preventDefault();
              saveToHistory();
            }}
          >
            <span className={styles.buttonIcon}>📱</span> Abrir en WhatsApp
          </a>
          <a
            href={canSend ? createWaLink("web") : "#"}
            target="_blank"
            rel="noopener noreferrer"
            className={`${styles.button} ${!canSend ? styles.buttonDisabled : ""}`}
            onClick={(e) => {
              if (!canSend) return e.preventDefault();
              saveToHistory();
            }}
          >
            <span className={styles.buttonIcon}>🟢</span> Abrir en WhatsApp Web
          </a>
        </div>

        {!canSend && (
          <p className={styles.warningText}>
            Completá teléfono, nombre{requiresDateTime ? ", día y hora" : ""} para habilitar el envío.
          </p>
        )}
      </section>

      {modalOpen && (
        <div className={styles.modalOverlay} onClick={() => setModalOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>📝 Nuevo mensaje para {COB[cobActual].label}</h3>
            <p className={styles.modalHint}>
              Queda disponible para todos los pacientes de {COB[cobActual].label}. Variables: <b>{"{name}"}</b>, <b>{"{dia}"}</b>,{" "}
              <b>{"{hora}"}</b>, <b>{"{datosCobertura}"}</b>
              {cobActual === "ART" && (
                <>
                  , <b>{"{art}"}</b>, <b>{"{siniestro}"}</b>
                </>
              )}
              .
            </p>

            <div className={styles.field}>
              <label className={styles.label}>Nombre del botón (Ej: Turno Oftalmología)</label>
              <input type="text" className={styles.input} value={newMsgLabel} onChange={(e) => setNewMsgLabel(e.target.value)} placeholder="Ej: Receta médica" autoFocus />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Texto del mensaje</label>
              <textarea
                className={styles.textarea}
                rows={6}
                value={newMsgText}
                onChange={(e) => setNewMsgText(e.target.value)}
                placeholder={
                  newMsgRequiresDate
                    ? "Hola *{name}* 👋\n\nSu turno quedó agendado.\n\n📅 Fecha: {dia}\n🕒 Hora: {hora}\n{datosCobertura}\n\n*Clínica de la Unión* 🏥"
                    : "Hola *{name}* 👋\n\nLe informamos que su trámite fue procesado.\n{datosCobertura}\n\n*Clínica de la Unión* 🏥"
                }
              />
            </div>

            <label className={styles.toggleActivos} style={{ marginBottom: 16 }}>
              <input type="checkbox" checked={newMsgRequiresDate} onChange={(e) => setNewMsgRequiresDate(e.target.checked)} />
              Requiere pedir día y hora
            </label>

            <div className={styles.modalBtns}>
              <button type="button" className={styles.btnCancel} onClick={() => setModalOpen(false)} disabled={savingMsg}>
                Cancelar
              </button>
              <button type="button" className={styles.btnSave} onClick={handleSaveMessage} disabled={savingMsg}>
                {savingMsg ? "Guardando..." : "Guardar mensaje"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
