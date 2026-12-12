"use client";
import { onSharedValue } from "@/lib/dbCache";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";

import { useEffect, useMemo, useState } from "react";
import { ref, onValue, push, set, update, runTransaction } from "firebase/database";
import Fuse from "fuse.js";
import { db } from "../../lib/firebase";
import styles from "./historias.module.css";
import Header from "@/components/Header/Header";
import { useRouter, usePathname } from "next/navigation";
import { getSession, cerrarSesion } from "@/utils/session";

const ITEMS_PER_PAGE = 20;

const HC_PATH = "historias-clinicas";
const HC_UTI_PATH = "historias-clinica-uti";
const COUNTER_GENERAL_PATH = "counters/historias-clinicas/lastNumber";
const COUNTER_UTI_PATH = "counters/historias-clinica-uti/lastNumber";

const normalizeText = (value = "") =>
  String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

const normalizeUser = (value = "") => normalizeText(value).toLowerCase();

const parseHCNumber = (item) => {
  const raw =
    item?.historia_clinica ??
    item?.historia_clinica_1 ??
    item?.historiaClinica ??
    item?.hc ??
    "";

  const onlyDigits = String(raw).replace(/\D/g, "");
  return onlyDigits ? Number(onlyDigits) : null;
};

const formatDni = (value = "") => {
  const digits = String(value).replace(/\D/g, "");
  if (!digits) return "-";
  return new Intl.NumberFormat("es-AR").format(Number(digits));
};

const formatHC = (value = "") => {
  const digits = String(value).replace(/\D/g, "");
  return digits || "-";
};

const mapHistoriaGeneral = (id, values = {}) => ({
  id,
  source: HC_PATH,
  nombre_apellido: values.nombre_apellido || values.nombre || "",
  dni: values.dni || values.documento || "",
  historia_clinica: values.historia_clinica || values.historia_clinica_1 || "",
  alertas: Array.isArray(values.alertas) ? values.alertas : [],
  createdBy: values.createdBy || values.creadoPor || "",
  createdAt: values.createdAt || null,
  modifiedBy: values.modifiedBy || values.modificadoPor || "",
  modifiedAt: values.modifiedAt || null,
  original: values,
});

const mapHistoriaUti = (id, values = {}) => ({
  id,
  source: HC_UTI_PATH,
  nombre_apellido: values.nombre || values.nombre_apellido || "",
  dni: values.documento || values.dni || "",
  historia_clinica: values.historia_clinica_1 || values.historia_clinica || "",
  alertas: Array.isArray(values.alertas) ? values.alertas : [],
  createdBy: values.createdBy || values.creadoPor || "",
  createdAt: values.createdAt || null,
  modifiedBy: values.modifiedBy || values.modificadoPor || "",
  modifiedAt: values.modifiedAt || null,
  original: values,
});


// Búsqueda estricta: primero coincidencias exactas, después las que contienen lo escrito.
// Los parecidos (Fuse, tolera errores de tipeo) solo aparecen si no hay ninguna de las anteriores,
// marcados como "Parecido" para que no se confundan con el paciente buscado.
// Números: nunca se buscan parecidos (un DNI o HC "parecido" es otro paciente).
const lower = (v) => normalizeText(v).toLowerCase();
const digitsOf = (v) => String(v ?? "").replace(/\D/g, "");
const RANK = { exacta: 0, contiene: 1, parecido: 2 };

const matchItem = (item, { words, digits, soloNumero, campos }) => {
  const res = {};
  if (campos.nombre && !soloNumero) {
    const nameWords = lower(item.nombre_apellido).split(/[\s,.]+/).filter(Boolean);
    const name = nameWords.join(" ");
    if (words.every((w) => nameWords.includes(w))) res.nombre = "exacta";
    else if (words.every((w) => name.includes(w))) res.nombre = "contiene";
  }
  if (digits && soloNumero) {
    const dni = digitsOf(item.dni);
    const hc = digitsOf(item.historia_clinica);
    if (campos.dni && dni) {
      if (dni === digits) res.dni = "exacta";
      else if (digits.length >= 3 && dni.includes(digits)) res.dni = "contiene";
    }
    if (campos.historia && hc) {
      if (hc === digits || Number(hc) === Number(digits)) res.hc = "exacta";
      else if (hc.startsWith(digits)) res.hc = "contiene";
    }
  }
  const niveles = Object.values(res);
  if (!niveles.length) return null;
  const tipo = niveles.includes("exacta") ? "exacta" : "contiene";
  return { ...item, _match: tipo, _campos: res };
};

