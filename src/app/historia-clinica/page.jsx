"use client";
import { onSharedValue } from "@/lib/dbCache";
import { reservarNumeroHC, eliminarUltimaHC, internadoConHC } from "@/lib/hcNumero";
import HcImportador from "@/components/HcBuscador/HcImportador";
import { useSession } from "@/context/SessionContext";
import { canUse } from "@/lib/roles";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";
import { mismoDni, dniCanon } from "@/lib/dni";
import SugerenciasPaciente from "@/components/SugerenciasPaciente/SugerenciasPaciente";

import { useEffect, useMemo, useState } from "react";
import { ref, onValue, push, set, update } from "firebase/database";
import { filtrarHC, ResumenBusqueda, NombreHC, DniHC, NumeroHC } from "@/components/HcBuscador/HcBuscador";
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


export default function HistoriasClinicasPage() {
  const { usuario: sesion } = useSession();
  const esRoot = canUse(sesion?.roles || [], []); // ROOT y SUPERROOT
  // Editar una HC existente: ROOT, SUPERROOT, ART y Recepción. Mesa de entrada y Enfermería solo crean y buscan.
  const puedeEditar = canUse(sesion?.roles || [], ["ADMINISTRADOR", "RECEPCION"]);
  // Eliminar la última HC: todo usuario de Admisión (Mesa de entrada y Recepción), ROOT y SUPERROOT
  const puedeEliminar = canUse(sesion?.roles || [], ["MESA_ENTRADA", "RECEPCION"]);
  // Dentro de Admisión o Enfermería (solapa HC) no se muestran la cabecera ni la barra de usuario: las da el panel
  const ruta = usePathname() || "";
  const enAdmision = ruta.startsWith("/admision") || ruta.startsWith("/enfermeria"); // dentro de un panel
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
  const [deletingId, setDeletingId] = useState(null);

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
      filtrarHC({
        items: currentItems,
        searchTerm,
        searchField,
        showOnlyAlerts,
      }),
    [currentItems, searchTerm, searchField, showOnlyAlerts]
  );

  // Número de la última HC de la solapa: la única que se puede eliminar
  const ultimaHC = useMemo(() => currentItems.reduce((max, h) => Math.max(max, parseHCNumber(h) || 0), 0), [currentItems]);

  const visibleCount = tab === "general" ? visibleGeneral : visibleUti;
  const displayedItems = filteredItems.slice(0, visibleCount);

  const isLogged = Boolean(currentUser);

  const openLoginModal = () => router.push("/login?next=/historia-clinica");

  const handleLogout = async () => {
    setCurrentUser(null);
    await cerrarSesion();
    router.replace("/login");
  };

  // Último número cargado + 1 (lib/hcNumero.js). El contador viejo solo subía y salteaba números al borrar.
  const getNextHistoryNumber = (counterPath) => reservarNumeroHC(counterPath.includes("uti") ? "UTI" : "PISO");


  // Antes de crear: el DNI no puede tener ya una HC del mismo tipo (evita HC duplicadas)
  const hcDelDni = (lista, dni) => lista.find((h) => mismoDni(h.dni, dni));
  const avisarExistente = (h, tipo) => {
    notify.error(`El DNI ${h.dni} ya tiene la HC ${tipo} N° ${h.historia_clinica} (${h.nombre_apellido}). No se crea otra.`);
    setSearchField("all");
    setSearchTerm(String(h.historia_clinica || h.dni));
  };
  // "Es este" en las sugerencias por nombre: muestra su HC en la tabla en lugar de crear otra
  const verPacienteExistente = (g, tipo) => {
    const lista = tipo === "UTI" ? g.hcUti : g.hcPiso;
    setSearchField("all");
    setSearchTerm(lista[0] || g.dni || `${g.apellido} ${g.nombre}`.trim());
    if (tipo === "UTI") setFormUti({ nombre_apellido: "", dni: "" });
    else setFormGeneral({ nombre_apellido: "", dni: "" });
    notify.info(lista.length ? `Ya tiene la HC ${tipo === "UTI" ? "UTI" : "de piso"} N° ${lista.join(" / ")}: usá esa.` : `No tiene HC ${tipo === "UTI" ? "UTI" : "de piso"}: cargá su DNI (${g.dni || "sin DNI"}) y creala.`);
  };

  const handleCreateGeneral = async (e) => {
    e.preventDefault();
    if (!isLogged) return;

    if (!formGeneral.nombre_apellido.trim() || !formGeneral.dni.trim()) {
      notify("Nombre y DNI son obligatorios");
      return;
    }
    const yaGeneral = hcDelDni(historiasGeneral, formGeneral.dni);
    if (yaGeneral) return avisarExistente(yaGeneral, "de piso");

    setSubmitting(true);

    try {
      const newNumber = await getNextHistoryNumber(COUNTER_GENERAL_PATH);

      const newRef = push(ref(db, HC_PATH));
      const now = Date.now();

      await set(newRef, {
        nombre_apellido: formGeneral.nombre_apellido.trim(),
        dni: dniCanon(formGeneral.dni) || formGeneral.dni.trim(),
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
    const yaUti = hcDelDni(historiasUti, formUti.dni);
    if (yaUti) return avisarExistente(yaUti, "UTI");

    setSubmitting(true);

    try {
      const newNumber = await getNextHistoryNumber(COUNTER_UTI_PATH);

      const newRef = push(ref(db, HC_UTI_PATH));
      const now = Date.now();

      await set(newRef, {
        nombre: formUti.nombre_apellido.trim(),
        documento: dniCanon(formUti.dni) || formUti.dni.trim(),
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
    if (!isLogged || !puedeEditar) return;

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

  // Solo la última (la de mayor número): la próxima HC vuelve a usar ese número (lib/hcNumero.js)
  const handleDeleteLast = async (item) => {
    if (!isLogged || !puedeEliminar) return;
    const numero = parseHCNumber(item);
    setDeletingId(item.id);
    try {
      const internado = await internadoConHC(numero);
      const ok = window.confirm(
        `¿Eliminar la historia clínica N° ${numero} de "${item.nombre_apellido || "sin nombre"}"?\n\n` +
        (internado ? `ATENCIÓN: ${internado} está internado/a con esta HC. Si la eliminás, el número puede pasar a otro paciente.\n\n` : "") +
        `La próxima HC nueva va a volver a usar el N° ${numero}.`
      );
      if (!ok) return;
      await eliminarUltimaHC({ id: item.id, tipo: item.source });
      notify.success(`HC N° ${numero} eliminada. El número quedó libre para la próxima.`);
    } catch (error) {
      console.error(error);
      notify.error(error?.message || "No se pudo eliminar la historia clínica");
    } finally {
      setDeletingId(null);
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

        {/* Importación masiva por Excel: solo ROOT y SUPERROOT */}
        {esRoot && (
          <HcImportador tipo={tab} existentes={tab === "general" ? historiasGeneral : historiasUti} usuario={sesion?.nombre || sesion?.email || "sistema"} />
        )}

        {isLogged && tab === "general" && (
          <div className={styles.formCard}>
            <h2 className={styles.formTitle}>Nueva historia clínica</h2>

            <form onSubmit={singleFlight("app/historia-clinica/page:handleCreateGeneral", handleCreateGeneral)} className={styles.formGrid}>
              <input
                type="text"
                placeholder="DNI (primero)"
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
            {/* Antes de crear: avisa si el DNI ya tiene HC y muestra pacientes con el mismo nombre */}
            {formGeneral.dni.length >= 6 && hcDelDni(historiasGeneral, formGeneral.dni) && (
              <div className={styles.hcExiste} role="alert">
                Este DNI ya tiene la HC N° {hcDelDni(historiasGeneral, formGeneral.dni).historia_clinica} ({hcDelDni(historiasGeneral, formGeneral.dni).nombre_apellido}). No hace falta crear otra.
              </div>
            )}
            <SugerenciasPaciente apellido={formGeneral.nombre_apellido} dni={formGeneral.dni} onElegir={(g) => verPacienteExistente(g, "PISO")}
              texto="Ya hay pacientes con ese nombre. Si es uno de estos, tocá &quot;Es este&quot; para ver su HC en lugar de crear otra:" />
          </div>
        )}

        {isLogged && tab === "uti" && (
          <div className={styles.formCard}>
            <h2 className={styles.formTitle}>Nueva historia clínica UTI</h2>

            <form onSubmit={singleFlight("app/historia-clinica/page:handleCreateUti", handleCreateUti)} className={styles.formGrid}>
              <input
                type="text"
                placeholder="DNI (primero)"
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
            {/* Antes de crear: avisa si el DNI ya tiene HC y muestra pacientes con el mismo nombre */}
            {formUti.dni.length >= 6 && hcDelDni(historiasUti, formUti.dni) && (
              <div className={styles.hcExiste} role="alert">
                Este DNI ya tiene la HC N° {hcDelDni(historiasUti, formUti.dni).historia_clinica} ({hcDelDni(historiasUti, formUti.dni).nombre_apellido}). No hace falta crear otra.
              </div>
            )}
            <SugerenciasPaciente apellido={formUti.nombre_apellido} dni={formUti.dni} onElegir={(g) => verPacienteExistente(g, "UTI")}
              texto="Ya hay pacientes con ese nombre. Si es uno de estos, tocá &quot;Es este&quot; para ver su HC en lugar de crear otra:" />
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

        <ResumenBusqueda resumen={resumen} />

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
                  {puedeEliminar && <th className={`${styles.tableHeader} ${styles.centerCell}`}>Eliminar</th>}
                </tr>
              </thead>

              <tbody>
                {displayedItems.length === 0 ? (
                  <tr className={styles.tableRow}>
                    <td colSpan={puedeEliminar ? 7 : 6} className={styles.emptyMessage}>
                      No se encontraron resultados
                    </td>
                  </tr>
                ) : (
                  displayedItems.map((item) => (
                    <tr
                      key={`${item.source}-${item.id}`}
                      className={`${styles.tableRow} ${isLogged && puedeEditar ? styles.clickableRow : ""}`}
                      onClick={() => isLogged && puedeEditar && startEdit(item)}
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
                          {puedeEliminar && <td className={styles.tableCell} />}
                        </>
                      ) : (
                        <>
                          <td className={styles.tableCell}>
                            <NombreHC item={item} resumen={resumen} />
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell} ${styles.dniCell}`}>
                            <DniHC item={item} resumen={resumen} format={formatDni} />
                          </td>

                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            <span className={styles.hcNumber}>
                              <NumeroHC item={item} resumen={resumen} format={formatHC} />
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
                          {puedeEliminar && (
                            <td className={`${styles.tableCell} ${styles.centerCell}`}>
                              {parseHCNumber(item) === ultimaHC && ultimaHC > 0 ? (
                                <button
                                  type="button"
                                  className={styles.deleteButton}
                                  disabled={deletingId === item.id}
                                  title={`Eliminar la HC N° ${ultimaHC} (la última)`}
                                  aria-label={`Eliminar la HC N° ${ultimaHC}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteLast(item);
                                  }}
                                >
                                  {deletingId === item.id ? "⏳" : "🗑️"}
                                </button>
                              ) : (
                                <span className={styles.cellMuted} title="Solo se puede eliminar la última HC">-</span>
                              )}
                            </td>
                          )}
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