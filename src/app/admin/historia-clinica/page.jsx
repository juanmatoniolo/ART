"use client";
import { onSharedValue } from "@/lib/dbCache";
import HcImportador from "@/components/HcBuscador/HcImportador";
import { useSession } from "@/context/SessionContext";
import { canUse } from "@/lib/roles";
import { singleFlight } from "@/lib/singleFlight";
import { notify } from "@/lib/notify";
import { mismoDni } from "@/lib/dni";

import { useEffect, useMemo, useState } from "react";
import {
  ref,
  onValue,
  push,
  set,
  update,
  remove,
  runTransaction,
} from "firebase/database";
import { filtrarHC, ResumenBusqueda, NombreHC, DniHC, NumeroHC } from "@/components/HcBuscador/HcBuscador";
import { db } from "@/lib/firebase";
import { getSession } from "@/utils/session";
import styles from "./historias.module.css";

const ITEMS_PER_PAGE = 20;

const HC_PATH = "historias-clinicas";
const HC_UTI_PATH = "historias-clinica-uti";
const COUNTER_GENERAL_PATH = "counters/historias-clinicas/lastNumber";
const COUNTER_UTI_PATH = "counters/historias-clinica-uti/lastNumber";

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
  const [tab, setTab] = useState("general");
  const [loading, setLoading] = useState(true);
  const [historiasGeneral, setHistoriasGeneral] = useState([]);
  const [historiasUti, setHistoriasUti] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [searchField, setSearchField] = useState("all");
  const [showOnlyAlerts, setShowOnlyAlerts] = useState(false);
  const [visibleGeneral, setVisibleGeneral] = useState(ITEMS_PER_PAGE);
  const [visibleUti, setVisibleUti] = useState(ITEMS_PER_PAGE);
  const [nextGeneralNumber, setNextGeneralNumber] = useState("1");
  const [nextUtiNumber, setNextUtiNumber] = useState("1");
  const [formGeneral, setFormGeneral] = useState({ nombre_apellido: "", dni: "" });
  const [formUti, setFormUti] = useState({ nombre_apellido: "", dni: "" });
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editValues, setEditValues] = useState({});
  const [currentUser, setCurrentUser] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    const session = getSession();
    if (session) {
      setCurrentUser({
        user: session.user || session.usuario || "",
        key: session.id || session.key || "",
        ...session,
      });
    }
  }, []);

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

  const currentItems = tab === "general" ? historiasGeneral : historiasUti;

  const { results: filteredItems, resumen } = useMemo(
    () => filtrarHC({ items: currentItems, searchTerm, searchField, showOnlyAlerts }),
    [currentItems, searchTerm, searchField, showOnlyAlerts]
  );

  const visibleCount = tab === "general" ? visibleGeneral : visibleUti;
  const displayedItems = filteredItems.slice(0, visibleCount);

  const isLogged = Boolean(currentUser);

  /* =========================================================
     🆕 Última HC (la de mayor número) de la pestaña activa
     ========================================================= */
  const lastHCNumber = useMemo(() => {
    const items = tab === "general" ? historiasGeneral : historiasUti;
    const nums = items
      .map((item) => parseHCNumber(item))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!nums.length) return null;
    return Math.max(...nums);
  }, [tab, historiasGeneral, historiasUti]);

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
    // El DNI no puede tener ya una HC de piso (evita duplicadas)
    const yaTiene = historiasGeneral.find((h) => mismoDni(h.dni || h.documento, formGeneral.dni));
    if (yaTiene) {
      notify.error(`El DNI ${formGeneral.dni} ya tiene la HC de piso N° ${yaTiene.historia_clinica || yaTiene.historia_clinica_1} (${yaTiene.nombre_apellido || yaTiene.nombre}). No se crea otra.`);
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
    // El DNI no puede tener ya una HC UTI (evita duplicadas)
    const yaTiene = historiasUti.find((h) => mismoDni(h.dni || h.documento, formUti.dni));
    if (yaTiene) {
      notify.error(`El DNI ${formUti.dni} ya tiene la HC UTI N° ${yaTiene.historia_clinica || yaTiene.historia_clinica_1} (${yaTiene.nombre_apellido || yaTiene.nombre}). No se crea otra.`);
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

  /* =========================================================
     🆕 ELIMINAR la última HC de la pestaña activa
     ========================================================= */
  const handleDeleteLast = async (item) => {
    if (!isLogged) return;

    const isUti = item.source === HC_UTI_PATH;
    const itemsList = isUti ? historiasUti : historiasGeneral;
    const counterPath = isUti ? COUNTER_UTI_PATH : COUNTER_GENERAL_PATH;
    const basePath = isUti ? HC_UTI_PATH : HC_PATH;

    const itemNumber = parseHCNumber(item);
    const maxNumber = itemsList
      .map((x) => parseHCNumber(x))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, curr) => Math.max(acc, curr), 0);

    // 🔒 Solo se puede borrar la última (la de mayor número)
    if (itemNumber !== maxNumber) {
      notify(
        `Solo podés borrar la ÚLTIMA historia clínica (#${maxNumber}).\n\n` +
        `Para borrar la #${itemNumber}, primero eliminá las posteriores.`
      );
      return;
    }

    const nombre = item.nombre_apellido || "esta historia clínica";
    const ok = window.confirm(
      `¿Eliminar la historia clínica #${itemNumber} de "${nombre}"?\n\n` +
      `Esto también baja el contador a ${maxNumber - 1}.`
    );
    if (!ok) return;

    setDeletingId(item.id);
    try {
      // 1) Borrar el registro
      await remove(ref(db, `${basePath}/${item.id}`));

      // 2) Bajar el contador al número anterior
      const counterRef = ref(db, counterPath);
      await set(counterRef, maxNumber - 1);
    } catch (error) {
      console.error(error);
      notify("No se pudo eliminar la historia clínica");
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
    return <div className={styles.container}>Cargando historias clínicas...</div>;
  }

  if (!isLogged) {
    return (
      <div className={styles.container}>
        <p>Debes iniciar sesión para ver esta página.</p>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>Historias Clínicas</h1>

      <div className={styles.userLoggedBox}>
        <span className={styles.userName}>
          👤 {currentUser.user} ({currentUser.key})
        </span>
      </div>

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

      {tab === "general" && (
        <div className={styles.formCard}>
          <h2 className={styles.formTitle}>Nueva historia clínica</h2>

          <form onSubmit={singleFlight("app/admin/historia-clinica/page:handleCreateGeneral", handleCreateGeneral)} className={styles.formGrid}>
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

      {tab === "uti" && (
        <div className={styles.formCard}>
          <h2 className={styles.formTitle}>Nueva historia clínica UTI</h2>

          <form onSubmit={singleFlight("app/admin/historia-clinica/page:handleCreateUti", handleCreateUti)} className={styles.formGrid}>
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
                <th className={`${styles.tableHeader} ${styles.centerCell}`}>Acciones</th>
              </tr>
            </thead>

            <tbody>
              {displayedItems.length === 0 ? (
                <tr className={styles.tableRow}>
                  <td colSpan="7" className={styles.emptyMessage}>
                    No se encontraron resultados
                  </td>
                </tr>
              ) : (
                displayedItems.map((item) => {
                  const itemNumber = parseHCNumber(item);
                  const isLast = itemNumber === lastHCNumber;
                  const isDeleting = deletingId === item.id;

                  return (
                    <tr
                      key={`${item.source}-${item.id}`}
                      className={`${styles.tableRow} ${styles.clickableRow}`}
                      onClick={() => startEdit(item)}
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
                              <span className={styles.alertBadge}>
                                {item.alertas.join(", ")}
                              </span>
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

                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            —
                          </td>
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
                              <span className={styles.alertBadge}>
                                {item.alertas.join(", ")}
                              </span>
                            ) : (
                              <span className={styles.cellMuted}>-</span>
                            )}
                          </td>

                          <td className={styles.tableCell}>{item.createdBy || "-"}</td>
                          <td className={styles.tableCell}>{item.modifiedBy || "-"}</td>

                          {/* 🆕 Botón eliminar (solo la última) */}
                          <td className={`${styles.tableCell} ${styles.centerCell}`}>
                            <button
                              type="button"
                              className={`${styles.deleteButton} ${!isLast ? styles.deleteButtonDisabled : ""
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isLast) handleDeleteLast(item);
                                else
                                  notify(
                                    `Solo podés borrar la última HC (#${lastHCNumber}).\n` +
                                    `Esta es la #${itemNumber}.`
                                  );
                              }}
                              disabled={isDeleting}
                              title={
                                isLast
                                  ? `Eliminar HC #${itemNumber} (última)`
                                  : `Solo se puede borrar la última HC (#${lastHCNumber})`
                              }
                            >
                              {isDeleting ? "⏳" : "🗑️"}
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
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
  );
}