'use client';
import { getShared } from "@/lib/dbCache";
import { notify } from "@/lib/notify";

import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ref, push, set, update, get, remove } from 'firebase/database';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { db } from '@/lib/firebase';

import { useConvenio } from './ConvenioContext';
import { STORAGE_KEYS, getStorageItem, setStorageItem } from '../utils/storage';
import { cerrarPacientePorFactura } from '../utils/siniestroPacienteSync';

import DatosPaciente from './DatosPaciente';
import PracticasModule from './PracticasModule';
import CirugiasModule from './CirugiasModule';
import LaboratoriosModule from './LaboratoriosModule';
import MedicamentosModule from './MedicamentosModule';
import ResumenFactura from './ResumenFactura';

import {
  calcularPractica,
  calcularLaboratorio,
  money as moneyFmt,
  parseNumber,
  isRadiografia,
} from '../utils/calculos';

import styles from './facturacion.module.css';
import { espejarARTSilencioso } from '@/lib/personas';

const todayISO = () => new Date().toISOString().split('T')[0];

const onlyDigits = (s) => String(s ?? '').replace(/\D/g, '');

const safeNum = (v) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (num) => Math.round(num * 100) / 100;

const normalizeArtKey = (s) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'sin_art';

const normalizeSiniestroKey = (artNombre, nroSiniestro) => {
  const a = normalizeArtKey(artNombre || 'sin_art');
  const n = String(nroSiniestro ?? '').trim().toLowerCase();
  return `${a}__${n || 'sin_siniestro'}`;
};

