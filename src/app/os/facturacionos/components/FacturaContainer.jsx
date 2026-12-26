'use client';
import { getShared } from "@/lib/dbCache";

import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ref, push, set, update, get } from 'firebase/database';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { db } from '@/lib/firebase';

import { useConvenio } from './ConvenioContext';
import { STORAGE_KEYS, getStorageItem, setStorageItem } from '../utils/storage';
import { cerrarPacientePorFactura } from '../utils/siniestroPacienteSync';

import DatosPaciente from './DatosPaciente';
import PracticasModule from './PracticasModule';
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
    .replace(/^_+|_+$/g, '') || 'sin_os';

const normalizeSiniestroKey = (osNombre, nroSiniestro) => {
  const a = normalizeArtKey(osNombre || 'sin_os');
  const n = String(nroSiniestro ?? '').trim().toLowerCase();
  return `${a}__${n || 'sin_siniestro'}`;
};

const prettyLabel = (s) =>
  String(s ?? '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// FIX: nombre amigable del convenio, soporta obraSocial string u objeto
const nombreConvenioLabel = (c) => {
  if (!c) return '';
  const os = c.obraSocial;
  const osLabel =
    typeof os === 'string'
      ? os
      : os?.sigla || os?.descripcion || '';
  return prettyLabel(c.nombreConvenio || osLabel || c.id);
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

function Modal({ open, title, message, inputValue, onClose, onConfirm, confirmText = 'Aceptar', showInput = false }) {
  const [input, setInput] = useState(inputValue || '');
  useEffect(() => {
    if (open && showInput) setInput(inputValue || '');
  }, [open, inputValue, showInput]);

  if (!open) return null;

  const handleConfirm = () => {
    if (showInput) onConfirm(input);
    else onConfirm();
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle}>{title}</h3>
          <button className={styles.modalClose} onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className={styles.modalBody}>
          {message && <p className={styles.modalText}>{message}</p>}
          {showInput && (
            <input
              className={styles.modalInput}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribí el nombre…"
              autoFocus
            />
          )}
        </div>
        <div className={styles.modalActions}>
          <button className={styles.btnSecundario} onClick={onClose}>Cancelar</button>
          <button className={styles.btnPrimario} onClick={handleConfirm}>{confirmText}</button>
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
  const {
    convenios,
    convenioSel,
    convenioData,
    aranceles,
    valoresConvenio: valoresConvenioCtx,   // FIX: usamos el del contexto
    practicasIncluidas,                     // FIX
    cambiarConvenio,
    loading,
  } = useConvenio();

  const searchParams = useSearchParams();
  const router = useRouter();

  const draftFromUrl = searchParams.get('draft') || '';
  const newFromUrl = searchParams.get('new') === '1';

  const [isClient, setIsClient] = useState(false);
  const [loadingStorage, setLoadingStorage] = useState(true);
  const [loadingDraft, setLoadingDraft] = useState(false);

  useEffect(() => setIsClient(true), []);

  const [activeTab, setActiveTabEstado] = useState('datos');
  const contenidoRef = useRef(null);
  // Al cambiar de pestaña con la página bajada, vuelve a la barra de pestañas
  const setActiveTab = useCallback((tab) => {
    setActiveTabEstado(tab);
    const el = contenidoRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, []);
  const [opcionesGuardado, setOpcionesGuardado] = useState(null);
  // Valores del convenio plegados por defecto (se recuerda la elección)
  const [verValores, setVerValores] = useState(() => typeof window !== 'undefined' && localStorage.getItem('facturacionos_ver_valores') === '1');
  const alternarValores = useCallback(() => {
    setVerValores((v) => {
      localStorage.setItem('facturacionos_ver_valores', v ? '0' : '1');
      return !v;
    });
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

  const [modalConfirm, setModalConfirm] = useState(null);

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
  const [modalPrompt, setModalPrompt] = useState(null);

  // FIX: unificamos valoresConvenio con el del contexto (que ya incluye
  // todas las claves de valoresArancelarios + los IDs canónicos).
  const valoresConvenio = useMemo(() => {
    return {
      ...(valoresConvenioCtx || {}),
      // refuerzos por si el contexto no trae algunos alias que usa recalcularPracticaConPrestador
      gastoRx: valoresConvenioCtx?.gastosRx ?? aranceles?.gastosRx ?? 0,
      gastoOperatorio: valoresConvenioCtx?.gastoQuirurgico ?? aranceles?.gastoQuirurgico ?? 0,
      pension: valoresConvenioCtx?.unidadPension ?? aranceles?.unidadPension ?? 0,
      otrosGastos: valoresConvenioCtx?.otrosGastos ?? aranceles?.otrosGastos ?? 0,
      valorUB: valoresConvenioCtx?.unidadNBU ?? aranceles?.unidadNBU ?? 0,
      unidadBioquimica: valoresConvenioCtx?.unidadNBU ?? aranceles?.unidadNBU ?? 0,
    };
  }, [valoresConvenioCtx, aranceles]);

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

  // FIX: chips leen de aranceles (que viene del contexto, ya normalizado)
  const chips = useMemo(() => {
    const gastoRx = safeNum(aranceles?.gastosRx);
    const gastoOperatorio = safeNum(aranceles?.gastoQuirurgico);
    const diaPension = safeNum(aranceles?.unidadPension);
    const otrosGastos = safeNum(aranceles?.otrosGastos);
    const valorUB = safeNum(aranceles?.unidadNBU);
    const gastosTomografia = safeNum(aranceles?.gastosTomografia);
    const gastosBioquimicos = safeNum(aranceles?.gastosBioquimicos);
    return {
      gastoRx,
      gastoOperatorio,
      diaPension,
      otrosGastos,
      valorUB,
      gastosTomografia,
      gastosBioquimicos,
    };
  }, [aranceles]);

  const totalesFactura = useMemo(() => {
    const all = [...practicas, ...cirugias, ...laboratorios, ...medicamentos, ...descartables];
    const honor = all.reduce((acc, it) => acc + (parseNumber(it?.honorarioMedico) || 0), 0);
    const gasto = all.reduce((acc, it) => acc + (parseNumber(it?.gastoSanatorial) || 0), 0);
    return { honor, gasto, total: honor + gasto };
  }, [practicas, cirugias, laboratorios, medicamentos, descartables]);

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

        const nombre = findValue([pacienteData, v], 'nombreCompleto', 'nombre', 'apellido', 'fullName', 'pacienteNombre', 'nombrePaciente');
        const dni = findValue([pacienteData, v], 'dni', 'documento', 'DNI', 'Documento');
        const art = findValue([pacienteData, v], 'artSeguro', 'art', 'seguro', 'artNombre', 'ART');
        const siniestro = findValue([pacienteData, v], 'nroSiniestro', 'siniestro', 'numeroSiniestro', 'NroSiniestro');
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

        if (v?.convenio) {
          const existe = convenios.find((c) => c.id === v.convenio);
          if (existe) cambiarConvenio(v.convenio);
        } else if (v?.convenioNombre) {
          const found = convenios.find(
            (c) => (c.nombreConvenio || c.obraSocial?.sigla) === v.convenioNombre
          );
          if (found) cambiarConvenio(found.id);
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
  }, [draftFromUrl, isClient, convenios, cambiarConvenio]);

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
  }, [paciente, practicas, cirugias, laboratorios, medicamentos, descartables, activeTab, isClient, loadingStorage, draftId]);

  const [existentes, setExistentes] = useState([]);

  const findExisting = useCallback(
    async ({ excludeId } = {}) => {
      const dniDigits = onlyDigits(paciente?.dni);
      const osNombre = paciente?.artSeguro || '';
      const nroSiniestro = paciente?.nroSiniestro || '';
      const key = normalizeSiniestroKey(osNombre, nroSiniestro);

      const tieneSiniestro = String(nroSiniestro).trim() !== '';
      if (!dniDigits && !tieneSiniestro) return [];

      const snap = await getShared("Facturacion");
      if (!snap.exists()) return [];
      const all = snap.val();

      return Object.entries(all)
        .filter(([id]) => id !== 'siniestros' && id !== excludeId)
        .map(([id, v]) => ({ id, ...v }))
        .filter((v) => {
          const vDni = onlyDigits(v?.paciente?.dni || v?.dni || '');
          const vKey =
            v?.siniestroKey ||
            normalizeSiniestroKey(v?.paciente?.artSeguro || v?.artSeguro || '', v?.paciente?.nroSiniestro || v?.nroSiniestro || '');
          const matchDni = dniDigits && vDni && vDni === dniDigits;
          const matchSiniestro = tieneSiniestro && vKey === key;
          return matchDni || matchSiniestro;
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

  const guardarEnRTDB = useCallback(
    async ({ estado, nombre, forceNew = false }) => {
      setLockMsg('');

      // FIX: nombre de convenio robusto (string u objeto en obraSocial)
      const convenioNombre =
        convenioData?.nombreConvenio ||
        (typeof convenioData?.obraSocial === 'string'
          ? convenioData.obraSocial
          : convenioData?.obraSocial?.sigla) ||
        convenioSel;

      const osNombre = paciente?.artSeguro || '';
      const nroSiniestro = paciente?.nroSiniestro || '';
      const siniestroKey = normalizeSiniestroKey(osNombre, nroSiniestro);

      let id = forceNew ? '' : draftId;
      if (!id) {
        const newRef = push(ref(db, 'Facturacion'));
        id = newRef.key;
      }

      const now = Date.now();
      const prevSnap = await get(ref(db, `Facturacion/${id}`));
      const prev = prevSnap.exists() ? prevSnap.val() : null;

      const payload = {
        estado,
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

        totales: {
          honorarios: safeNum(totalesFactura.honor),
          gastos: safeNum(totalesFactura.gasto),
          total: safeNum(totalesFactura.total),
        },

        createdAt: prev?.createdAt ? prev.createdAt : now,
      };

      if (estado === 'cerrado') {
        payload.facturaNro = prev?.facturaNro || `FAC-${new Date().getFullYear()}-${now}`;
        payload.cerradoAt = now;
      }

      await set(ref(db, `Facturacion/${id}`), { id, ...(prev || {}), ...payload });

      await update(ref(db, `Facturacion/siniestros/${siniestroKey}`), {
        status: estado,
        id,
        updatedAt: now,
        dni: paciente?.dni || '',
      });

      await cerrarPacientePorFactura({ id, ...payload }, id);

      if (estado === 'borrador') setDraftId(id);
      if (estado === 'cerrado') setDraftId('');

      return { id, ...payload };
    },
    [paciente, practicas, cirugias, laboratorios, medicamentos, descartables, totalesFactura, convenioSel, convenioData, draftId]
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
        localStorage.removeItem('FACTURACION_DRAFT_ID');
        Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
        setModalConfirm(null);
      },
    });
  }, [isClient]);

  const tieneMdl = medicamentos.length + descartables.length + laboratorios.length > 0;
  const sinCambios = Boolean(draftId) && firmaGuardada !== null && firma === firmaGuardada;

  const irAFactura = useCallback((modo) => {
    const id = opcionesGuardado?.id;
    setOpcionesGuardado(null);
    if (!id) return;
    router.push(`/os/facturacionos/facturadosos/${id}${modo ? `?imprimir=${modo}` : ''}`);
  }, [opcionesGuardado, router]);

  const guardarSiniestro = useCallback(() => {
    if (!isClient) return;
    setModalPrompt({
      title: 'Guardar borrador',
      message: 'Ingresá un nombre para el siniestro:',
      onConfirm: async (nombre) => {
        if (!nombre?.trim()) {
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: 'El nombre no puede estar vacío.',
            onConfirm: () => setModalConfirm(null),
          });
          return;
        }
        try {
          const saved = await guardarEnRTDB({ estado: 'borrador', nombre });
          setModalPrompt(null);
          setMarcarFirma(true);
          setOpcionesGuardado({
            id: saved.id,
            titulo: '✅ Borrador guardado',
            mensaje: `"${nombre}" · OS: ${paciente.artSeguro || 'SIN OS'}`,
            mdl: tieneMdl,
          });
        } catch (e) {
          console.error(e);
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: lockMsg || e?.message || 'Error al guardar el borrador.',
            onConfirm: () => setModalConfirm(null),
          });
        }
      },
    });
  }, [isClient, paciente, guardarEnRTDB, lockMsg, tieneMdl]);

  const guardarSiniestroNuevo = useCallback(() => {
    if (!isClient) return;
    setModalPrompt({
      title: 'Guardar como nuevo',
      message: 'Ingresá un nombre para el nuevo borrador:',
      onConfirm: async (nombre) => {
        if (!nombre?.trim()) {
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: 'El nombre no puede estar vacío.',
            onConfirm: () => setModalConfirm(null),
          });
          return;
        }
        try {
          const saved = await guardarEnRTDB({ estado: 'borrador', nombre, forceNew: true });
          setModalPrompt(null);
          setMarcarFirma(true);
          setOpcionesGuardado({
            id: saved.id,
            titulo: '✅ Borrador nuevo guardado',
            mensaje: `"${nombre}" · OS: ${paciente.artSeguro || 'SIN OS'}`,
            mdl: tieneMdl,
          });
          router.replace(`/os/facturacionos/nuevo?draft=${saved.id}`);
        } catch (e) {
          console.error(e);
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: lockMsg || e?.message || 'Error al guardar el nuevo borrador.',
            onConfirm: () => setModalConfirm(null),
          });
        }
      },
    });
  }, [isClient, paciente, guardarEnRTDB, lockMsg, router, tieneMdl]);

  const cerrarSiniestro = useCallback(() => {
    if (!isClient) return;
    if (!paciente.nombreCompleto || !paciente.dni) {
      setModalConfirm({
        title: 'Datos incompletos',
        message: 'Completá los datos del paciente primero.',
        onConfirm: () => {
          setModalConfirm(null);
          setActiveTab('datos');
        },
      });
      return;
    }
    setModalPrompt({
      title: 'Cerrar y facturar',
      message: 'Ingresá un nombre para el siniestro:',
      onConfirm: async (nombre) => {
        if (!nombre?.trim()) {
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: 'El nombre no puede estar vacío.',
            onConfirm: () => setModalConfirm(null),
          });
          return;
        }
        try {
          const saved = await guardarEnRTDB({ estado: 'cerrado', nombre });
          setModalPrompt(null);
          setModalConfirm({
            title: 'Factura generada',
            message: `Nro: ${saved.facturaNro}\nOS: ${paciente.artSeguro || 'SIN OS'}\nSiniestro: ${paciente.nroSiniestro || '-'}\nID: ${saved.id}`,
            onConfirm: () => {
              setModalConfirm(null);
              limpiarFactura();
              router.replace('/os/facturacionos/nuevo');
            },
          });
        } catch (e) {
          console.error(e);
          setModalPrompt(null);
          setModalConfirm({
            title: 'Error',
            message: lockMsg || e?.message || 'Error al cerrar y generar factura.',
            onConfirm: () => setModalConfirm(null),
          });
        }
      },
    });
  }, [isClient, paciente, guardarEnRTDB, lockMsg, limpiarFactura, router, setActiveTab]);

  const puedeNavegar = Boolean(paciente.nombreCompleto && paciente.dni);
  const hayChips = Boolean(aranceles) && Object.values(chips).some((v) => safeNum(v) > 0);

  // "Ver e imprimir": si lo guardado está al día ofrece imprimir; si hay cambios, primero guarda
  // (después del guardado aparece el mismo cuadro), así nunca se imprime una versión vieja.
  const verEImprimir = () => {
    if (sinCambios) {
      setOpcionesGuardado({ id: draftId, titulo: '🖨️ Ver e imprimir', mensaje: 'El borrador está guardado y al día.', mdl: tieneMdl });
      return;
    }
    guardarSiniestro();
  };

  const tabs = [
    { key: 'datos', icono: '👤', label: 'Datos Paciente', corto: 'Paciente' },
    { key: 'practicas', icono: '🏥', label: 'Prácticas', corto: 'Prácticas', cuenta: practicas.length + cirugias.length },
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
      <Modal
        open={!!modalConfirm}
        title={modalConfirm?.title || ''}
        message={modalConfirm?.message || ''}
        onClose={() => setModalConfirm(null)}
        onConfirm={modalConfirm?.onConfirm}
        confirmText="Aceptar"
      />
      <Modal
        open={!!modalPrompt}
        title={modalPrompt?.title || ''}
        message={modalPrompt?.message || ''}
        showInput
        inputValue={paciente.nombreCompleto || ''}
        onClose={() => setModalPrompt(null)}
        onConfirm={modalPrompt?.onConfirm}
        confirmText="Guardar"
      />

      <OpcionesGuardadoModal datos={opcionesGuardado} onClose={() => setOpcionesGuardado(null)} onIr={irAFactura} />

      {/* Encabezado compacto: accesos, convenio y valores plegables (2026-12-26) */}
      <header className={styles.headerCompacto}>
        <h1 className={styles.srOnly}>Facturación Obras Sociales</h1>
        <div className={styles.hcFila}>
          <nav className={styles.hcLinks} aria-label="Facturas">
            <Link className={styles.toggleBtn} href="/os/facturacionos/facturadosos?estado=borrador">📝 Borradores</Link>
            <Link className={styles.toggleBtn} href="/os/facturacionos/facturadosos?estado=cerrado">✅ Cerrados</Link>
            <Link className={styles.toggleBtn} href="/os/facturacionos/facturadosos">📦 Todos</Link>
            <Link className={styles.toggleBtnAlt} href="/os/facturacionos/nuevo?new=1">➕ Nuevo</Link>
          </nav>

          <div className={styles.hcConvenio}>
            <label htmlFor="facturaConvenioOS">Convenio</label>
            <select
              id="facturaConvenioOS"
              value={convenioSel || ''}
              onChange={(e) => cambiarConvenio(e.target.value)}
              disabled={loading}
              className={styles.select}
            >
              {loading ? (
                <option>Cargando convenios…</option>
              ) : convenios.length === 0 ? (
                <option value="">Sin convenios cargados</option>
              ) : (
                convenios.map((c) => (
                  <option key={c.id} value={c.id}>
                    {nombreConvenioLabel(c)}
                  </option>
                ))
              )}
            </select>
            {hayChips && (
              <button
                type="button"
                className={styles.hcValoresBtn}
                onClick={alternarValores}
                aria-expanded={verValores}
                aria-controls="facturaValoresOS"
              >
                {verValores ? 'Ocultar valores ▴' : 'Ver valores ▾'}
              </button>
            )}
          </div>

          <div className={styles.hcDerecha}>
            <button type="button" className={styles.btnSecundario} onClick={limpiarFactura}>
              🗑️ Limpiar
            </button>
            <button
              type="button"
              className={styles.btnCerrarFactura}
              onClick={cerrarSiniestro}
              disabled={!puedeNavegar}
              title={!puedeNavegar ? 'Completá nombre y DNI para cerrar el siniestro' : 'Cierra el siniestro y genera la factura'}
            >
              ✅ Cerrar siniestro
            </button>
          </div>
        </div>

        {lockMsg ? <div className={styles.alert}>{lockMsg}</div> : null}

        {hayChips && verValores && (
          <div id="facturaValoresOS">
            <div className={styles.chipsContainer}>
              <span className={styles.chipsTitle}>Gastos del convenio:</span>

              <span className={`${styles.chip} ${styles.chipGastoRx}`}>
                <b>Gasto Rx</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.gastoRx)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipGtoOperatorio}`}>
                <b>G. Quirúrgico</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.gastoOperatorio)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipPension}`}>
                <b>Pensión</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.diaPension)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipUb}`}>
                <b>U.B.</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.valorUB)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipOtros}`}>
                <b>Bioq.</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.gastosBioquimicos)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipOtros}`}>
                <b>TAC</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.gastosTomografia)}</span>
              </span>

              <span className={`${styles.chip} ${styles.chipOtros}`}>
                <b>Otros</b>{' '}
                <span className={styles.chipValue}>{moneyFmt(chips.otrosGastos)}</span>
              </span>
            </div>
          </div>
        )}
      </header>

      {existentes.length > 0 && (
        <div className={styles.duplicateAlert}>
          <div className={styles.duplicateHeader}>
            ⚠️ Este paciente ya tiene {existentes.length}{' '}
            {existentes.length === 1 ? 'registro cargado' : 'registros cargados'}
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
                  href={`/os/facturacionos/nuevo?draft=${ex.id}`}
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

      {/* Barra de trabajo: paciente, total, guardar, ver e imprimir y pestañas (2026-12-26) */}
      <div className={styles.barraTrabajo} ref={contenidoRef}>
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
              <button type="button" className={styles.btnPrimario} onClick={guardarSiniestro} disabled={!puedeNavegar}>
                💾 Guardar
              </button>
              <button type="button" className={styles.btnSecundario} onClick={verEImprimir} disabled={!puedeNavegar} title={sinCambios ? 'Ver la factura o imprimirla' : 'Primero guarda lo cargado y después ofrece ver o imprimir'}>
                🖨️ <span className={styles.largo}>Ver e imprimir</span><span className={styles.corto}>Imprimir</span>
              </button>
              {(draftId || existentes.length > 0) && (
                <button type="button" className={styles.btnSecundario} onClick={guardarSiniestroNuevo} disabled={!puedeNavegar} title="Crea un borrador aparte con lo cargado; el abierto no cambia">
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

      <div className={styles.content}>
        <AnimatePresence mode="wait">
          {activeTab === 'datos' && (
            <motion.div key="datos" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
              <DatosPaciente
                paciente={paciente}
                setPaciente={setPaciente}
                onSiguiente={() => setActiveTab('practicas')}
                onPacienteSeleccionado={marcarCargaIndependiente}
              />
            </motion.div>
          )}

          {activeTab === 'practicas' && (
            <motion.div key="practicas" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
              <PracticasModule
                practicasAgregadas={practicas}
                agregarPractica={agregarPractica}
                onAtras={() => setActiveTab('datos')}
                onSiguiente={() => setActiveTab('laboratorios')}
              />
            </motion.div>
          )}

          {activeTab === 'laboratorios' && (
            <motion.div key="laboratorios" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
              <LaboratoriosModule
                laboratoriosAgregados={laboratorios}
                agregarLaboratorio={agregarLaboratorio}
                onAtras={() => setActiveTab('practicas')}
                onSiguiente={() => setActiveTab('medicamentos')}
              />
            </motion.div>
          )}

          {activeTab === 'medicamentos' && (
            <motion.div key="medicamentos" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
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
            <motion.div key="resumen" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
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