const filterItems = ({ items, searchTerm, searchField, showOnlyAlerts }) => {
  let results = items;
  let resumen = null;
  const q = lower(searchTerm);

  if (q) {
    const campos = {
      nombre: searchField === "all" || searchField === "nombre",
      dni: searchField === "all" || searchField === "dni",
      historia: searchField === "all" || searchField === "historia",
    };
    const soloNumero = /^[\d.\s-]+$/.test(q);
    const ctx = { words: q.split(/\s+/).filter(Boolean), digits: digitsOf(q), soloNumero, campos };

    results = items
      .map((it) => matchItem(it, ctx))
      .filter(Boolean)
      .sort((a, b) => RANK[a._match] - RANK[b._match]);

    if (!results.length && !soloNumero && campos.nombre) {
      const fuse = new Fuse(items, { keys: ["nombre_apellido"], threshold: 0.3, ignoreLocation: true });
      results = fuse.search(q).slice(0, 50).map((r) => ({ ...r.item, _match: "parecido", _campos: { nombre: "parecido" } }));
    }

    resumen = {
      exacta: results.filter((r) => r._match === "exacta").length,
      contiene: results.filter((r) => r._match === "contiene").length,
      parecido: results.filter((r) => r._match === "parecido").length,
      words: ctx.words,
      digits: soloNumero ? ctx.digits : "",
    };
  }

  if (showOnlyAlerts) {
    results = results.filter((item) => item.alertas && item.alertas.length > 0);
  }

  return { results, resumen };
};

// Resalta en el nombre las partes que coinciden con las palabras buscadas (sin distinguir tildes ni mayúsculas).
const resaltar = (texto, words, markClass) => {
  const original = String(texto || "");
  if (!original || !words?.length) return original || "-";
  const chars = [...original];
  const norm = chars.map((c) => lower(c) || c);
  if (norm.some((c) => c.length !== 1)) return original;
  const hay = norm.join("");
  const marcado = new Array(chars.length).fill(false);
  for (const w of words) {
    let i = hay.indexOf(w);
    while (w && i !== -1) {
      for (let k = i; k < i + w.length; k++) marcado[k] = true;
      i = hay.indexOf(w, i + w.length);
    }
  }
  const out = [];
  let buf = "";
  let estado = marcado[0];
  chars.forEach((c, i) => {
    if (marcado[i] !== estado) {
      out.push(estado ? <mark key={i} className={markClass}>{buf}</mark> : buf);
      buf = "";
      estado = marcado[i];
    }
    buf += c;
  });
  out.push(estado ? <mark key="fin" className={markClass}>{buf}</mark> : buf);
  return out;
};

// Resalta solo los dígitos buscados dentro de un número ya formateado (ej. "39.256.220").
const resaltarDigitos = (formateado, digits, markClass) => {
  const chars = [...String(formateado)];
  const soloDig = chars.filter((c) => /\d/.test(c)).join("");
  const desde = digits ? soloDig.indexOf(digits) : -1;
  if (desde === -1) return formateado;
  const hasta = desde + digits.length;
  const out = [];
  let n = 0;
  let buf = "";
  let enMarca = false;
  const flush = (k) => {
    if (buf) out.push(enMarca ? <mark key={k} className={markClass}>{buf}</mark> : buf);
    buf = "";
  };
  chars.forEach((c, i) => {
    const esDig = /\d/.test(c);
    const dentro = esDig ? n >= desde && n < hasta : enMarca && n < hasta;
    if (dentro !== enMarca) { flush(i); enMarca = dentro; }
    buf += c;
    if (esDig) n++;
  });
  flush("fin");
  return out;
};