const prettyLabel = (s) =>
  String(s ?? '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// ─── Estado de cierre ─────────────────────────────────────────────────────
const EMPTY_CIERRE = { fkt: null, cx: null, siniestro: null };

const derivarEstado = (cierre) => {
  if (!cierre) return 'borrador';
  const completo = cierre.fkt && cierre.cx && cierre.siniestro;
  return completo ? 'cerrado' : 'borrador';
};

function aplicarPrestadorEnPractica(calculoBase, prestadorTipo) {
  const honor = safeNum(calculoBase?.honorarioMedico);
  const gasto = safeNum(calculoBase?.gastoSanatorial);
  if (prestadorTipo === 'Dr') return { honorarioMedico: honor, gastoSanatorial: 0, total: honor };
  return { honorarioMedico: 0, gastoSanatorial: gasto, total: gasto };
}

function recalcularPracticaConPrestador(item, valoresConvenio, prestadorTipo) {
  const base = calcularPractica(item, valoresConvenio);
  const aplicado = aplicarPrestadorEnPractica(base, prestadorTipo);
  return { ...item, ...base, ...aplicado, prestadorTipo };
}

function normalizarLab(item, valoresConvenio) {
  const calc = calcularLaboratorio(item, valoresConvenio);
  const total = safeNum(calc?.total);
  return { ...item, ...calc, honorarioMedico: total, gastoSanatorial: 0, total };
}

function normalizarMedDesc(item) {
  const cantidad = round2(Math.max(0.01, parseNumber(item?.cantidad) || 1));
  const unit = round2(safeNum(item?.valorUnitario ?? item?.precio ?? 0));
  const total = round2(unit * cantidad);
  return {
    ...item,
    cantidad,
    valorUnitario: unit,
    honorarioMedico: 0,
    gastoSanatorial: total,
    total,
  };
}

const patchEsSoloTexto = (patch) => {
  if (!patch || typeof patch !== 'object') return true;
  const numericKeys = new Set(['cantidad', 'valorUnitario', 'precio', 'total', 'honorarioMedico', 'gastoSanatorial']);
  return Object.keys(patch).every((k) => !numericKeys.has(k));
};

// ─── Modal genérico (alertas) ─────────────────────────────────────────────
function Modal({ open, title, message, onClose, onConfirm, confirmText = 'Aceptar' }) {
  if (!open) return null;
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle}>{title}</h3>
          <button className={styles.modalClose} onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className={styles.modalBody}>
          {message && <p className={styles.modalText} style={{ whiteSpace: 'pre-line' }}>{message}</p>}
        </div>
        <div className={styles.modalActions}>
          <button className={styles.btnPrimario} onClick={onConfirm}>{confirmText}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Modal "Guardar borrador" con switch de PACIENTE ──────────────────────
// comoNuevo: "Guardar como nuevo" crea un borrador aparte (CX, prácticas ambulatorias,
// rehabilitación...) y también permite cerrar al paciente.
function GuardarBorradorModal({ open, onClose, nombreInicial, pacienteCerradoActualmente, onConfirm, saving, comoNuevo = false }) {
  const [nombre, setNombre] = useState(nombreInicial || '');
  const [cerrarPaciente, setCerrarPaciente] = useState(false);

  useEffect(() => {
    if (open) {
      setNombre(nombreInicial || '');
      setCerrarPaciente(!!pacienteCerradoActualmente);
    }
  }, [open, nombreInicial, pacienteCerradoActualmente]);

  if (!open) return null;

  const handleConfirm = () => {
    if (saving) return;
    if (!nombre?.trim()) return;
    onConfirm({ nombre: nombre.trim(), cerrarPaciente });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !saving && nombre?.trim()) {
      e.preventDefault();
      handleConfirm();
    }
  };

  return (
    <div className={styles.modalOverlay} onClick={saving ? undefined : onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle}>{comoNuevo ? 'Guardar como nuevo borrador' : 'Guardar borrador'}</h3>
          <button
            type="button"
            className={styles.modalClose}
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>
        <div className={styles.modalBody}>
          {comoNuevo && (
            <p className={styles.modalText}>
              Se crea un <b>borrador aparte</b> con lo cargado (por ejemplo, uno para la CX, otro para prácticas
              ambulatorias y otro para rehabilitación). El borrador que tenías abierto no cambia.
            </p>
          )}
          <p className={styles.modalText}>
            {comoNuevo ? 'Nombre del nuevo borrador (ej.: "PEREZ JUAN - REHABILITACIÓN"):' : 'Ingresá un nombre para el siniestro:'}
          </p>
          <input
            className={styles.modalInput}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Nombre del siniestro"
            autoFocus
            disabled={saving}
            onKeyDown={handleKeyDown}
          />

          {/* Switch ¿Marcar al paciente como cerrado? */}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginTop: 16,
              padding: '12px 14px',
              background: cerrarPaciente ? '#fef3c7' : '#f1f5f9',
              border: `2px solid ${cerrarPaciente ? '#f59e0b' : '#cbd5e1'}`,
              borderRadius: 10,
              cursor: saving ? 'not-allowed' : 'pointer',
              transition: 'all 0.15s',
            }}
          >
            <input
              type="checkbox"
              checked={cerrarPaciente}
              onChange={(e) => setCerrarPaciente(e.target.checked)}
              disabled={saving}
              style={{
                width: 18,
                height: 18,
                accentColor: '#f59e0b',
                cursor: saving ? 'not-allowed' : 'pointer',
              }}
            />
            <span style={{ fontWeight: 600, color: '#0f172a' }}>
              👤 ¿Marcar al PACIENTE como cerrado?
            </span>
          </label>

          {cerrarPaciente ? (
            <div style={{ marginTop: 8, fontSize: '0.85em', color: '#fcd34d', paddingLeft: 4 }}>
              El <b>paciente</b> quedará cerrado. La <b>factura se guarda igual como borrador</b>.
            </div>
          ) : (
            <div style={{ marginTop: 8, fontSize: '0.85em', color: 'var(--c-text-3)', paddingLeft: 4 }}>
              El <b>paciente</b> queda activo. La factura se guarda como <b>borrador</b>.
            </div>
          )}
        </div>
        <div className={styles.modalActions}>
          <button
            type="button"
            className={styles.btnSecundario}
            onClick={onClose}
            disabled={saving}
          >
            Cancelar
          </button>
          <button
            type="button"
            className={styles.btnPrimario}
            onClick={handleConfirm}
            disabled={saving || !nombre?.trim()}
          >
            {saving ? '⏳ Guardando…' : comoNuevo ? '💾 Guardar como nuevo' : '💾 Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Después de guardar (o con "Ver e imprimir" si no hay cambios): ver la factura o imprimirla (2026-12-26)
function OpcionesGuardadoModal({ datos, onClose, onIr }) {
  if (!datos) return null;
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="opcGuardadoTitulo" onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle} id="opcGuardadoTitulo">{datos.titulo}</h3>
          <button type="button" className={styles.modalClose} onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className={styles.modalBody}>
          {datos.mensaje ? <p className={styles.modalText} style={{ whiteSpace: 'pre-line' }}>{datos.mensaje}</p> : null}
          <p className={styles.modalText}><b>¿Qué querés hacer ahora?</b></p>
          <div className={styles.opcionesGuardado}>
            <button type="button" className={styles.btnPrimario} onClick={() => onIr('todo')} autoFocus>🖨️ Imprimir todo</button>
            {datos.mdl && (
              <button type="button" className={styles.btnPrimario} onClick={() => onIr('mdl')}>📋 Med+Desc+Lab</button>
            )}
            <button type="button" className={styles.btnSecundario} onClick={() => onIr('')}>👁 Ver la factura</button>
            <button type="button" className={styles.btnSecundario} onClick={onClose}>✏️ Seguir cargando</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FacturaContainer() {
  const { convenios, convenioSel, valoresConvenio, cambiarConvenio, loading } = useConvenio();
  const searchParams = useSearchParams();
  const router = useRouter();

  const draftFromUrl = searchParams.get('draft') || '';
  const newFromUrl = searchParams.get('new') === '1';

  const [isClient, setIsClient] = useState(false);
  const [loadingStorage, setLoadingStorage] = useState(true);
  const [loadingDraft, setLoadingDraft] = useState(false);

  useEffect(() => setIsClient(true), []);

  const [activeTab, setActiveTabEstado] = useState('datos');
  const [opcionesGuardado, setOpcionesGuardado] = useState(null);
  // Valores del convenio plegados por defecto (se recuerda la elección)
  const [verValores, setVerValores] = useState(() => typeof window !== 'undefined' && localStorage.getItem('facturacion_ver_valores') === '1');
  const alternarValores = useCallback(() => {
    setVerValores((v) => {
      localStorage.setItem('facturacion_ver_valores', v ? '0' : '1');
      return !v;
    });
  }, []);
  const contenidoRef = useRef(null);
  // Al cambiar de pestaña con la página bajada, vuelve al principio del contenido (debajo de la barra fija)
  const setActiveTab = useCallback((tab) => {
    setActiveTabEstado(tab);
    const el = contenidoRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, []);
  const [paciente, setPaciente] = useState({
    pacienteId: '',
    nombreCompleto: '',
    dni: '',
    artSeguro: '',
    nroSiniestro: '',
    fechaAtencion: todayISO(),
  });

  const [practicas, setPracticas] = useState([]);
  const [cirugias, setCirugias] = useState([]);
  const [laboratorios, setLaboratorios] = useState([]);
  const [medicamentos, setMedicamentos] = useState([]);
  const [descartables, setDescartables] = useState([]);

  const [draftId, setDraftId] = useState('');
  const [lockMsg, setLockMsg] = useState('');

  // ─── Cierre (solo para saber si está cerrado o no) ────────────────────
  const [cierre, setCierre] = useState(EMPTY_CIERRE);

  // ─── Actualizar datos del paciente ────────────────────────────────────
  const [savingPaciente, setSavingPaciente] = useState(false);
  const savingPacienteRef = useRef(false);

  // ─── Guardar borrador ─────────────────────────────────────────────────
  const [showGuardarModal, setShowGuardarModal] = useState(false);
  const [guardarComoNuevo, setGuardarComoNuevo] = useState(false);
  const [savingGuardar, setSavingGuardar] = useState(false);
  const savingGuardarRef = useRef(false);

  // ─── Estado del paciente (para el switch del modal) ───────────────────
  const [pacienteCerrado, setPacienteCerrado] = useState(false);

  // ─── ¿Hay cambios sin guardar? (firma de lo cargado vs. lo último guardado) ──
  const firma = useMemo(
    () => JSON.stringify([paciente, practicas, cirugias, laboratorios, medicamentos, descartables]),
    [paciente, practicas, cirugias, laboratorios, medicamentos, descartables]
  );
  const [firmaGuardada, setFirmaGuardada] = useState(null);
  const [marcarFirma, setMarcarFirma] = useState(false);
  if (marcarFirma && !loadingDraft) {
    setMarcarFirma(false);
    setFirmaGuardada(firma);
  }

  // Modales de alerta
  const [modalConfirm, setModalConfirm] = useState(null);

  const resetStoredDraftId = useCallback(() => {
    setDraftId('');
    if (typeof window !== 'undefined') {
      localStorage.removeItem('FACTURACION_DRAFT_ID');
    }
  }, []);

  const totalItems = useMemo(
    () =>
      practicas.length +
      cirugias.length +
      laboratorios.length +
      medicamentos.length +
      descartables.length,
    [practicas, cirugias, laboratorios, medicamentos, descartables]
  );

  const chips = useMemo(() => {
    const galenoRx = safeNum(valoresConvenio?.galenoRx);
    const gastoRx = safeNum(valoresConvenio?.gastoRx);
    const gastoOperatorio = safeNum(valoresConvenio?.gastoOperatorio);
    const galenoQuir = safeNum(valoresConvenio?.galenoQuir);
    const diaPension =
      safeNum(valoresConvenio?.diaPension) ||
      safeNum(valoresConvenio?.pension) ||
      safeNum(valoresConvenio?.pensionDia);

    const otrosGastos = safeNum(valoresConvenio?.otrosGastos);
    const valorUB = safeNum(valoresConvenio?.valorUB);

    return { galenoRx, gastoRx, gastoOperatorio, galenoQuir, diaPension, otrosGastos, valorUB };
  }, [valoresConvenio]);

  const totalesFactura = useMemo(() => {
    const all = [...practicas, ...cirugias, ...laboratorios, ...medicamentos, ...descartables];
    const honor = all.reduce((acc, it) => acc + (parseNumber(it?.honorarioMedico) || 0), 0);
    const gasto = all.reduce((acc, it) => acc + (parseNumber(it?.gastoSanatorial) || 0), 0);
    return { honor, gasto, total: honor + gasto };
  }, [practicas, cirugias, laboratorios, medicamentos, descartables]);

  // Carga inicial
  useEffect(() => {
    if (!isClient) return;

    if (newFromUrl) {
      Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
      localStorage.removeItem('FACTURACION_DRAFT_ID');
      setPaciente({ pacienteId: '', nombreCompleto: '', dni: '', artSeguro: '', nroSiniestro: '', fechaAtencion: todayISO() });
      setPracticas([]);
      setCirugias([]);
      setLaboratorios([]);
      setMedicamentos([]);
      setDescartables([]);
      setActiveTabEstado('datos');
      setDraftId('');
      setCierre(EMPTY_CIERRE);
      setPacienteCerrado(false);
    } else if (!draftFromUrl) {
      setPaciente(getStorageItem(STORAGE_KEYS.PACIENTE, paciente));
      setPracticas(getStorageItem(STORAGE_KEYS.PRACTICAS, []));
      setCirugias(getStorageItem(STORAGE_KEYS.CIRUGIAS, []));
      setLaboratorios(getStorageItem(STORAGE_KEYS.LABORATORIOS, []));
      setMedicamentos(getStorageItem(STORAGE_KEYS.MEDICAMENTOS, []));
      setDescartables(getStorageItem(STORAGE_KEYS.DESCARTABLES, []));
      setActiveTabEstado(getStorageItem(STORAGE_KEYS.TAB_ACTIVA, 'datos'));
      setDraftId(getStorageItem('FACTURACION_DRAFT_ID', ''));
    }

    setLoadingStorage(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClient, newFromUrl, draftFromUrl]);

  // Cargar draft desde URL
  useEffect(() => {
    if (!isClient) return;
    if (!draftFromUrl) return;

    let alive = true;

    (async () => {
      setLoadingDraft(true);
      setLockMsg('');
      try {
        const snap = await get(ref(db, `Facturacion/${draftFromUrl}`));
        if (!alive) return;

        if (!snap.exists()) {
          setLockMsg(`No existe el borrador ID: ${draftFromUrl}`);
          setLoadingDraft(false);
          return;
        }

        const v = snap.val();
        const estado = v?.estado || (v?.cerradoAt ? 'cerrado' : 'borrador');

        if (estado === 'cerrado') {
          setLockMsg('⚠️ Este siniestro está CERRADO. Podés editarlo, pero al guardar pasará a borrador.');
        }

        const pacienteData = v?.paciente || {};

        const findValue = (sources, ...keys) => {
          for (const source of sources) {
            if (source && typeof source === 'object') {
              for (const key of keys) {
                if (source[key] !== undefined && source[key] !== null && source[key] !== '') {
                  return source[key];
                }
              }
            }
          }
          return '';
        };

        const nombre = findValue(
          [pacienteData, v],
          'nombreCompleto', 'nombre', 'apellido', 'fullName', 'pacienteNombre', 'nombrePaciente'
        );
        const dni = findValue([pacienteData, v], 'dni', 'documento', 'DNI', 'Documento');
        const art = findValue([pacienteData, v], 'artSeguro', 'art', 'seguro', 'artNombre', 'ART');
        const siniestro = findValue(
          [pacienteData, v],
          'nroSiniestro', 'siniestro', 'numeroSiniestro', 'NroSiniestro'
        );
        const fecha = findValue([pacienteData, v], 'fechaAtencion', 'fecha', 'atencion', 'fecha_atencion') || todayISO();

        setPaciente({
          pacienteId: pacienteData.pacienteId || v?.pacienteId || '',
          nombreCompleto: nombre,
          dni: dni,
          artSeguro: art,
          nroSiniestro: siniestro,
          fechaAtencion: fecha,
        });

        setPracticas(Array.isArray(v?.practicas) ? v.practicas : []);
        setCirugias(Array.isArray(v?.cirugias) ? v.cirugias : []);
        setLaboratorios(Array.isArray(v?.laboratorios) ? v.laboratorios : []);
        setMedicamentos(Array.isArray(v?.medicamentos) ? v.medicamentos : []);
        setDescartables(Array.isArray(v?.descartables) ? v.descartables : []);

        if (v?.cierre && typeof v.cierre === 'object') {
          setCierre({ ...EMPTY_CIERRE, ...v.cierre });
        } else if (estado === 'cerrado') {
          const ts = v?.cerradoAt || v?.updatedAt || v?.createdAt || Date.now();
          setCierre({ fkt: ts, cx: ts, siniestro: ts });
        } else {
          setCierre(EMPTY_CIERRE);
        }

        // ─── Cargar estado de cierre del PACIENTE ───────────────────────
        try {
          const dniDigits = onlyDigits(dni);
          if (dniDigits) {
            const pacSnap = await getShared("pacientes");
            if (pacSnap.exists()) {
              const found = Object.entries(pacSnap.val()).find(([, p]) => {
                return onlyDigits(p?.trabajador?.dni || '') === dniDigits;
              });
              if (found) {
                const [, pac] = found;
                const cerrado =
                  pac?.estado === 'cerrado' ||
                  pac?.cerradoPorFacturacionEstado === 'cerrado' ||
                  !!pac?.cerradoAt;
                if (alive) setPacienteCerrado(cerrado);
              }
            }
          }
        } catch (e) {
          console.warn('No se pudo leer estado del paciente:', e);
        }

        if (v?.convenio) {
          if (convenios && convenios[v.convenio]) {
            cambiarConvenio(v.convenio);
          }
        } else if (v?.convenioNombre) {
          const claveEncontrada = Object.keys(convenios || {}).find(
            (key) => convenios[key]?.nombre === v.convenioNombre
          );
          if (claveEncontrada) {
            cambiarConvenio(claveEncontrada);
          }
        }

        setDraftId(draftFromUrl);
        setMarcarFirma(true);
        setActiveTabEstado('datos');
      } catch (e) {
        console.error('Error al cargar draft:', e);
        setLockMsg('Error al cargar el borrador desde Firebase.');
      } finally {
        if (alive) setLoadingDraft(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [draftFromUrl, isClient, convenios]);

  // Guardar en localStorage
  useEffect(() => {
    if (!isClient || loadingStorage) return;

    setStorageItem(STORAGE_KEYS.PACIENTE, paciente);
    setStorageItem(STORAGE_KEYS.PRACTICAS, practicas);
    setStorageItem(STORAGE_KEYS.CIRUGIAS, cirugias);
    setStorageItem(STORAGE_KEYS.LABORATORIOS, laboratorios);
    setStorageItem(STORAGE_KEYS.MEDICAMENTOS, medicamentos);
    setStorageItem(STORAGE_KEYS.DESCARTABLES, descartables);
    setStorageItem(STORAGE_KEYS.TAB_ACTIVA, activeTab);
    setStorageItem('FACTURACION_DRAFT_ID', draftId);
  }, [
    paciente,
    practicas,
    cirugias,
    laboratorios,
    medicamentos,
    descartables,
    activeTab,
    isClient,
    loadingStorage,
    draftId,
  ]);

  // Buscar duplicados
  const [existentes, setExistentes] = useState([]);

  const findExisting = useCallback(
    async ({ excludeId } = {}) => {
      const dniDigits = onlyDigits(paciente?.dni);
      const artNombre = paciente?.artSeguro || '';
      const nroSiniestro = paciente?.nroSiniestro || '';
      const key = normalizeSiniestroKey(artNombre, nroSiniestro);
      const curStro = String(nroSiniestro).trim();

      const tieneSiniestro = curStro !== '';
      if (!dniDigits && !tieneSiniestro) return [];

      const snap = await getShared("Facturacion");
      if (!snap.exists()) return [];
      const all = snap.val();

      return Object.entries(all)
        .filter(([id]) => id !== 'siniestros' && id !== excludeId)
        .map(([id, v]) => ({ id, ...v }))
        .filter((v) => {
          const vDni = onlyDigits(v?.paciente?.dni || v?.dni || '');
          const vStro = String(v?.paciente?.nroSiniestro || v?.nroSiniestro || '').trim();
          const vKey =
            v?.siniestroKey ||
            normalizeSiniestroKey(
              v?.paciente?.artSeguro || v?.artSeguro || '',
              v?.paciente?.nroSiniestro || v?.nroSiniestro || ''
            );

          if (dniDigits) {
            if (!vDni || vDni !== dniDigits) return false;
            return vStro === curStro;
          }
          if (tieneSiniestro) return vKey === key;
          return false;
        })
        .map((v) => ({
          id: v.id,
          nombre: v?.paciente?.nombreCompleto || v?.nombre || 'Sin nombre',
          dni: v?.paciente?.dni || v?.dni || '',
          nroSiniestro: v?.paciente?.nroSiniestro || v?.nroSiniestro || '',
          estado: v?.estado || (v?.cerradoAt ? 'cerrado' : 'borrador'),
          updatedAt: v?.updatedAt || v?.createdAt || 0,
          facturaNro: v?.facturaNro || '',
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },
    [paciente]
  );

  useEffect(() => {
    if (!isClient) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const found = await findExisting({ excludeId: draftId });
        if (alive) setExistentes(found);
      } catch (e) {
        console.error('Error buscando duplicados:', e);
        if (alive) setExistentes([]);
      }
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [isClient, paciente?.dni, paciente?.artSeguro, paciente?.nroSiniestro, draftId, findExisting]);

  // ─── Guardar en RTDB ──────────────────────────────────────────────────
  // ⚠️ CAMBIO CLAVE: la factura SIEMPRE se guarda como 'borrador' desde este flujo.
  //    El flag `cerrarPaciente` solo decide si además marcamos al PACIENTE como cerrado.
  const guardarEnRTDB = useCallback(
    async ({ estado, nombre, forceNew = false, cierreOverride = null, cerrarPaciente = false }) => {
      setLockMsg('');

      const convenioNombre = convenios?.[convenioSel]?.nombre || convenioSel;

      const artNombre = paciente?.artSeguro || '';
      const nroSiniestro = paciente?.nroSiniestro || '';
      const siniestroKey = normalizeSiniestroKey(artNombre, nroSiniestro);

      let id = forceNew ? '' : draftId;
      if (!id) {
        const newRef = push(ref(db, 'Facturacion'));
        id = newRef.key;
      }

      const now = Date.now();

      const prevSnap = await get(ref(db, `Facturacion/${id}`));
      const prev = prevSnap.exists() ? prevSnap.val() : null;

      const cierreFinal = cierreOverride || cierre || EMPTY_CIERRE;

      // La factura siempre queda como 'borrador' en este flujo.
      const estadoFactura = estado || 'borrador';

      const payload = {
        estado: estadoFactura,
        nombre: nombre || paciente?.nombreCompleto || 'Siniestro',
        updatedAt: now,
        siniestroKey,

        convenio: convenioSel,
        convenioNombre,

        paciente: { ...paciente },

        practicas: practicas || [],
        cirugias: cirugias || [],
        laboratorios: laboratorios || [],
        medicamentos: medicamentos || [],
        descartables: descartables || [],

        cierre: cierreFinal,

        totales: {
          honorarios: safeNum(totalesFactura.honor),
          gastos: safeNum(totalesFactura.gasto),
          total: safeNum(totalesFactura.total),
        },

        createdAt: prev?.createdAt ? prev.createdAt : now,
      };

      if (estadoFactura === 'cerrado') {
        payload.cerradoAt = now;
      } else {
        payload.cerradoAt = null;
      }

      // 1) Guardar el registro en Facturacion
      await set(ref(db, `Facturacion/${id}`), { id, ...(prev || {}), ...payload });

      // 2) Cerrar SOLO el PACIENTE (no la factura)
      if (cerrarPaciente) {
        try {
          await cerrarPacientePorFactura({ id, ...payload }, id);
          setPacienteCerrado(true);
        } catch (e) {
          console.warn('cerrarPacientePorFactura falló (no crítico):', e);
        }
      }

      // 3) Índice de siniestros (refleja el estado real de la FACTURA)
      await update(ref(db, `Facturacion/siniestros/${siniestroKey}`), {
        status: estadoFactura,
        id,
        updatedAt: now,
        dni: paciente?.dni || '',
      });

      // 4) Estado local
      if (estadoFactura === 'borrador') setDraftId(id);
      if (estadoFactura === 'cerrado') setDraftId('');

      setCierre(cierreFinal);

      return { id, ...payload };
    },
    [
      paciente,
      practicas,
      cirugias,
      laboratorios,
      medicamentos,
      descartables,
      totalesFactura,
      convenioSel,
      convenios,
      draftId,
      cierre,
    ]
  );

  const RX_DOCTOR = 'Retamoso';
  const forceRxDoctor = (p) => {
    if (!isRadiografia?.(p)) return p;
    return { ...p, medico: RX_DOCTOR, medicoNombre: RX_DOCTOR, doctor: RX_DOCTOR, dr: RX_DOCTOR };
  };

  const agregarPractica = useCallback((nueva) => setPracticas((prev) => [...prev, forceRxDoctor(nueva)]), []);
  const agregarCirugia = useCallback((nueva) => setCirugias((prev) => [...prev, nueva]), []);
  const agregarLaboratorio = useCallback(
    (nuevo) => {
      const normal = valoresConvenio ? normalizarLab(nuevo, valoresConvenio) : nuevo;
      setLaboratorios((prev) => [...prev, normal]);
    },
    [valoresConvenio]
  );
  const agregarMedicamento = useCallback((nuevo) => setMedicamentos((prev) => [...prev, normalizarMedDesc(nuevo)]), []);
  const agregarDescartable = useCallback((nuevo) => setDescartables((prev) => [...prev, normalizarMedDesc(nuevo)]), []);

  const actualizarCantidad = useCallback(
    (id, cantidad) => {
      const c = parseNumber(cantidad);
      const finalC = Number.isFinite(c) && c > 0 ? c : 1;

      const actualizarArray = (items, setItems) => {
        const index = items.findIndex((i) => i.id === id);
        if (index === -1) return false;

        const item = items[index];
        const oldC = parseNumber(item.cantidad) || 1;
        const factor = finalC / (oldC || 1);

        const next = {
          ...item,
          cantidad: finalC,
          total: safeNum(item.total) * factor,
          ...(item.honorarioMedico != null && { honorarioMedico: safeNum(item.honorarioMedico) * factor }),
          ...(item.gastoSanatorial != null && { gastoSanatorial: safeNum(item.gastoSanatorial) * factor }),
        };

        setItems((prev) => prev.map((x) => (x.id === id ? next : x)));
        return true;
      };

      if (actualizarArray(practicas, setPracticas)) return;
      if (actualizarArray(cirugias, setCirugias)) return;
      if (actualizarArray(laboratorios, setLaboratorios)) return;
      if (actualizarArray(medicamentos, setMedicamentos)) return;
      if (actualizarArray(descartables, setDescartables)) return;
    },
    [practicas, cirugias, laboratorios, medicamentos, descartables]
  );

  const actualizarItem = useCallback(
    (id, patch) => {
      const applyIn = (items, setItems, kind) => {
        const idx = items.findIndex((x) => x.id === id);
        if (idx === -1) return false;

        const current = items[idx];
        let merged = { ...current, ...patch };

        if (kind === 'practica') {
          merged = forceRxDoctor(merged);

          if (patchEsSoloTexto(patch)) {
            setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
            return true;
          }
          if (!valoresConvenio) {
            setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
            return true;
          }
          const prestadorTipo = merged.prestadorTipo || 'Clinica';
          const recalculada = recalcularPracticaConPrestador(merged, valoresConvenio, prestadorTipo);
          setItems((prev) => prev.map((x) => (x.id === id ? recalculada : x)));
          return true;
        }

        if (kind === 'laboratorio') {
          if (patchEsSoloTexto(patch)) {
            setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
            return true;
          }
          if (!valoresConvenio) {
            const total = safeNum(merged.total);
            setItems((prev) =>
              prev.map((x) => (x.id === id ? { ...merged, honorarioMedico: total, gastoSanatorial: 0 } : x))
            );
            return true;
          }
          const normal = normalizarLab(merged, valoresConvenio);
          setItems((prev) => prev.map((x) => (x.id === id ? normal : x)));
          return true;
        }

        if (kind === 'cirugia') {
          if (patchEsSoloTexto(patch)) {
            setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
            return true;
          }
          const cantidad = Math.max(1, Math.round(parseNumber(merged.cantidad) || 1));
          const baseTotal = safeNum(current.total) || safeNum(merged.total) || 0;
          const total = (baseTotal / (parseNumber(current.cantidad) || 1)) * cantidad;

          setItems((prev) => prev.map((x) => (x.id === id ? { ...merged, cantidad, total } : x)));
          return true;
        }

        if (kind === 'medicamento' || kind === 'descartable') {
          if (patchEsSoloTexto(patch)) {
            setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
            return true;
          }
          const normal = normalizarMedDesc(merged);
          setItems((prev) => prev.map((x) => (x.id === id ? normal : x)));
          return true;
        }

        setItems((prev) => prev.map((x) => (x.id === id ? merged : x)));
        return true;
      };

      if (applyIn(practicas, setPracticas, 'practica')) return;
      if (applyIn(cirugias, setCirugias, 'cirugia')) return;
      if (applyIn(laboratorios, setLaboratorios, 'laboratorio')) return;
      if (applyIn(medicamentos, setMedicamentos, 'medicamento')) return;
      if (applyIn(descartables, setDescartables, 'descartable')) return;
    },
    [practicas, cirugias, laboratorios, medicamentos, descartables, valoresConvenio]
  );

  const eliminarItem = useCallback((id) => {
    setPracticas((prev) => prev.filter((p) => p.id !== id));
    setCirugias((prev) => prev.filter((c) => c.id !== id));
    setLaboratorios((prev) => prev.filter((l) => l.id !== id));
    setMedicamentos((prev) => prev.filter((m) => m.id !== id));
    setDescartables((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const marcarCargaIndependiente = useCallback(() => {
    if (draftFromUrl) return;
    resetStoredDraftId();
    setLockMsg('Carga nueva: al guardar se creara un borrador independiente.');
  }, [draftFromUrl, resetStoredDraftId]);

  // ─── Actualizar datos del paciente (NO crea borrador) ────────────────
  const actualizarDatosPaciente = useCallback(async () => {
    if (savingPacienteRef.current) return;

    if (!paciente.pacienteId) {
      notify('Este paciente no está vinculado a un registro. Seleccionalo desde el buscador.');
      return;
    }
    if (!paciente.nombreCompleto || !paciente.dni) {
      notify('Completá nombre y DNI antes de actualizar.');
      return;
    }

    savingPacienteRef.current = true;
    setSavingPaciente(true);

    try {
      const now = Date.now();

      const nombreLimpio = String(paciente.nombreCompleto || '').trim();
      const partes = nombreLimpio.split(/\s+/);
      const apellido = partes[0] || '';
      const nombre = partes.slice(1).join(' ') || '';

      await update(ref(db, `pacientes/${paciente.pacienteId}`), {
        'trabajador/apellido': apellido,
        'trabajador/nombre': nombre,
        'trabajador/dni': onlyDigits(paciente.dni),
        'ART/nombre': paciente.artSeguro || '',
        'ART/nroSiniestro': paciente.nroSiniestro || '',
        updatedAt: now,
      });
      espejarARTSilencioso(paciente.pacienteId);

      if (draftId) {
        const snap = await get(ref(db, `Facturacion/${draftId}`));
        if (snap.exists()) {
          const prev = snap.val();
          const oldStro = String(prev?.paciente?.nroSiniestro || '').trim();
          const newStro = String(paciente.nroSiniestro || '').trim();
          const art = paciente.artSeguro || '';

          const oldKey = prev?.siniestroKey || normalizeSiniestroKey(prev?.paciente?.artSeguro || '', oldStro);
          const newKey = normalizeSiniestroKey(art, newStro);

          await update(ref(db, `Facturacion/${draftId}`), {
            paciente: {
              ...prev.paciente,
              nombreCompleto: nombreLimpio,
              dni: paciente.dni,
              artSeguro: art,
              nroSiniestro: newStro,
            },
            siniestroKey: newKey,
            updatedAt: now,
          });

          if (oldKey !== newKey) {
            await remove(ref(db, `Facturacion/siniestros/${oldKey}`)).catch(() => {});
            await update(ref(db, `Facturacion/siniestros/${newKey}`), {
              status: cierre && cierre.siniestro ? 'cerrado' : 'borrador',
              id: draftId,
              updatedAt: now,
              dni: paciente.dni || '',
            });
          }
        }
      }

      notify('✅ Datos del paciente actualizados.');
    } catch (e) {
      console.error(e);
      notify(e?.message || 'Error al actualizar los datos.');
    } finally {
      savingPacienteRef.current = false;
      setSavingPaciente(false);
    }
  }, [paciente, draftId, cierre]);

  // ─── Abrir modal guardar ─────────────────────────────────────────────
  const abrirGuardar = useCallback(() => {
    if (!isClient) return;
    setGuardarComoNuevo(false);
    setShowGuardarModal(true);
  }, [isClient]);

  const tieneMdl = medicamentos.length + descartables.length + laboratorios.length > 0;
  const sinCambios = Boolean(draftId) && firmaGuardada !== null && firma === firmaGuardada;

  // "Ver e imprimir": si lo guardado está al día ofrece imprimir; si hay cambios, primero guarda
  // (después del guardado aparece el mismo cuadro), así nunca se imprime una versión vieja.
  const verEImprimir = useCallback(() => {
    if (!isClient) return;
    if (sinCambios) {
      setOpcionesGuardado({ id: draftId, titulo: '🖨️ Ver e imprimir', mensaje: 'El borrador está guardado y al día.', mdl: tieneMdl });
      return;
    }
    setGuardarComoNuevo(false);
    setShowGuardarModal(true);
  }, [isClient, sinCambios, draftId, tieneMdl]);

  const irAFactura = useCallback((modo) => {
    const id = opcionesGuardado?.id;
    setOpcionesGuardado(null);
    if (!id) return;
    router.push(`/admin/Facturacion/Facturados/${id}${modo ? `?imprimir=${modo}` : ''}`);
  }, [opcionesGuardado, router]);

  // ─── Confirmar guardado (switch controla SOLO al paciente) ───────────
  const confirmarGuardar = useCallback(
    async ({ nombre, cerrarPaciente: marcarPacienteCerrado }) => {
      if (savingGuardarRef.current) return;
      if (!nombre?.trim()) return;

      savingGuardarRef.current = true;
      setSavingGuardar(true);

      try {
        // La factura SIEMPRE se guarda como borrador.
        // El switch solo decide si además cerramos al PACIENTE.
        const saved = await guardarEnRTDB({
          nombre,
          estado: 'borrador',
          cierreOverride: guardarComoNuevo ? null : EMPTY_CIERRE,
          forceNew: guardarComoNuevo,
          cerrarPaciente: !!marcarPacienteCerrado,
        });

        setShowGuardarModal(false);
        setMarcarFirma(true);
        const queBorrador = guardarComoNuevo ? 'El nuevo borrador' : 'El borrador';
        setOpcionesGuardado({
          id: saved.id,
          titulo: marcarPacienteCerrado
            ? '✅ Guardado y paciente cerrado'
            : guardarComoNuevo ? '✅ Nuevo borrador guardado' : '✅ Borrador guardado',
          mensaje: marcarPacienteCerrado
            ? `${queBorrador} "${nombre}" fue guardado y el PACIENTE quedó marcado como cerrado.`
            : `${queBorrador} "${nombre}" fue guardado. El paciente sigue activo.`,
          mdl: tieneMdl,
        });
        if (guardarComoNuevo) router.replace(`/admin/Facturacion/Nuevo?draft=${saved.id}`);
      } catch (e) {
        console.error(e);
        setModalConfirm({
          title: 'Error',
          message: lockMsg || e?.message || 'Error al guardar.',
          onConfirm: () => setModalConfirm(null),
        });
      } finally {
        savingGuardarRef.current = false;
        setSavingGuardar(false);
      }
    },
    [guardarEnRTDB, lockMsg, guardarComoNuevo, tieneMdl, router]
  );

  // ─── Guardar como copia nueva ────────────────────────────────────────
  // Abre el mismo cuadro de guardado, en modo "nuevo": pide nombre y permite cerrar al paciente.
  const guardarSiniestroNuevo = useCallback(() => {
    if (!isClient) return;
    setGuardarComoNuevo(true);
    setShowGuardarModal(true);
  }, [isClient]);

  // ─── Limpiar factura ──────────────────────────────────────────────────
  const limpiarFactura = useCallback(() => {
    if (!isClient) return;
    setModalConfirm({
      title: 'Limpiar factura',
      message: '¿Estás seguro de que querés limpiar toda la factura?',
      onConfirm: () => {
        setPracticas([]);
        setCirugias([]);
        setLaboratorios([]);
        setMedicamentos([]);
        setDescartables([]);
        setPaciente({
          pacienteId: '',
          nombreCompleto: '',
          dni: '',
          artSeguro: '',
          nroSiniestro: '',
          fechaAtencion: todayISO(),
        });
        setActiveTabEstado('datos');
        setDraftId('');
        setCierre(EMPTY_CIERRE);
        setPacienteCerrado(false);
        localStorage.removeItem('FACTURACION_DRAFT_ID');
        Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
        setModalConfirm(null);
      },
    });
  }, [isClient]);

  const puedeNavegar = Boolean(paciente.nombreCompleto && paciente.dni);
  const estaCerrado = !!(cierre.fkt && cierre.cx && cierre.siniestro);

  const tabs = [
    { key: 'datos', icono: '👤', label: 'Datos Paciente', corto: 'Paciente' },
    { key: 'practicas', icono: '🏥', label: 'Prácticas', corto: 'Prácticas', cuenta: practicas.length },
    { key: 'cirugias', icono: '🩺', label: 'Cirugías', corto: 'Cirugías', cuenta: cirugias.length },
    { key: 'laboratorios', icono: '🧪', label: 'Laboratorios', corto: 'Lab.', cuenta: laboratorios.length },
    { key: 'medicamentos', icono: '💊', label: 'Medicamentos', corto: 'Med.', cuenta: medicamentos.length + descartables.length },
    { key: 'resumen', icono: '📋', label: 'Resumen', corto: 'Resumen' },
  ];

  if (!isClient || loadingStorage || loadingDraft) {
    return (
      <div className={styles.container}>
        <div className={styles.loading}>{loadingDraft ? 'Cargando borrador desde Firebase…' : 'Cargando datos…'}</div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* Modales de alerta */}
      <Modal
        open={!!modalConfirm}
        title={modalConfirm?.title || ''}
        message={modalConfirm?.message || ''}
        onClose={() => setModalConfirm(null)}
        onConfirm={modalConfirm?.onConfirm}
        confirmText="Aceptar"
      />

      {/* Modal Guardar borrador con switch de PACIENTE */}
      <GuardarBorradorModal
        open={showGuardarModal}
        onClose={() => setShowGuardarModal(false)}
        nombreInicial={paciente?.nombreCompleto || ''}
        pacienteCerradoActualmente={pacienteCerrado}
        onConfirm={confirmarGuardar}
        saving={savingGuardar}
        comoNuevo={guardarComoNuevo}
      />

      <OpcionesGuardadoModal datos={opcionesGuardado} onClose={() => setOpcionesGuardado(null)} onIr={irAFactura} />

      {/* Encabezado compacto: accesos, convenio y valores plegables (2026-12-26) */}
      <header className={styles.headerCompacto}>
        <h1 className={styles.srOnly}>Facturación ART</h1>
        <div className={styles.hcFila}>
          <nav className={styles.hcLinks} aria-label="Facturas">
            <Link className={styles.toggleBtn} href="/admin/Facturacion/Facturados?estado=borrador">📝 Borradores</Link>
            <Link className={styles.toggleBtn} href="/admin/Facturacion/Facturados?estado=cerrado">✅ Cerrados</Link>
            <Link className={styles.toggleBtn} href="/admin/Facturacion/Facturados">📦 Todos</Link>
            <Link className={styles.toggleBtnAlt} href="/admin/Facturacion/Nuevo?new=1">➕ Nuevo</Link>
          </nav>

          <div className={styles.hcConvenio}>
            <label htmlFor="facturaConvenio">Convenio</label>
            <select
              id="facturaConvenio"
              value={convenioSel}
              onChange={(e) => cambiarConvenio(e.target.value)}
              disabled={loading}
              className={styles.select}
            >
              {loading ? (
                <option>Cargando convenios…</option>
              ) : (
                Object.keys(convenios).map((k) => (
                  <option key={k} value={k}>
                    {prettyLabel(convenios[k]?.nombre || k)}
                  </option>
                ))
              )}
            </select>
            {valoresConvenio && (
              <button
                type="button"
                className={styles.hcValoresBtn}
                onClick={alternarValores}
                aria-expanded={verValores}
                aria-controls="facturaValores"
              >
                {verValores ? 'Ocultar valores ▴' : 'Ver valores ▾'}
              </button>
            )}
          </div>

          <div className={styles.hcDerecha}>
            <span
              className={`${styles.hcEstado} ${pacienteCerrado ? styles.hcEstadoCerrado : ''}`}
              title={pacienteCerrado ? 'El paciente está cerrado' : 'El paciente está activo'}
            >
              👤 Paciente {pacienteCerrado ? 'cerrado' : 'activo'}
            </span>
            <button type="button" className={styles.btnSecundario} onClick={limpiarFactura}>
              🗑️ Limpiar
            </button>
          </div>
        </div>

        {lockMsg ? <div className={styles.alert}>{lockMsg}</div> : null}

        {valoresConvenio && verValores && (
          <div id="facturaValores">
            <div className={styles.chipsContainer}>
              <span className={`${styles.chip} ${styles.chipGastoRx}`}>
                <b>Gasto Rx</b> <span className={styles.chipValue}>{moneyFmt(chips.gastoRx)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipGalenoRx}`}>
                <b>Galeno Rx</b> <span className={styles.chipValue}>{moneyFmt(chips.galenoRx)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipGtoOperatorio}`}>
                <b>G. Oper.</b> <span className={styles.chipValue}>{moneyFmt(chips.gastoOperatorio)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipGalenoQuir}`}>
                <b>Gal. Quir.</b> <span className={styles.chipValue}>{moneyFmt(chips.galenoQuir)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipPension}`}>
                <b>Pensión</b> <span className={styles.chipValue}>{moneyFmt(chips.diaPension)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipUb}`}>
                <b>U.B.</b> <span className={styles.chipValue}>{moneyFmt(chips.valorUB)}</span>
              </span>
              <span className={`${styles.chip} ${styles.chipOtros}`}>
                <b>Otros</b> <span className={styles.chipValue}>{moneyFmt(chips.otrosGastos)}</span>
              </span>
            </div>
          </div>
        )}
      </header>

      {/* Cartel de duplicados */}
      {existentes.length > 0 && (
        <div className={styles.duplicateAlert}>
          <div className={styles.duplicateHeader}>
            ⚠️ Este paciente ya tiene {existentes.length}{' '}
            {existentes.length === 1 ? 'registro cargado' : 'registros cargados'} con el mismo STRO
          </div>
          <div className={styles.duplicateBody}>
            <p>
              Podés abrir uno para editarlo, o seguir cargando este como{' '}
              <b>uno nuevo e independiente</b> (no se pisa con los anteriores).
            </p>
            <div className={styles.duplicateLinks}>
              {existentes.slice(0, 6).map((ex) => (
                <Link
                  key={ex.id}
                  href={`/admin/Facturacion/Nuevo?draft=${ex.id}`}
                  className={styles.duplicateLink}
                >
                  {ex.estado === 'cerrado' ? '✅' : '📝'} {ex.nombre}
                  {ex.nroSiniestro ? ` · Stro ${ex.nroSiniestro}` : ''}
                  {' · '}
                  {new Date(ex.updatedAt || Date.now()).toLocaleDateString('es-AR')}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Barra fija: paciente, total, guardar, ver e imprimir y pestañas siempre a mano (2026-12-26) */}
      <div className={styles.barraTrabajo}>
        <div className={styles.barraInterior}>
          <div className={styles.barraFila}>
            <div className={styles.barraPaciente}>
              <b>{paciente.nombreCompleto || 'Paciente sin cargar'}</b>
              <span>
                {paciente.dni ? `DNI ${paciente.dni}` : 'Completá nombre y DNI para seguir'}
                {' · '}{totalItems} {totalItems === 1 ? 'ítem' : 'ítems'}
                {' · '}
                <span className={sinCambios ? styles.estadoOk : styles.estadoPend}>
                  {!draftId ? 'Sin guardar' : sinCambios ? 'Guardado' : firmaGuardada !== null ? 'Cambios sin guardar' : 'Borrador abierto'}
                </span>
              </span>
            </div>
            <div className={styles.barraTotal} aria-label="Total de la factura">
              <small>Total</small>
              <b>{moneyFmt(totalesFactura.total)}</b>
            </div>
            <div className={styles.barraAcciones} role="toolbar" aria-label="Acciones de la factura">
              <button type="button" className={styles.btnPrimario} onClick={abrirGuardar} disabled={!puedeNavegar || savingGuardar}>
                💾 Guardar
              </button>
              <button type="button" className={styles.btnSecundario} onClick={verEImprimir} disabled={!puedeNavegar || savingGuardar} title={sinCambios ? 'Ver la factura o imprimirla' : 'Primero guarda lo cargado y después ofrece ver o imprimir'}>
                🖨️ <span className={styles.largo}>Ver e imprimir</span><span className={styles.corto}>Imprimir</span>
              </button>
              {(draftId || existentes.length > 0) && (
                <button type="button" className={styles.btnSecundario} onClick={guardarSiniestroNuevo} disabled={!puedeNavegar || savingGuardar} title="Crea un borrador aparte con lo cargado; el abierto no cambia">
                  ➕ <span className={styles.largo}>Guardar como nuevo</span><span className={styles.corto}>Nuevo</span>
                </button>
              )}
            </div>
          </div>
          <nav className={styles.tabs} aria-label="Secciones de la factura">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={`${styles.tab} ${activeTab === tab.key ? styles.activeTab : ''}`}
                aria-current={activeTab === tab.key ? 'step' : undefined}
                onClick={() => setActiveTab(tab.key)}
                disabled={tab.key !== 'datos' && !puedeNavegar}
              >
                <span aria-hidden="true">{tab.icono}</span>
                <span className={styles.largo}>{tab.label}</span>
                <span className={styles.corto}>{tab.corto}</span>
                {tab.cuenta > 0 && <span className={styles.tabCuenta}>{tab.cuenta}</span>}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className={styles.content} ref={contenidoRef}>
        <AnimatePresence mode="wait">
          {activeTab === 'datos' && (
            <motion.div
              key="datos"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <DatosPaciente
                paciente={paciente}
                setPaciente={setPaciente}
                onSiguiente={() => setActiveTab('practicas')}
                onPacienteSeleccionado={marcarCargaIndependiente}
                onActualizarDatos={actualizarDatosPaciente}
                savingPaciente={savingPaciente}
                draftId={draftId}
              />
            </motion.div>
          )}

          {activeTab === 'practicas' && (
            <motion.div
              key="practicas"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <PracticasModule
                practicasAgregadas={practicas}
                agregarPractica={agregarPractica}
                onAtras={() => setActiveTab('datos')}
                onSiguiente={() => setActiveTab('cirugias')}
              />
            </motion.div>
          )}

          {activeTab === 'cirugias' && (
            <motion.div
              key="cirugias"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <CirugiasModule
                cirugiasAgregadas={cirugias}
                practicasAgregadas={practicas}
                agregarCirugia={agregarCirugia}
                agregarPractica={agregarPractica}
                onAtras={() => setActiveTab('practicas')}
                onSiguiente={() => setActiveTab('laboratorios')}
              />
            </motion.div>
          )}

          {activeTab === 'laboratorios' && (
            <motion.div
              key="laboratorios"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <LaboratoriosModule
                laboratoriosAgregados={laboratorios}
                agregarLaboratorio={agregarLaboratorio}
                onAtras={() => setActiveTab('cirugias')}
                onSiguiente={() => setActiveTab('medicamentos')}
              />
            </motion.div>
          )}

          {activeTab === 'medicamentos' && (
            <motion.div
              key="medicamentos"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <MedicamentosModule
                medicamentosAgregados={medicamentos}
                descartablesAgregados={descartables}
                agregarMedicamento={agregarMedicamento}
                agregarDescartable={agregarDescartable}
                actualizarItem={actualizarItem}
                onAtras={() => setActiveTab('laboratorios')}
                onSiguiente={() => setActiveTab('resumen')}
              />
            </motion.div>
          )}

          {activeTab === 'resumen' && (
            <motion.div
              key="resumen"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <ResumenFactura
                paciente={paciente}
                practicas={practicas}
                cirugias={cirugias}
                laboratorios={laboratorios}
                medicamentos={medicamentos}
                descartables={descartables}
                actualizarCantidad={actualizarCantidad}
                actualizarItem={actualizarItem}
                eliminarItem={eliminarItem}
                limpiarFactura={limpiarFactura}
                onAtras={() => setActiveTab('medicamentos')}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

    </div>
  );
}