const MATCH_TXT = { exacta: "Exacta", contiene: "Contiene", parecido: "Parecido" };

export default function HistoriasClinicasPage() {
  // Dentro de Admisión (solapa HC) no se muestran la cabecera ni la barra de usuario: las da el panel
  const enAdmision = usePathname()?.startsWith("/admision");
  const [tab, setTab] = useState("general");
  const [loading, setLoading] = useState(true);

  const [historiasGeneral, setHistoriasGeneral] = useState([]);
  const [historiasUti, setHistoriasUti] = useState([]);

  const [searchTerm, setSearchTerm] = useState("");
  const [searchField, setSearchField] = useState("all");
  const [showOnlyAlerts, setShowOnlyAlerts] = useState(false);

  const [visibleGeneral, setVisibleGeneral] = useState(ITEMS_PER_PAGE);
  const [visibleUti, setVisibleUti] = useState(ITEMS_PER_PAGE);

  const [currentUser, setCurrentUser] = useState(null);


  const [nextGeneralNumber, setNextGeneralNumber] = useState("1");
  const [nextUtiNumber, setNextUtiNumber] = useState("1");

  const [formGeneral, setFormGeneral] = useState({
    nombre_apellido: "",
    dni: "",
  });

  const [formUti, setFormUti] = useState({
    nombre_apellido: "",
    dni: "",
  });

  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editValues, setEditValues] = useState({});

  useEffect(() => {
    const unsubGeneral = onSharedValue(HC_PATH, (snapshot) => {
      const data = snapshot.val() || {};
      const items = Object.entries(data)
        .map(([id, values]) => mapHistoriaGeneral(id, values))
        .sort((a, b) => (parseHCNumber(b) || 0) - (parseHCNumber(a) || 0));

      setHistoriasGeneral(items);

      const max = items
        .map((item) => parseHCNumber(item))
        .filter((n) => Number.isFinite(n))
        .reduce((acc, curr) => Math.max(acc, curr), 0);

      setNextGeneralNumber(String(max + 1));
    });
    const unsubUti = onSharedValue(HC_UTI_PATH, (snapshot) => {
      const data = snapshot.val() || {};
      const items = Object.entries(data)
        .map(([id, values]) => mapHistoriaUti(id, values))
        .sort((a, b) => (parseHCNumber(b) || 0) - (parseHCNumber(a) || 0));

      setHistoriasUti(items);

      const max = items
        .map((item) => parseHCNumber(item))
        .filter((n) => Number.isFinite(n))
        .reduce((acc, curr) => Math.max(acc, curr), 0);

      setNextUtiNumber(String(max + 1));
    });

    setLoading(false);

    return () => {
      unsubGeneral();
      unsubUti();
    };
  }, []);

  // Usuario de la sesión (Firebase Auth). El layout ya exige estar logueado.
  const router = useRouter();
  useEffect(() => {
    const session = getSession();
    if (session) setCurrentUser({ user: session.user, key: session.uid, nombre: session.nombre });
  }, []);

  const currentItems = tab === "general" ? historiasGeneral : historiasUti;

  const { results: filteredItems, resumen } = useMemo(
    () =>
      filterItems({
        items: currentItems,
        searchTerm,
        searchField,
        showOnlyAlerts,
      }),
    [currentItems, searchTerm, searchField, showOnlyAlerts]
  );

  const visibleCount = tab === "general" ? visibleGeneral : visibleUti;
  const displayedItems = filteredItems.slice(0, visibleCount);

  const isLogged = Boolean(currentUser);

  const openLoginModal = () => router.push("/login?next=/historia-clinica");

  const handleLogout = async () => {
    setCurrentUser(null);
    await cerrarSesion();
    router.replace("/login");
  };

  const getNextHistoryNumber = async (counterPath) => {
    const counterRef = ref(db, counterPath);

    const tx = await runTransaction(counterRef, (currentValue) => {
      const currentNumber = Number(currentValue || 0);
      return currentNumber + 1;
    });

    if (!tx.committed) throw new Error("No se pudo reservar el número");
    return String(tx.snapshot.val());
  };

  const ensureNextNumber = async (reservedNumber, items, counterPath) => {
    const currentMax = items
      .map((item) => parseHCNumber(item))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, curr) => Math.max(acc, curr), 0);

    const reserved = Number(reservedNumber || 0);

    if (reserved <= currentMax) {
      const counterRef = ref(db, counterPath);
      await set(counterRef, currentMax + 1);
      return String(currentMax + 1);
    }

    return String(reserved);
  };

  const handleCreateGeneral = async (e) => {
    e.preventDefault();
    if (!isLogged) return;

    if (!formGeneral.nombre_apellido.trim() || !formGeneral.dni.trim()) {
      notify("Nombre y DNI son obligatorios");
      return;
    }

    setSubmitting(true);

    try {
      let newNumber = await getNextHistoryNumber(COUNTER_GENERAL_PATH);
      newNumber = await ensureNextNumber(newNumber, historiasGeneral, COUNTER_GENERAL_PATH);

      const newRef = push(ref(db, HC_PATH));
      const now = Date.now();

      await set(newRef, {
        nombre_apellido: formGeneral.nombre_apellido.trim(),
        dni: formGeneral.dni.trim(),
        historia_clinica: newNumber,
        alertas: [],
        createdBy: currentUser.user,
        createdByUserKey: currentUser.key,
        createdAt: now,
        modifiedBy: currentUser.user,
        modifiedByUserKey: currentUser.key,
        modifiedAt: now,
      });

      setFormGeneral({ nombre_apellido: "", dni: "" });
    } catch (error) {
      console.error(error);
      notify("Error al crear historia clínica");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateUti = async (e) => {
    e.preventDefault();
    if (!isLogged) return;

    if (!formUti.nombre_apellido.trim() || !formUti.dni.trim()) {
      notify("Nombre y DNI son obligatorios");
      return;
    }

    setSubmitting(true);

    try {
      let newNumber = await getNextHistoryNumber(COUNTER_UTI_PATH);
      newNumber = await ensureNextNumber(newNumber, historiasUti, COUNTER_UTI_PATH);

      const newRef = push(ref(db, HC_UTI_PATH));
      const now = Date.now();

      await set(newRef, {
        nombre: formUti.nombre_apellido.trim(),
        documento: formUti.dni.trim(),
        historia_clinica_1: newNumber,
        alertas: [],
        createdBy: currentUser.user,
        createdByUserKey: currentUser.key,
        createdAt: now,
        modifiedBy: currentUser.user,
        modifiedByUserKey: currentUser.key,
        modifiedAt: now,
      });

      setFormUti({ nombre_apellido: "", dni: "" });
    } catch (error) {
      console.error(error);
      notify("Error al crear historia clínica UTI");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (item) => {
    if (!isLogged) return;

    setEditingId(item.id);
    setEditValues({
      id: item.id,
      source: item.source,
      nombre_apellido: item.nombre_apellido || "",
      dni: item.dni || "",
      historia_clinica: item.historia_clinica || "",
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditValues({});
  };

  const saveEdit = async () => {
    if (!isLogged || !editingId) return;

    try {
      const now = Date.now();

      if (editValues.source === HC_UTI_PATH) {
        await update(ref(db, `${HC_UTI_PATH}/${editingId}`), {
          nombre: editValues.nombre_apellido.trim(),
          documento: editValues.dni.trim(),
          historia_clinica_1: editValues.historia_clinica.trim(),
          modifiedBy: currentUser.user,
          modifiedByUserKey: currentUser.key,
          modifiedAt: now,
        });
      } else {
        await update(ref(db, `${HC_PATH}/${editingId}`), {
          nombre_apellido: editValues.nombre_apellido.trim(),
          dni: editValues.dni.trim(),
          historia_clinica: editValues.historia_clinica.trim(),
          modifiedBy: currentUser.user,
          modifiedByUserKey: currentUser.key,
          modifiedAt: now,
        });
      }

      cancelEdit();
    } catch (error) {
      console.error(error);
      notify("Error al guardar");
    }
  };

  const handleLoadMore = () => {
    if (tab === "general") setVisibleGeneral((prev) => prev + ITEMS_PER_PAGE);
    else setVisibleUti((prev) => prev + ITEMS_PER_PAGE);
  };

  const handleTabChange = (newTab) => {
    setTab(newTab);
    setSearchTerm("");
    setShowOnlyAlerts(false);
    setEditingId(null);
    setEditValues({});
  };

  if (loading) {
    return (
      <div className={styles.container}>
        <p className={styles.metaText}>Cargando historias clínicas...</p>
      </div>
    );
  }

  return (
    <>
      {!enAdmision && <Header />}
      <div className={styles.container}>
        <h1 className={styles.title}>Historias Clínicas</h1>

        {/* =========================================================
            BARRA DE USUARIO / BOTÓN DE LOGIN
           ========================================================= */}
        {!enAdmision && <div className={styles.authCard}>
          {isLogged ? (
            <div className={styles.userLoggedBox}>
              <span className={styles.userName}>
                👤 {currentUser.user} ({currentUser.key})
              </span>

              {/* Recepción también trabaja en Admisión */}
              <button
                type="button"
                onClick={() => router.push("/admision")}
                className={styles.logoutButton}
              >
                Ir a Admisión
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className={styles.logoutButton}
              >
                Cerrar sesión
              </button>
            </div>
          ) : (
            <div className={styles.loginTriggerBox}>
              <span className={styles.loginTriggerText}>
                🔒 Iniciá sesión para editar o crear historias clínicas
              </span>
              <button
                type="button"
                className={styles.loginTriggerButton}
                onClick={openLoginModal}
              >
                Iniciar sesión
              </button>
            </div>
          )}
        </div>}

        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabButton} ${tab === "general" ? styles.activeTab : ""}`}
            onClick={() => handleTabChange("general")}
          >
            Historias clínicas
          </button>

          <button
            type="button"
            className={`${styles.tabButton} ${tab === "uti" ? styles.activeTab : ""}`}
            onClick={() => handleTabChange("uti")}
          >
            Historias clínicas UTI
          </button>
        </div>

        {isLogged && tab === "general" && (
          <div className={styles.formCard}>
            <h2 className={styles.formTitle}>Nueva historia clínica</h2>

            <form onSubmit={singleFlight("app/historia-clinica/page:handleCreateGeneral", handleCreateGeneral)} className={styles.formGrid}>
              <input
                type="text"
                placeholder="Nombre y apellido"
                value={formGeneral.nombre_apellido}
                onChange={(e) =>
                  setFormGeneral((prev) => ({
                    ...prev,
                    nombre_apellido: e.target.value,
                  }))
                }
                className={styles.formInput}
                disabled={submitting}
                required
              />

              <input
                type="text"
                placeholder="DNI"
                value={formGeneral.dni}
                onChange={(e) =>
                  setFormGeneral((prev) => ({
                    ...prev,
                    dni: e.target.value.replace(/\D/g, ""),
                  }))
                }
                className={`${styles.formInput} ${styles.centerInput}`}
                inputMode="numeric"
                disabled={submitting}
                required
              />

              <input
                type="text"
                value={nextGeneralNumber}
                readOnly
                className={`${styles.formInput} ${styles.centerInput} ${styles.hcInput}`}
                aria-label="Próximo número de historia clínica"
              />

              <button
                type="submit"
                className={styles.submitButton}
                disabled={submitting}
              >
                {submitting ? "Guardando..." : `Agregar HC ${nextGeneralNumber}`}
              </button>
            </form>
          </div>
        )}

        {isLogged && tab === "uti" && (
          <div className={styles.formCard}>
            <h2 className={styles.formTitle}>Nueva historia clínica UTI</h2>

            <form onSubmit={singleFlight("app/historia-clinica/page:handleCreateUti", handleCreateUti)} className={styles.formGrid}>
              <input
                type="text"
                placeholder="Nombre y apellido"
                value={formUti.nombre_apellido}
                onChange={(e) =>
                  setFormUti((prev) => ({
                    ...prev,
                    nombre_apellido: e.target.value,
                  }))
                }
                className={styles.formInput}
                disabled={submitting}
                required
              />

              <input
                type="text"
                placeholder="DNI"
                value={formUti.dni}
                onChange={(e) =>
                  setFormUti((prev) => ({
                    ...prev,
                    dni: e.target.value.replace(/\D/g, ""),
                  }))
                }
                className={`${styles.formInput} ${styles.centerInput}`}
                inputMode="numeric"
                disabled={submitting}
                required
              />

              <input
                type="text"
                value={nextUtiNumber}
                readOnly
                className={`${styles.formInput} ${styles.centerInput} ${styles.hcInput}`}
                aria-label="Próximo número de historia clínica UTI"
              />

              <button
                type="submit"
                className={styles.submitButton}
                disabled={submitting}
              >
                {submitting ? "Guardando..." : `Agregar HC UTI ${nextUtiNumber}`}
              </button>
            </form>
          </div>
        )}

        <div className={styles.searchOptions}>
          <select
            value={searchField}
            onChange={(e) => setSearchField(e.target.value)}
            className={styles.searchSelect}
          >
            <option value="all">Buscar en todos los campos</option>
            <option value="nombre">Por nombre y apellido</option>
            <option value="dni">Por DNI</option>
            <option value="historia">Por N° de historia clínica</option>
          </select>

          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={showOnlyAlerts}
              onChange={(e) => setShowOnlyAlerts(e.target.checked)}
              className={styles.checkboxInput}
            />
            Mostrar solo pacientes con alertas
          </label>
        </div>

        <input
          type="text"
          placeholder={`Buscar en ${tab === "general" ? "historias clínicas" : "historias clínicas UTI"}`}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className={styles.searchInput}
        />

        {resumen && (
          <p className={styles.matchSummary} role="status">
            {resumen.exacta + resumen.contiene > 0 ? (
              <>
                {resumen.exacta > 0 && <span className={`${styles.matchBadge} ${styles.matchExacta}`}>{resumen.exacta} exacta(s)</span>}
                {resumen.contiene > 0 && <span className={`${styles.matchBadge} ${styles.matchContiene}`}>{resumen.contiene} contienen lo buscado</span>}
                {resumen.digits && " Con números se busca DNI exacto o que lo contenga, y HC exacta o que empiece igual."}
              </>
            ) : resumen.parecido > 0 ? (
              <>
                <span className={`${styles.matchBadge} ${styles.matchParecido}`}>Sin coincidencias exactas</span>
                {` Se muestran ${resumen.parecido} nombre(s) parecido(s): revisá que sea el paciente correcto.`}
              </>
            ) : (
              "Sin coincidencias."
            )}
          </p>
        )}

        <div className={styles.tableWrapper}>
          <div className={styles.tableInner}>
            <table className={styles.responsiveTable}>
              <thead>
                <tr className={styles.tableHeadRow}>
                  <th className={styles.tableHeader}>Nombre y apellido</th>
                  <th className={`${styles.tableHeader} ${styles.centerCell}`}>DNI</th>
                  <th className={`${styles.tableHeader} ${styles.centerCell}`}>N° Historia Clínica</th>
                  <th className={styles.tableHeader}>Alertas</th>
                  <th className={styles.tableHeader}>Creado por</th>
                  <th className={styles.tableHeader}>Modificado por</th>
                </tr>
              </thead>

              <tbody>
                {displayedItems.length === 0 ? (
                  <tr className={styles.tableRow}>
                    <td colSpan="6" className={styles.emptyMessage}>
                      No se encontraron resultados
                    </td>
                  </tr>
                ) : (
                  displayedItems.map((item) => (
                    <tr
                      key={`${item.source}-${item.id}`}
                      className={`${styles.tableRow} ${isLogged ? styles.clickableRow : ""}`}
                      onClick={() => isLogged && startEdit(item)}
                    >
                      {editingId === item.id ? (
                        <>
                          <td className={styles.tableCell}>
                            <input
                              type="text"
                              name="nombre_apellido"
                              value={editValues.nombre_apellido}
                              onChange={(e) =>
                                setEditValues((prev) => ({
                                  ...prev,
                                  nombre_apellido: e.target.value,
                                }))
                              }
                              className={styles.editInput}
                            />
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            <input
                              type="text"
                              name="dni"
                              value={editValues.dni}
                              onChange={(e) =>
                                setEditValues((prev) => ({
                                  ...prev,
                                  dni: e.target.value.replace(/\D/g, ""),
                                }))
                              }
                              className={`${styles.editInput} ${styles.centerInput}`}
                            />
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            <input
                              type="text"
                              name="historia_clinica"
                              value={editValues.historia_clinica}
                              onChange={(e) =>
                                setEditValues((prev) => ({
                                  ...prev,
                                  historia_clinica: e.target.value.replace(/\D/g, ""),
                                }))
                              }
                              className={`${styles.editInput} ${styles.centerInput} ${styles.hcInput}`}
                            />
                          </td>

                          <td className={styles.tableCell}>
                            {item.alertas?.length ? (
                              <span className={styles.alertBadge}>{item.alertas.join(", ")}</span>
                            ) : (
                              <span className={styles.cellMuted}>-</span>
                            )}
                          </td>

                          <td className={styles.tableCell}>{item.createdBy || "-"}</td>

                          <td className={styles.tableCell}>
                            <div className={styles.editButtons}>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  saveEdit();
                                }}
                                className={styles.saveButton}
                              >
                                💾
                              </button>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelEdit();
                                }}
                                className={styles.cancelButton}
                              >
                                ✖
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className={styles.tableCell}>
                            {item._campos?.nombre && item._campos.nombre !== "parecido"
                              ? resaltar(item.nombre_apellido, resumen?.words, styles.matchMark)
                              : item.nombre_apellido || "-"}
                            {item._match && (
                              <span className={`${styles.matchBadge} ${styles[`match${MATCH_TXT[item._match]}`]}`}>{MATCH_TXT[item._match]}</span>
                            )}
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell} ${styles.dniCell}`}>
                            {item._campos?.dni === "exacta" ? (
                              <mark className={styles.matchMark}>{formatDni(item.dni)}</mark>
                            ) : item._campos?.dni ? (
                              resaltarDigitos(formatDni(item.dni), resumen?.digits, styles.matchMark)
                            ) : (
                              formatDni(item.dni)
                            )}
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            <span className={styles.hcNumber}>
                              {item._campos?.hc === "exacta" ? (
                                <mark className={styles.matchMark}>{formatHC(item.historia_clinica)}</mark>
                              ) : item._campos?.hc ? (
                                resaltarDigitos(formatHC(item.historia_clinica), resumen?.digits, styles.matchMark)
                              ) : (
                                formatHC(item.historia_clinica)
                              )}
                            </span>
                          </td>

                          <td className={styles.tableCell}>
                            {item.alertas?.length ? (
                              <span className={styles.alertBadge}>{item.alertas.join(", ")}</span>
                            ) : (
                              <span className={styles.cellMuted}>-</span>
                            )}
                          </td>

                          <td className={styles.tableCell}>{item.createdBy || "-"}</td>
                          <td className={styles.tableCell}>{item.modifiedBy || "-"}</td>
                        </>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {filteredItems.length > visibleCount && (
          <button
            type="button"
            onClick={handleLoadMore}
            className={styles.loadMoreButton}
          >
            Cargar más ({filteredItems.length - visibleCount} restantes)
          </button>
        )}
      </div>

    </>
  );
}