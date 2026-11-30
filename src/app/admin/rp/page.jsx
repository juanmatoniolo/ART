'use client';
import { getShared, onSharedValue } from "@/lib/dbCache";
import { notify } from "@/lib/notify";

import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { ref, set, get, remove, onValue } from 'firebase/database';
import { db } from '@/lib/firebase';
import useDoctors from '@/app/admin/medicos/hooks/useDoctors';
import { useDebounce } from '@/hooks/useDebounce';
import Fuse from 'fuse.js';
import {
    money,
    calcularPractica,
    obtenerHonorariosAoter,
} from '../Facturacion/utils/calculos';

import styles from './page.module.css';
import {
    fmtDate,
    sanitizeForFirebase,
    extraerValoresConvenio,
    tipoCostoPorOrigen,
    getSubCodigoInfo,
    buildPrintHtml,
    getFirmasDeRps,
    getTodasLasFirmas,
} from './helpers';
import { getFirmaCargada, getErrorFirmas, loadFirmas } from '@/lib/firmas';
import { SaveAtajoModal, AtajosModal } from './AtajosModal';
import { CartSection } from './CartSection';
import Estadisticas from './Estadisticas.jsx';

// =====================================================================
//  HELPERS LOCALES
// =====================================================================
const todayISO = () => new Date().toISOString().split('T')[0];
const makeId = (p = 'rp') =>
    `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const normCodeStr = (c) => String(c ?? '').replace(/\D/g, '');

const parseCantidad = (v) => {
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
};

const truncarNombreInsumo = (nombre) => {
    const limpio = String(nombre ?? '').replace(/_/g, ' ');
    return limpio.length > 15 ? `${limpio.slice(0, 15)}...` : limpio;
};

const INSUMOS_PRACTICAS_CODES = ['430201', '130110'];
const esPracticaConInsumos = (codigo) => {
    const n = normCodeStr(codigo);
    return INSUMOS_PRACTICAS_CODES.includes(n);
};

// =====================================================================
//  PERSISTENCIA — localStorage
// =====================================================================
const STORAGE_KEYS = {
    draft: 'rp_draft_v1',
    carrito: 'rp_carrito_v1',
};

const initialPaciente = () => ({
    pacienteId: '', nombreCompleto: '', dni: '', artSeguro: '', nroSiniestro: '',
});
const initialMedico = () => ({
    id: '', nombre: '', apellido: '', matricula: '', especialidad: '',
});
const newRp = () => ({
    id: makeId(),
    tipoDoc: 'RP',
    esLab: false,
    esLibre: false, // "Escribir libre": no exige códigos del nomenclador
    impreso: false,
    paciente: initialPaciente(),
    medico: initialMedico(),
    practicas: [],
    estudiosLab: [],
    solicitaManual: '',
    diagnostico: '',
    fecha: todayISO(),
});

// Ítem escrito a mano. origen 'libre': nunca se busca en los nomencladores,
// aunque el código interno coincida con uno nacional.
const LIBRE_VACIO = { codigo: '', descripcion: '' };
const itemLibre = (draft, prefijo) => ({
    id: makeId(prefijo),
    codigo: draft.codigo.trim(),
    descripcion: draft.descripcion.trim(),
    origen: 'libre',
});
/** Agrega a la RP lo escrito a mano (práctica o laboratorio según el tipo). */
const conItemLibre = (rp, draft) => {
    if (!draft.descripcion.trim()) return rp;
    if (rp.esLab) {
        return {
            ...rp,
            estudiosLab: [...rp.estudiosLab, { ...itemLibre(draft, 'lab'), unidadBioquimica: 0 }],
        };
    }
    return {
        ...rp,
        practicas: [
            ...rp.practicas,
            {
                ...itemLibre(draft, 'prac'),
                complejidad: 0, capitulo: '', capituloNombre: '', region_nombre: '',
                insumos: [],
                costo: { honorarioMedico: 0, gastoSanatorial: 0, total: 0, formula: '' },
            },
        ],
    };
};

const hydrateRp = (raw) => {
    const base = newRp();
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base,
        ...raw,
        esLab: !!raw.esLab,
        esLibre: !!raw.esLibre,
        impreso: !!raw.impreso,
        paciente: { ...initialPaciente(), ...(raw.paciente || {}) },
        medico: { ...initialMedico(), ...(raw.medico || {}) },
        practicas: Array.isArray(raw.practicas) ? raw.practicas : [],
        estudiosLab: Array.isArray(raw.estudiosLab) ? raw.estudiosLab : [],
        solicitaManual: raw.solicitaManual || '',
        diagnostico: raw.diagnostico || '',
        fecha: raw.fecha || base.fecha,
    };
};

// =====================================================================
//  SUBCOMPONENTES (pickers, búsqueda, filas)
// =====================================================================
function PacientePicker({ paciente, setPaciente, pacientes, loading, onFocusLoad }) {
    const [q, setQ] = useState('');
    const [open, setOpen] = useState(false);
    const boxRef = useRef(null);

    useEffect(() => {
        const onClick = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    const results = useMemo(() => {
        if (!q.trim()) return [];
        const t = q.toLowerCase();
        return pacientes
            .filter((p) => {
                const n = `${p.trabajador?.apellido || ''} ${p.trabajador?.nombre || ''}`.toLowerCase();
                const d = p.trabajador?.dni || '';
                return n.includes(t) || d.includes(t);
            })
            .slice(0, 8);
    }, [q, pacientes]);

    const select = (p) => {
        const t = p.trabajador || {};
        const art = p.ART || {};
        setPaciente({
            pacienteId: p.id,
            nombreCompleto: `${t.apellido || ''} ${t.nombre || ''}`.trim(),
            dni: t.dni || '',
            artSeguro: art.nombre || '',
            nroSiniestro: art.nroSiniestro || '',
        });
        setQ('');
        setOpen(false);
    };

    if (paciente.nombreCompleto) {
        return (
            <div className={styles.selectedCard}>
                <div>
                    <strong>👤 {paciente.nombreCompleto}</strong>
                    <div className={styles.meta}>DNI: {paciente.dni || '—'}</div>
                    {paciente.artSeguro && <div className={styles.meta}>ART: {paciente.artSeguro}</div>}
                </div>
                <button className={styles.btnGhost} onClick={() => setPaciente(initialPaciente())}>
                    Cambiar
                </button>
            </div>
        );
    }

    return (
        <div className={styles.picker} ref={boxRef}>
            <input
                className={styles.input}
                placeholder="Buscar paciente por nombre o DNI…"
                value={q}
                onChange={(e) => { setQ(e.target.value); setOpen(true); }}
                onFocus={() => { setOpen(true); onFocusLoad?.(); }}
            />
            {loading && <span className={styles.loadingInline}>cargando…</span>}
            {open && q.trim() && (
                <div className={styles.dropdown}>
                    {results.length === 0 ? (
                        <div className={styles.empty}>Sin resultados</div>
                    ) : (
                        results.map((p) => {
                            const t = p.trabajador || {};
                            return (
                                <div key={p.id} className={styles.dropdownItem} onClick={() => select(p)}>
                                    <strong>{t.apellido} {t.nombre}</strong>
                                    <span className={styles.meta}>
                                        {' · '}{t.dni}{p.ART?.nombre ? ` · ${p.ART.nombre}` : ''}
                                    </span>
                                </div>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}

function MedicoPicker({ medico, setMedico, doctors }) {
    const [q, setQ] = useState('');
    const [open, setOpen] = useState(false);
    const boxRef = useRef(null);

    useEffect(() => {
        const onClick = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    const results = useMemo(() => {
        const t = q.toLowerCase().trim();
        const base = t
            ? doctors.filter((d) =>
                `${d.apellido || ''} ${d.nombre || ''} ${d.matricula || ''}`
                    .toLowerCase().includes(t)
            )
            : doctors;
        return base.slice(0, 10);
    }, [q, doctors]);

    const select = (d) => {
        setMedico({
            id: d.id,
            nombre: d.nombre || '',
            apellido: d.apellido || '',
            matricula: d.matricula || '',
            especialidad: d.especialidad || '',
        });
        setQ('');
        setOpen(false);
    };

    if (medico.id) {
        return (
            <div className={styles.selectedCard}>
                <div>
                    <strong>🩺 Dr/a. {medico.apellido}, {medico.nombre}</strong>
                    {medico.matricula && <div className={styles.meta}>MP: {medico.matricula}</div>}
                    {medico.especialidad && <div className={styles.meta}>{medico.especialidad}</div>}
                </div>
                <button className={styles.btnGhost} onClick={() => setMedico(initialMedico())}>
                    Cambiar
                </button>
            </div>
        );
    }

    return (
        <div className={styles.picker} ref={boxRef}>
            <input
                className={styles.input}
                placeholder="Buscar médico por nombre o matrícula…"
                value={q}
                onChange={(e) => { setQ(e.target.value); setOpen(true); }}
                onFocus={() => setOpen(true)}
            />
            {open && results.length > 0 && (
                <div className={styles.dropdown}>
                    {results.map((d) => (
                        <div key={d.id} className={styles.dropdownItem} onClick={() => select(d)}>
                            <strong>{d.apellido}, {d.nombre}</strong>
                            {d.matricula && <span className={styles.meta}> · MP {d.matricula}</span>}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function PracticaSearch({ onAdd, nacional, aoter, loading }) {
    const [q, setQ] = useState('');
    const debounced = useDebounce(q, 250);

    const fuseNac = useMemo(
        () => nacional.length ? new Fuse(nacional, {
            keys: ['codigo', 'descripcion'],
            threshold: 0.3, ignoreLocation: true, minMatchCharLength: 2,
        }) : null,
        [nacional]
    );
    const fuseAot = useMemo(
        () => aoter.length ? new Fuse(aoter, {
            keys: ['codigo', 'descripcion', 'region_nombre', 'region'],
            threshold: 0.3, ignoreLocation: true, minMatchCharLength: 2,
        }) : null,
        [aoter]
    );

    const results = useMemo(() => {
        if (!debounced.trim()) return [];
        const out = [];
        if (fuseNac) fuseNac.search(debounced).slice(0, 15).forEach((r) =>
            out.push({ ...r.item, origen: 'nacional' })
        );
        if (fuseAot) fuseAot.search(debounced).slice(0, 10).forEach((r) =>
            out.push({ ...r.item, origen: 'aoter' })
        );
        return out;
    }, [debounced, fuseNac, fuseAot]);

    return (
        <div className={styles.searchBlock}>
            <input
                className={styles.input}
                placeholder="Buscar práctica por código o descripción (nacional o AOTER)…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                disabled={loading}
            />
            {results.length > 0 && (
                <div className={styles.resultsList}>
                    {results.map((r, i) => {
                        const sub = getSubCodigoInfo(r.codigo);
                        return (
                            <div
                                key={`${r.origen}-${r.codigo}-${i}`}
                                className={styles.resultItem}
                                onClick={() => { onAdd(r); setQ(''); }}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        onAdd(r); setQ('');
                                    }
                                }}
                            >
                                <div className={styles.resultMain}>
                                    <strong>{r.codigo}</strong> — {r.descripcion}
                                    <div className={styles.meta}>
                                        {r.origen === 'aoter'
                                            ? `${r.region_nombre || r.region} · Comp. ${r.complejidad}`
                                            : `${r.capitulo} · ${r.capituloNombre}`}
                                    </div>
                                    {sub && (
                                        <div className={styles.codeSub}>↳ {sub}</div>
                                    )}
                                </div>
                                <button
                                    className={styles.btnAdd}
                                    onClick={(e) => { e.stopPropagation(); onAdd(r); setQ(''); }}
                                    tabIndex={-1}
                                >
                                    + Agregar
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

function LabSearch({ onAdd, nomenclador, loading }) {
    const [q, setQ] = useState('');
    const debounced = useDebounce(q, 250);

    const fuse = useMemo(
        () => nomenclador.length ? new Fuse(nomenclador, {
            keys: ['codigo', 'descripcion'],
            threshold: 0.3, ignoreLocation: true, minMatchCharLength: 2,
        }) : null,
        [nomenclador]
    );

    const results = useMemo(() => {
        if (!debounced.trim() || !fuse) return [];
        return fuse.search(debounced).slice(0, 15).map((r) => r.item);
    }, [debounced, fuse]);

    return (
        <div className={styles.searchBlock}>
            <input
                className={styles.input}
                placeholder="Buscar estudio de laboratorio por código o descripción…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                disabled={loading}
            />
            {results.length > 0 && (
                <div className={styles.resultsList}>
                    {results.map((r, i) => (
                        <div
                            key={`${r.codigo}-${i}`}
                            className={styles.resultItem}
                            onClick={() => { onAdd(r); setQ(''); }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onAdd(r); setQ('');
                                }
                            }}
                        >
                            <div className={styles.resultMain}>
                                <strong>{r.codigo}</strong> — {r.descripcion}
                                {r.unidadBioquimica > 0 && (
                                    <div className={styles.meta}>UB: {r.unidadBioquimica}</div>
                                )}
                            </div>
                            <button
                                className={styles.btnAdd}
                                onClick={(e) => { e.stopPropagation(); onAdd(r); setQ(''); }}
                                tabIndex={-1}
                            >
                                + Agregar
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function InsumoPicker({ onAdd, insumos, loading }) {
    const [q, setQ] = useState('');
    const debounced = useDebounce(q, 250);

    const fuse = useMemo(() => {
        if (!insumos.length) return null;
        return new Fuse(insumos, {
            keys: ['nombre'],
            threshold: 0.35,
            ignoreLocation: true,
            minMatchCharLength: 2,
        });
    }, [insumos]);

    const results = useMemo(() => {
        if (!debounced.trim() || !fuse) return [];
        return fuse.search(debounced).slice(0, 15).map((r) => r.item);
    }, [debounced, fuse]);

    return (
        <div className={styles.searchBlock}>
            <input
                className={styles.input}
                placeholder="Buscar medicamento o descartable…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                disabled={loading}
            />
            {results.length > 0 && (
                <div className={styles.resultsList}>
                    {results.map((r, i) => (
                        <div
                            key={`${r.id}-${i}`}
                            className={styles.resultItem}
                            onClick={() => { onAdd(r); setQ(''); }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onAdd(r); setQ('');
                                }
                            }}
                        >
                            <div className={styles.resultMain}>
                                <strong>{r.nombre}</strong>
                                <div className={styles.meta}>
                                    {r.tipo === 'medicamento' ? '💊 Medicamento' : '🧷 Descartable'}
                                    {' · '}{r.presentacion}
                                    {' · '}{money(r.precioFacturacion)}
                                </div>
                            </div>
                            <button
                                className={styles.btnAdd}
                                onClick={(e) => { e.stopPropagation(); onAdd(r); setQ(''); }}
                                tabIndex={-1}
                            >
                                + Agregar
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function InsumoChips({ insumos }) {
    if (!insumos || insumos.length === 0) return null;
    return (
        <div className={styles.insumosChipsRow}>
            {insumos.map((ins) => {
                const cant = parseCantidad(ins.cantidad);
                const cantTxt = Number.isInteger(cant)
                    ? cant
                    : cant.toLocaleString('es-AR', { maximumFractionDigits: 3 });
                const nombreLimpio = String(ins.nombre ?? '').replace(/_/g, ' ');
                const nombreMostrar = truncarNombreInsumo(ins.nombre);
                return (
                    <span
                        key={ins.id}
                        className={styles.insumoChip}
                        title={`${nombreLimpio} — ${money(ins.precioFacturacion)} c/u × ${cantTxt}`}
                    >
                        <span>{nombreMostrar}</span>
                        <span className={styles.insumoChipQty}>× {cantTxt}</span>
                    </span>
                );
            })}
        </div>
    );
}

function PracticaRow({
    item,
    onRemove,
    showCost,
    hayAoter,
    insumosCatalogo = [],
    loadingInsumos = false,
    onAddInsumo,
    onRemoveInsumo,
    onChangeInsumoCantidad,
}) {
    const tipo = tipoCostoPorOrigen(item.origen, hayAoter);
    const esLibre = item.origen === 'libre';
    const sub = esLibre ? null : getSubCodigoInfo(item.codigo);
    const desg = item.costo?.desglose || {};
    const permiteInsumos = !esLibre && esPracticaConInsumos(item.codigo);
    const [showInsumoPicker, setShowInsumoPicker] = useState(false);

    const badge =
        desg.honorarioOrigen === 'aoter' && desg.gastoOrigen === 'nacional'
            ? ' · Hon AOTER + Gto NN'
            : desg.honorarioOrigen === 'aoter'
            ? ' · Hon AOTER'
            : null;

    const totalInsumos = (item.insumos || []).reduce(
        (a, x) =>
            a +
            (Number(x.precioFacturacion) || 0) * parseCantidad(x.cantidad),
        0
    );

    return (
        <div className={styles.practicaRow}>
            <div className={styles.practicaMain}>
                {item.codigo && <><strong>{item.codigo}</strong> — </>}{item.descripcion}
                <div className={styles.meta}>
                    {esLibre
                        ? 'Escrito a mano · sin valor de nomenclador'
                        : item.origen === 'aoter'
                        ? `AOTER · Comp. ${item.complejidad}`
                        : item.capituloNombre}
                    {tipo ? ` · ${tipo}` : ''}
                    {badge || ''}
                </div>
                {sub && <div className={styles.codeSub}>↳ {sub}</div>}

                <InsumoChips insumos={item.insumos} />

                {permiteInsumos && (
                    <div className={styles.insumosBlock}>
                        <div className={styles.insumosHeader}>
                            <span>💉 Insumos / medicación (gasto clínico)</span>
                            <button
                                type="button"
                                onClick={() => setShowInsumoPicker((v) => !v)}
                            >
                                {showInsumoPicker ? '✕ Cerrar' : '➕ Agregar insumo'}
                            </button>
                        </div>

                        {showInsumoPicker && (
                            <InsumoPicker
                                insumos={insumosCatalogo}
                                loading={loadingInsumos}
                                onAdd={(ins) => onAddInsumo?.(item.id, ins)}
                            />
                        )}

                        {(item.insumos || []).length > 0 && (
                            <div className={styles.insumosList}>
                                {item.insumos.map((ins) => {
                                    const cant = parseCantidad(ins.cantidad);
                                    const subtotal =
                                        (Number(ins.precioFacturacion) || 0) * cant;
                                    return (
                                        <div key={ins.id} className={styles.insumoItem}>
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <strong>{ins.nombre}</strong>
                                                <div className={styles.meta}>
                                                    {ins.presentacion}
                                                    {' · '}
                                                    {money(ins.precioFacturacion)} c/u
                                                </div>
                                            </div>

                                            <div className={styles.insumoActions}>
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    className={styles.insumoQty}
                                                    value={ins.cantidad ?? ''}
                                                    onChange={(e) =>
                                                        onChangeInsumoCantidad?.(
                                                            item.id,
                                                            ins.id,
                                                            e.target.value
                                                        )
                                                    }
                                                    onFocus={(e) => e.target.select()}
                                                    title="Cantidad (acepta decimales: 0.3)"
                                                />
                                                <span className={styles.insumoQtyHint}>u.</span>

                                                <span className={styles.insumoSubtotal}>
                                                    {money(subtotal)}
                                                </span>

                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        onRemoveInsumo?.(item.id, ins.id)
                                                    }
                                                    title="Quitar"
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                                <div className={styles.insumosTotal}>
                                    Subtotal insumos: {money(totalInsumos)}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {showCost && (
                <div className={styles.costo}>
                    <div>Hon: {money(item.costo?.honorarioMedico ?? 0)}</div>
                    <div>Gto: {money(item.costo?.gastoSanatorial ?? 0)}</div>
                    <div><strong>{money(item.costo?.total ?? 0)}</strong></div>
                </div>
            )}
            <button className={styles.btnRemove} onClick={() => onRemove(item.id)} title="Quitar">
                ✕
            </button>
        </div>
    );
}

// Carga a mano de un estudio o práctica (código interno opcional)
function LibreForm({ draft, setDraft, onAdd }) {
    const puede = draft.descripcion.trim() !== '';
    const onEnter = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (puede) onAdd();
    };
    return (
        <div className={styles.libreForm}>
            <input
                type="text"
                className={`${styles.input} ${styles.libreCodigo}`}
                placeholder="Código interno (opcional)"
                aria-label="Código interno (opcional)"
                value={draft.codigo}
                maxLength={20}
                onChange={(e) => setDraft((d) => ({ ...d, codigo: e.target.value }))}
                onKeyDown={onEnter}
            />
            <input
                type="text"
                className={`${styles.input} ${styles.libreDescripcion}`}
                placeholder="Escribí el estudio o la práctica…"
                aria-label="Estudio o práctica"
                value={draft.descripcion}
                onChange={(e) => setDraft((d) => ({ ...d, descripcion: e.target.value }))}
                onKeyDown={onEnter}
            />
            <button type="button" className={styles.btnGhost} onClick={onAdd} disabled={!puede}>
                ➕ Agregar
            </button>
        </div>
    );
}

function LabRow({ item, onRemove }) {
    return (
        <div className={styles.practicaRow}>
            <div className={styles.practicaMain}>
                {item.codigo && <><strong>{item.codigo}</strong> — </>}{item.descripcion}
                {item.origen === 'libre' && <div className={styles.meta}>Escrito a mano</div>}
                {item.unidadBioquimica > 0 && (
                    <div className={styles.meta}>UB: {item.unidadBioquimica}</div>
                )}
            </div>
            <button className={styles.btnRemove} onClick={() => onRemove(item.id)} title="Quitar">
                ✕
            </button>
        </div>
    );
}

// =====================================================================
//  MAIN
// =====================================================================
export default function RPPage() {
    const [isClient, setIsClient] = useState(false);
    useEffect(() => setIsClient(true), []);

    const [activeTab, setActiveTab] = useState('nueva');

    const [convenios, setConvenios] = useState({});
    const [convenioSel, setConvenioSel] = useState('');
    const valoresConvenio = useMemo(
        () => extraerValoresConvenio(convenios[convenioSel]),
        [convenios, convenioSel]
    );

    const [pacientes, setPacientes] = useState([]);
    const [loadingPacientes, setLoadingPacientes] = useState(false);

    const [nacional, setNacional] = useState([]);
    const [aoter, setAoter] = useState([]);
    const [nacionalBioq, setNacionalBioq] = useState([]);
    const [loadingNomen, setLoadingNomen] = useState(true);
    const [loadingBioq, setLoadingBioq] = useState(true);

    const [insumosCatalogo, setInsumosCatalogo] = useState([]);
    const [loadingInsumos, setLoadingInsumos] = useState(true);

    const { doctors } = useDoctors();

    const [rp, setRp] = useState(newRp);
    const [libreDraft, setLibreDraft] = useState(LIBRE_VACIO);
    const [carrito, setCarrito] = useState([]);
    const [historial, setHistorial] = useState([]);
    const [saving, setSaving] = useState(false);
    const [selectedIds, setSelectedIds] = useState(() => new Set());

    const [atajos, setAtajos] = useState([]);
    const [saveAtajoOpen, setSaveAtajoOpen] = useState(false);
    const [atajosOpen, setAtajosOpen] = useState(false);

    const restoredRef = useRef(false);

    // ============================================================
    //  RESTAURAR
    // ============================================================
    useEffect(() => {
        if (!isClient || restoredRef.current) return;
        restoredRef.current = true;

        try {
            const rawDraft = localStorage.getItem(STORAGE_KEYS.draft);
            if (rawDraft) {
                const parsed = JSON.parse(rawDraft);
                setRp(hydrateRp(parsed));
            }
        } catch (e) { console.warn('No se pudo restaurar el borrador:', e); }

        try {
            const rawCart = localStorage.getItem(STORAGE_KEYS.carrito);
            if (rawCart) {
                const parsed = JSON.parse(rawCart);
                if (Array.isArray(parsed)) {
                    setCarrito(parsed.map((r) => hydrateRp(r)));
                }
            }
        } catch (e) { console.warn('No se pudo restaurar el carrito:', e); }
    }, [isClient]);

    // ============================================================
    //  PERSISTIR
    // ============================================================
    useEffect(() => {
        if (!isClient || !restoredRef.current) return;
        try { localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(rp)); }
        catch (e) { console.warn('No se pudo guardar el borrador:', e); }
    }, [rp, isClient]);

    useEffect(() => {
        if (!isClient || !restoredRef.current) return;
        try { localStorage.setItem(STORAGE_KEYS.carrito, JSON.stringify(carrito)); }
        catch (e) { console.warn('No se pudo guardar el carrito:', e); }
    }, [carrito, isClient]);

    // ============ Cargas ============
    useEffect(() => {
        if (!isClient) return;
        (async () => {
            try {
                const [convSnap, rpSnap, atajosSnap] = await Promise.all([
                    get(ref(db, 'convenios')),
                    getShared("rp"),
                    get(ref(db, 'rp/atajos')),
                ]);
                const conv = convSnap.exists() ? convSnap.val() : {};
                setConvenios(conv);

                const keys = Object.keys(conv);
                let elegir = '';
                if (keys.length > 0) {
                    let stored = null;
                    try { stored = localStorage.getItem('convenioActivo'); } catch {}

                    if (stored && conv[stored]) {
                        elegir = stored;
                    } else {
                        const sorted = [...keys].sort((a, b) => {
                            const aT = Number(conv[a]?.createdAt ?? conv[a]?.creado ?? conv[a]?.fecha ?? conv[a]?.updatedAt ?? 0);
                            const bT = Number(conv[b]?.createdAt ?? conv[b]?.creado ?? conv[b]?.fecha ?? conv[b]?.updatedAt ?? 0);
                            return bT - aT;
                        });
                        elegir = sorted[0];
                    }
                }
                setConvenioSel(elegir);
                try { if (elegir) localStorage.setItem('convenioActivo', elegir); } catch {}

                if (rpSnap.exists()) {
                    const h = rpSnap.val();
                    const list = Object.entries(h)
                        .filter(([id]) => id !== 'atajos')
                        .map(([id, v]) => ({ id, ...v }))
                        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
                    setHistorial(list);
                }

                if (atajosSnap.exists()) {
                    const a = atajosSnap.val();
                    const list = Object.entries(a).map(([id, v]) => ({ id, ...v }));
                    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
                    setAtajos(list);
                }
            } catch (e) { console.error('Error cargando:', e); }
        })();
    }, [isClient]);

    // Catálogo de insumos (live)
    useEffect(() => {
        if (!isClient) return;

        const unsub = onSharedValue("medydescartables", (snap) => {
            if (!snap.exists()) {
                setInsumosCatalogo([]);
                setLoadingInsumos(false);
                return;
            }
            const data = snap.val();
            const lista = [];

            if (data.medicamentos) {
                Object.entries(data.medicamentos).forEach(([key, d]) => {
                    if (d.activo === false) return;
                    lista.push({
                        id: `medicamento|${key}`,
                        key,
                        categoria: 'medicamentos',
                        tipo: 'medicamento',
                        nombre: d.nombre || key.replace(/_/g, ' '),
                        presentacion: d.presentacion || 'unidad',
                        precioFacturacion: Number(d.precioFacturacion) || 0,
                    });
                });
            }
            if (data.descartables) {
                Object.entries(data.descartables).forEach(([key, d]) => {
                    if (d.activo === false) return;
                    lista.push({
                        id: `descartable|${key}`,
                        key,
                        categoria: 'descartables',
                        tipo: 'descartable',
                        nombre: d.nombre || key.replace(/_/g, ' '),
                        presentacion: d.presentacion || 'unidad',
                        precioFacturacion: Number(d.precioFacturacion) || 0,
                    });
                });
            }
            lista.sort((a, b) => a.nombre.localeCompare(b.nombre));
            setInsumosCatalogo(lista);
            setLoadingInsumos(false);
        });
        return () => unsub();
    }, [isClient]);

    const loadPacientes = useCallback(async () => {
        if (pacientes.length || loadingPacientes) return;
        setLoadingPacientes(true);
        try {
            const snap = await getShared("pacientes");
            if (snap.exists()) {
                const data = snap.val();
                const list = Object.entries(data).map(([id, v]) => ({ id, ...v }));
                list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
                setPacientes(list);
            }
        } catch (e) { console.error(e); }
        finally { setLoadingPacientes(false); }
    }, [pacientes.length, loadingPacientes]);

    useEffect(() => {
        let alive = true;
        Promise.all([
            fetch('/archivos/NomecladorNacional.json').then((r) => r.json()),
            fetch('/archivos/Nomeclador_AOTER.json').then((r) => r.json()),
        ])
            .then(([nacJson, aotJson]) => {
                if (!alive) return;
                const counts = new Map();
                const nacFlat = [];
                if (Array.isArray(nacJson)) {
                    nacJson.forEach((cap) => {
                        (cap.practicas || []).forEach((p) => {
                            const capStr = String(cap.capitulo ?? '').trim();
                            const cod = String(p.codigo ?? '').trim();
                            const base = `${capStr}|${cod}`;
                            const n = (counts.get(base) ?? 0) + 1;
                            counts.set(base, n);
                            nacFlat.push({
                                ...p,
                                capitulo: cap.capitulo,
                                capituloNombre: cap.descripcion,
                                __key: `${base}#${n}`,
                            });
                        });
                    });
                }
                setNacional(nacFlat);

                const aotFlat = [];
                if (aotJson?.practicas && Array.isArray(aotJson.practicas)) {
                    aotJson.practicas.forEach((prac) => {
                        (prac.practicas || []).forEach((p) => {
                            aotFlat.push({
                                ...p,
                                region: prac.region || '',
                                region_nombre: prac.region_nombre || '',
                                complejidad: prac.complejidad || 0,
                                __key: `aoter-${prac.region}-${prac.complejidad}-${p.codigo}`,
                            });
                        });
                    });
                }
                setAoter(aotFlat);
                setLoadingNomen(false);
            })
            .catch((e) => { console.error(e); setLoadingNomen(false); });
        return () => { alive = false; };
    }, []);

    useEffect(() => {
        let alive = true;
        fetch('/archivos/NomecladorBioquimica.json')
            .then((r) => r.json())
            .then((json) => {
                if (!alive) return;
                const list = (json.practicas || []).map((p) => ({
                    codigo: String(p.codigo ?? '').trim(),
                    descripcion: (p.practica_bioquimica || p.descripcion || '').trim(),
                    unidadBioquimica: Number(p.unidad_bioquimica) || 0,
                }));
                setNacionalBioq(list);
                setLoadingBioq(false);
            })
            .catch((e) => { console.error(e); setLoadingBioq(false); });
        return () => { alive = false; };
    }, []);

    // ============ Selección ============
    const toggleSelect = useCallback((id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    const selectMany = useCallback((ids) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            ids.forEach((id) => next.add(id));
            return next;
        });
    }, []);

    const deselectMany = useCallback((ids) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            ids.forEach((id) => next.delete(id));
            return next;
        });
    }, []);

    const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

    // ============ IMPRESO / NO IMPRESO ============
    const toggleImpresoCart = useCallback((id) => {
        setCarrito((prev) =>
            prev.map((r) => (r.id === id ? { ...r, impreso: !r.impreso } : r))
        );
    }, []);

    const toggleImpresoHistorial = useCallback(async (id) => {
        const item = historial.find((r) => r.id === id);
        if (!item) return;
        const nuevo = !item.impreso;

        setHistorial((prev) =>
            prev.map((r) => (r.id === id ? { ...r, impreso: nuevo } : r))
        );
        try {
            await set(ref(db, `rp/${id}/impreso`), nuevo);
        } catch (e) {
            console.error(e);
            setHistorial((prev) =>
                prev.map((r) => (r.id === id ? { ...r, impreso: !nuevo } : r))
            );
            notify('❌ No se pudo actualizar el estado de impresión');
        }
    }, [historial]);

    const markPrintedCart = useCallback((ids) => {
        if (!ids?.length) return;
        const idSet = new Set(ids);
        setCarrito((prev) =>
            prev.map((r) => (idSet.has(r.id) ? { ...r, impreso: true } : r))
        );
    }, []);

    const markPrintedHistorial = useCallback(async (ids) => {
        if (!ids?.length) return;
        const idSet = new Set(ids);
        setHistorial((prev) =>
            prev.map((r) => (idSet.has(r.id) ? { ...r, impreso: true } : r))
        );
        try {
            await Promise.all(ids.map((id) => set(ref(db, `rp/${id}/impreso`), true)));
        } catch (e) {
            console.error('Error marcando como impresas:', e);
        }
    }, []);

    // ============ Cálculo combinado ============
    const calcularCostoConDesglose = useCallback((item, insumos = []) => {
        const codeNorm = normCodeStr(item.codigo);
        const totalInsumos = (insumos || []).reduce(
            (a, x) => a + (Number(x.precioFacturacion) || 0) * parseCantidad(x.cantidad),
            0
        );

        if (!codeNorm || item.origen === 'libre') {
            return {
                honorarioMedico: 0,
                gastoSanatorial: totalInsumos,
                total: totalInsumos,
                formula: '',
            };
        }

        const nnItem =
            item.origen === 'nacional'
                ? item
                : nacional.find((p) => normCodeStr(p.codigo) === codeNorm);

        const aoterMatches = aoter.filter((p) => normCodeStr(p.codigo) === codeNorm);
        const aoterItem =
            item.origen === 'aoter'
                ? item
                : aoterMatches.sort((a, b) => (b.complejidad || 0) - (a.complejidad || 0))[0];

        let nnCalc = null;
        if (nnItem) nnCalc = calcularPractica(nnItem, valoresConvenio);

        let aoterHonor = 0;
        let aoterFormula = '';
        if (aoterItem) {
            const { cirujano } = obtenerHonorariosAoter(aoterItem.complejidad, valoresConvenio);
            aoterHonor = Number(cirujano) || 0;
            aoterFormula = `AOTER Comp.${aoterItem.complejidad}`;
        }

        let base;
        if (aoterItem && nnItem) {
            const gasto = Number(nnCalc?.gastoSanatorial) || 0;
            base = {
                honorarioMedico: aoterHonor,
                gastoSanatorial: gasto,
                total: aoterHonor + gasto,
                formula: `${aoterFormula} + gasto NN`,
                desglose: { honorarioOrigen: 'aoter', gastoOrigen: 'nacional' },
            };
        } else if (nnItem) {
            base = {
                honorarioMedico: Number(nnCalc?.honorarioMedico) || 0,
                gastoSanatorial: Number(nnCalc?.gastoSanatorial) || 0,
                total: Number(nnCalc?.total) || 0,
                formula: nnCalc?.formula || '',
                desglose: { honorarioOrigen: 'nacional', gastoOrigen: 'nacional' },
            };
        } else if (aoterItem) {
            base = {
                honorarioMedico: aoterHonor,
                gastoSanatorial: 0,
                total: aoterHonor,
                formula: aoterFormula,
                desglose: { honorarioOrigen: 'aoter', gastoOrigen: null },
            };
        } else {
            base = {
                honorarioMedico: 0,
                gastoSanatorial: 0,
                total: 0,
                formula: '',
                desglose: { honorarioOrigen: null, gastoOrigen: null },
            };
        }

        const gastoConInsumos = base.gastoSanatorial + totalInsumos;
        return {
            ...base,
            gastoSanatorial: gastoConInsumos,
            total: base.honorarioMedico + gastoConInsumos,
        };
    }, [nacional, aoter, valoresConvenio]);

    // ============ Prácticas / Labs ============
    const addPractica = useCallback((item) => {
        const insumos = [];
        const costo = calcularCostoConDesglose(item, insumos);
        setRp((prev) => ({
            ...prev,
            practicas: [
                ...prev.practicas,
                {
                    id: makeId('prac'),
                    codigo: item.codigo ?? '',
                    descripcion: item.descripcion ?? '',
                    origen: item.origen ?? '',
                    complejidad: item.complejidad ?? 0,
                    capitulo: item.capitulo ?? '',
                    capituloNombre: item.capituloNombre ?? '',
                    region_nombre: item.region_nombre ?? '',
                    insumos,
                    costo,
                },
            ],
        }));
    }, [calcularCostoConDesglose]);

    const removePractica = useCallback((id) => {
        setRp((prev) => ({ ...prev, practicas: prev.practicas.filter((p) => p.id !== id) }));
    }, []);

    const recalcularCosto = useCallback((practica, insumos) => {
        const nuevoCosto = calcularCostoConDesglose(practica, insumos);
        return { ...practica, insumos, costo: nuevoCosto };
    }, [calcularCostoConDesglose]);

    const addInsumo = useCallback((practicaId, insumo) => {
        setRp((prev) => ({
            ...prev,
            practicas: prev.practicas.map((p) => {
                if (p.id !== practicaId) return p;
                const actuales = p.insumos || [];
                const existente = actuales.find((x) => x.id === insumo.id);
                let nuevos;
                if (existente) {
                    const nuevaCant = parseCantidad(existente.cantidad) + 1;
                    nuevos = actuales.map((x) =>
                        x.id === insumo.id ? { ...x, cantidad: String(nuevaCant) } : x
                    );
                } else {
                    nuevos = [
                        ...actuales,
                        {
                            id: insumo.id,
                            key: insumo.key,
                            categoria: insumo.categoria,
                            tipo: insumo.tipo,
                            nombre: insumo.nombre,
                            presentacion: insumo.presentacion,
                            precioFacturacion: Number(insumo.precioFacturacion) || 0,
                            cantidad: '1',
                        },
                    ];
                }
                return recalcularCosto(p, nuevos);
            }),
        }));
    }, [recalcularCosto]);

    const removeInsumo = useCallback((practicaId, insumoId) => {
        setRp((prev) => ({
            ...prev,
            practicas: prev.practicas.map((p) => {
                if (p.id !== practicaId) return p;
                const nuevos = (p.insumos || []).filter((x) => x.id !== insumoId);
                return recalcularCosto(p, nuevos);
            }),
        }));
    }, [recalcularCosto]);

    const setInsumoCantidad = useCallback((practicaId, insumoId, rawValue) => {
        setRp((prev) => ({
            ...prev,
            practicas: prev.practicas.map((p) => {
                if (p.id !== practicaId) return p;
                const nuevos = (p.insumos || []).map((x) =>
                    x.id === insumoId ? { ...x, cantidad: rawValue } : x
                );
                return recalcularCosto(p, nuevos);
            }),
        }));
    }, [recalcularCosto]);

    const addLab = useCallback((item) => {
        setRp((prev) => ({
            ...prev,
            estudiosLab: [
                ...prev.estudiosLab,
                {
                    id: makeId('lab'),
                    codigo: item.codigo ?? '',
                    descripcion: item.descripcion ?? '',
                    unidadBioquimica: item.unidadBioquimica ?? 0,
                },
            ],
        }));
    }, []);

    const addLibre = useCallback(() => {
        setRp((prev) => conItemLibre(prev, libreDraft));
        setLibreDraft(LIBRE_VACIO);
    }, [libreDraft]);

    const toggleEsLibre = useCallback((checked) => {
        setRp((prev) => ({ ...prev, esLibre: !!checked }));
        if (!checked) setLibreDraft(LIBRE_VACIO);
    }, []);

    const removeLab = useCallback((id) => {
        setRp((prev) => ({
            ...prev,
            estudiosLab: prev.estudiosLab.filter((l) => l.id !== id),
        }));
    }, []);

    const toggleEsLab = useCallback((checked) => {
        setRp((prev) => ({
            ...prev,
            esLab: !!checked,
            practicas: checked ? [] : prev.practicas,
            estudiosLab: checked ? prev.estudiosLab : [],
        }));
    }, []);

    // ============ Atajos ============
    const saveAtajo = useCallback(async (nombre) => {
        if (!nombre) return;
        const conLibre = rp.esLibre ? conItemLibre(rp, libreDraft) : rp;
        const atajo = {
            id: makeId('atajo'),
            nombre,
            esLab: !!rp.esLab,
            esLibre: !!rp.esLibre,
            practicas: conLibre.practicas,
            estudiosLab: conLibre.estudiosLab,
            solicitaManual: rp.solicitaManual || '',
            diagnostico: rp.diagnostico || '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        try {
            await set(ref(db, `rp/atajos/${atajo.id}`), sanitizeForFirebase(atajo));
            setAtajos((prev) => [atajo, ...prev]);
            setSaveAtajoOpen(false);
        } catch (e) {
            console.error(e);
            notify('❌ Error guardando atajo: ' + (e?.message || e));
        }
    }, [rp, libreDraft]);

    const deleteAtajo = useCallback(async (id) => {
        if (!window.confirm('¿Eliminar este atajo?')) return;
        try {
            await remove(ref(db, `rp/atajos/${id}`));
            setAtajos((prev) => prev.filter((a) => a.id !== id));
        } catch (e) {
            console.error(e);
            notify('Error al eliminar atajo');
        }
    }, []);

    const applyAtajo = useCallback((atajo) => {
        const esLab = !!rp.esLab;

        if (esLab) {
            const estudiosLab = (atajo.estudiosLab || []).map((l) => ({
                ...l, id: makeId('lab'),
            }));
            setRp((prev) => ({
                ...prev,
                esLibre: !!atajo.esLibre || prev.esLibre,
                estudiosLab,
                practicas: [],
                solicitaManual: atajo.solicitaManual || '',
                diagnostico: atajo.diagnostico || '',
            }));
        } else {
            const practicas = (atajo.practicas || []).map((p) => {
                const insumos = Array.isArray(p.insumos) ? p.insumos : [];
                const costo = calcularCostoConDesglose(p, insumos);
                return { ...p, insumos, costo, id: makeId('prac') };
            });
            setRp((prev) => ({
                ...prev,
                esLibre: !!atajo.esLibre || prev.esLibre,
                practicas,
                estudiosLab: [],
                solicitaManual: atajo.solicitaManual || '',
                diagnostico: atajo.diagnostico || '',
            }));
        }
    }, [calcularCostoConDesglose, rp.esLab]);

    // ============ Carrito ============
    // Con "Escribir libre" alcanza con lo escrito a mano o con el texto de "Se solicita"
    const hasContent =
        (rp.esLab ? rp.estudiosLab.length > 0 : rp.practicas.length > 0) ||
        (rp.esLibre &&
            ((rp.solicitaManual || '').trim() !== '' || libreDraft.descripcion.trim() !== ''));
    const canAddToList = rp.paciente.nombreCompleto && rp.medico.id && hasContent;

    const addToList = useCallback(() => {
        if (!canAddToList) return;
        // Si quedó algo escrito sin tocar "Agregar", se incluye igual
        const lista = rp.esLibre ? conItemLibre(rp, libreDraft) : rp;
        setCarrito((prev) => [...prev, { ...lista, impreso: false }]);
        setRp(newRp());
        setLibreDraft(LIBRE_VACIO);
    }, [rp, libreDraft, canAddToList]);

    const removeFromCart = (id) => setCarrito((prev) => prev.filter((r) => r.id !== id));

    const saveAll = useCallback(async () => {
        if (carrito.length === 0) return;
        setSaving(true);
        try {
            const now = Date.now();
            const saves = carrito.map((r) => {
                const totalHonorarios = (r.practicas || []).reduce(
                    (a, p) => a + (Number(p.costo?.honorarioMedico) || 0),
                    0
                );
                const totalGastos = (r.practicas || []).reduce(
                    (a, p) => a + (Number(p.costo?.gastoSanatorial) || 0),
                    0
                );
                const total = totalHonorarios + totalGastos;

                const payload = sanitizeForFirebase({
                    ...r,
                    impreso: !!r.impreso,
                    convenio: convenioSel,
                    convenioNombre: convenios[convenioSel]?.nombre || convenioSel,
                    totalHonorarios,
                    totalGastos,
                    total,
                    createdAt: now,
                    updatedAt: now,
                });
                return set(ref(db, `rp/${r.id}`), payload).then(() => payload);
            });
            const saved = await Promise.all(saves);
            setHistorial((prev) => [...saved, ...prev].sort(
                (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
            ));
            setCarrito([]);
            clearSelection();
            notify(`✅ ${carrito.length} RP guardadas.`);
        } catch (e) {
            console.error(e);
            notify('❌ Error guardando: ' + (e?.message || e));
        } finally { setSaving(false); }
    }, [carrito, convenioSel, convenios, clearSelection]);

    // ============ Impresión / Descarga ============
    // Firmas (API protegida): se precargan al abrir la pantalla para que la
    // ventana de impresión salga al instante con ellas.
    useEffect(() => {
        loadFirmas(getTodasLasFirmas());
    }, []);

    const openOutputWindow = useCallback(async (rps, mode) => {
        if (!rps?.length) return;

        // Si alguna firma todavía no llegó, se abre la ventana ya (para que el
        // navegador no la bloquee) y se completa cuando terminan de bajar.
        const faltan = getFirmasDeRps(rps).filter((f) => !getFirmaCargada(f));
        let w = null;
        if (faltan.length) {
            w = window.open('', '_blank');
            await loadFirmas(faltan);
        }

        // Si alguna firma no se pudo cargar, avisar el motivo (el documento sale sin esa firma)
        const sinFirma = getFirmasDeRps(rps).filter((f) => !getFirmaCargada(f));
        if (sinFirma.length) {
            notify.warning(`No se pudo cargar la firma (${sinFirma.join(", ")}): ${getErrorFirmas() || "motivo desconocido"}`);
        }

        const logoSrc = `${window.location.origin}/logo.png`;
        const html = buildPrintHtml(rps, logoSrc, mode);

        const blob = new Blob([html], { type: 'text/html' });
        const blobUrl = URL.createObjectURL(blob);

        if (w) w.location.href = blobUrl;
        else w = window.open(blobUrl, '_blank');
        if (!w) {
            URL.revokeObjectURL(blobUrl);
            notify('⚠️ Habilitá las ventanas emergentes para poder imprimir.');
            return;
        }
        w.focus();

        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    }, []);

    const printList = useCallback((list, source = 'historial') => {
        if (!list?.length) return;
        const toPrint = selectedIds.size > 0
            ? list.filter((r) => selectedIds.has(r.id))
            : list;
        if (!toPrint.length) return;
        openOutputWindow(toPrint, 'print');

        const ids = toPrint.map((r) => r.id);
        if (source === 'cart') markPrintedCart(ids);
        else markPrintedHistorial(ids);
    }, [selectedIds, openOutputWindow, markPrintedCart, markPrintedHistorial]);

    const downloadList = useCallback((list) => {
        if (!list?.length) return;
        const toPrint = selectedIds.size > 0
            ? list.filter((r) => selectedIds.has(r.id))
            : list;
        if (!toPrint.length) return;
        openOutputWindow(toPrint, 'download');
    }, [selectedIds, openOutputWindow]);

    const printOne = useCallback((r, source = 'historial') => {
        openOutputWindow([r], 'print');
        if (source === 'cart') markPrintedCart([r.id]);
        else markPrintedHistorial([r.id]);
    }, [openOutputWindow, markPrintedCart, markPrintedHistorial]);

    const downloadOne = useCallback((r) => openOutputWindow([r], 'download'), [openOutputWindow]);

    // ============ Historial ============
    const deleteHistorial = useCallback(async (id) => {
        if (!window.confirm('¿Eliminar esta RP del historial?')) return;
        try {
            await remove(ref(db, `rp/${id}`));
            setHistorial((prev) => prev.filter((r) => r.id !== id));
            setSelectedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
        } catch (e) { console.error(e); notify('Error al eliminar'); }
    }, []);

    const deleteSelectedFromCart = useCallback(() => {
        if (selectedIds.size === 0) return;
        if (!window.confirm(`¿Eliminar ${selectedIds.size} RP del carrito?`)) return;
        setCarrito((prev) => prev.filter((r) => !selectedIds.has(r.id)));
        clearSelection();
    }, [selectedIds, clearSelection]);

    const deleteSelectedFromHistorial = useCallback(async () => {
        if (selectedIds.size === 0) return;
        if (!window.confirm(`¿Eliminar ${selectedIds.size} RP del historial? Esta acción no se puede deshacer.`)) return;
        const ids = Array.from(selectedIds);
        try {
            await Promise.all(ids.map((id) => remove(ref(db, `rp/${id}`))));
            setHistorial((prev) => prev.filter((r) => !selectedIds.has(r.id)));
            clearSelection();
        } catch (e) {
            console.error(e);
            notify('Error al eliminar: ' + (e?.message || e));
        }
    }, [selectedIds, clearSelection]);

    const editFromHistorial = (r) => {
        const clean = sanitizeForFirebase({ ...r });
        const base = newRp();
        setRp({
            ...base,
            ...clean,
            esLab: !!clean.esLab,
            esLibre: !!clean.esLibre,
            impreso: !!clean.impreso,
            practicas: Array.isArray(clean.practicas)
                ? clean.practicas.map((p) => ({
                      ...p,
                      insumos: Array.isArray(p.insumos) ? p.insumos : [],
                  }))
                : [],
            estudiosLab: Array.isArray(clean.estudiosLab) ? clean.estudiosLab : [],
            solicitaManual: clean.solicitaManual || '',
            paciente: { ...initialPaciente(), ...(clean.paciente || {}) },
            medico: { ...initialMedico(), ...(clean.medico || {}) },
        });
        setLibreDraft(LIBRE_VACIO);
        setActiveTab('nueva');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const editFromCart = (rpToEdit) => {
        const base = newRp();
        setRp({
            ...base,
            ...rpToEdit,
            esLab: !!rpToEdit.esLab,
            esLibre: !!rpToEdit.esLibre,
            impreso: !!rpToEdit.impreso,
            practicas: Array.isArray(rpToEdit.practicas)
                ? rpToEdit.practicas.map((p) => ({
                      ...p,
                      insumos: Array.isArray(p.insumos) ? p.insumos : [],
                  }))
                : [],
            estudiosLab: Array.isArray(rpToEdit.estudiosLab) ? rpToEdit.estudiosLab : [],
            solicitaManual: rpToEdit.solicitaManual || '',
            paciente: { ...initialPaciente(), ...(rpToEdit.paciente || {}) },
            medico: { ...initialMedico(), ...(rpToEdit.medico || {}) },
        });
        setLibreDraft(LIBRE_VACIO);
        removeFromCart(rpToEdit.id);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // ============ Render ============
    if (!isClient) {
        return <div className={styles.page}><div className={styles.loading}>Cargando…</div></div>;
    }

    const totalRp = rp.practicas.reduce((a, p) => a + (p.costo?.total || 0), 0);
    const totalHonRp = rp.practicas.reduce((a, p) => a + (p.costo?.honorarioMedico || 0), 0);
    const totalGtoRp = rp.practicas.reduce((a, p) => a + (p.costo?.gastoSanatorial || 0), 0);
    const hayAoterRp = rp.practicas.some((p) => p.origen === 'aoter');

    const solicitaAuto = rp.esLab
        ? rp.estudiosLab.map((l) => l.descripcion).join(' · ')
        : rp.practicas.map((p) => p.descripcion).join(' · ');

    return (
        <div className={styles.page}>
            <header className={styles.header}>
                <div>
                    <h1 className={styles.title}>🩺 Recetas / RP</h1>
                    <p className={styles.subtitle}>
                        Generá recetas médicas, guardá historial y analizá los datos.
                    </p>
                </div>
                <label className={styles.labelInline}>
                    Convenio:
                    <select
                        className={styles.select}
                        value={convenioSel}
                        onChange={(e) => {
                            const v = e.target.value;
                            setConvenioSel(v);
                            try { localStorage.setItem('convenioActivo', v); } catch {}
                        }}
                    >
                        {Object.keys(convenios).map((k) => (
                            <option key={k} value={k}>{convenios[k]?.nombre || k}</option>
                        ))}
                    </select>
                </label>
            </header>

            <div className={styles.tabs}>
                <button className={`${styles.tab} ${activeTab === 'nueva' ? styles.tabActive : ''}`}
                    onClick={() => setActiveTab('nueva')}>📝 Nueva RP</button>
                <button className={`${styles.tab} ${activeTab === 'historial' ? styles.tabActive : ''}`}
                    onClick={() => setActiveTab('historial')}>📚 Historial ({historial.length})</button>
                <button className={`${styles.tab} ${activeTab === 'stats' ? styles.tabActive : ''}`}
                    onClick={() => setActiveTab('stats')}>📊 Estadísticas</button>
            </div>

            {activeTab === 'nueva' && (
                <>
                    <section className={styles.editor}>
                        <h2 className={styles.sectionTitle}>Nueva RP</h2>

                        <div className={styles.atajosBar}>
                            <button className={styles.btnGhost} onClick={() => setAtajosOpen(true)}>
                                📋 Atajos ({atajos.length})
                            </button>
                            <button
                                className={styles.btnGhost}
                                onClick={() => setSaveAtajoOpen(true)}
                                disabled={!hasContent}
                                title={!hasContent
                                    ? 'Cargá al menos un código o tildá "Escribir libre"'
                                    : 'Guardar como atajo'}
                            >
                                💾 Guardar atajo
                            </button>
                            <span className={styles.atajosHint}>
                                Aplicá un atajo y solo elegí paciente + médico.
                            </span>
                        </div>

                        <label className={`${styles.labToggle} ${rp.esLab ? styles.labToggleOn : ''}`}>
                            <input
                                type="checkbox"
                                checked={!!rp.esLab}
                                onChange={(e) => toggleEsLab(e.target.checked)}
                            />
                            <span className={styles.labToggleContent}>
                                <span className={styles.labToggleTitle}>
                                    Es una RP solo de laboratorio
                                </span>
                                <span className={styles.labToggleHint}>
                                    {rp.esLab
                                        ? 'Se van a solicitar únicamente estudios de laboratorio.'
                                        : 'Se van a solicitar prácticas médicas (nacional / AOTER).'}
                                </span>
                            </span>
                        </label>

                        <label className={`${styles.labToggle} ${rp.esLibre ? styles.labToggleOn : ''}`}>
                            <input
                                type="checkbox"
                                checked={!!rp.esLibre}
                                onChange={(e) => toggleEsLibre(e.target.checked)}
                            />
                            <span className={styles.labToggleContent}>
                                <span className={styles.labToggleTitle}>Escribir libre</span>
                                <span className={styles.labToggleHint}>
                                    {rp.esLibre
                                        ? 'Los códigos del nomenclador son opcionales: escribí el estudio a mano o completá "Se solicita".'
                                        : 'Tildá para estudios que no están en el nomenclador o con códigos internos.'}
                                </span>
                            </span>
                        </label>

                        <div className={styles.grid2}>
                            <div className={styles.field}>
                                <label className={styles.label}>Paciente</label>
                                <PacientePicker
                                    paciente={rp.paciente}
                                    setPaciente={(p) => setRp((prev) => ({ ...prev, paciente: p }))}
                                    pacientes={pacientes}
                                    loading={loadingPacientes}
                                    onFocusLoad={loadPacientes}
                                />
                            </div>

                            <div className={styles.field}>
                                <label className={styles.label}>Médico solicitante</label>
                                <MedicoPicker
                                    medico={rp.medico}
                                    setMedico={(m) => setRp((prev) => ({ ...prev, medico: m }))}
                                    doctors={doctors}
                                />
                            </div>

                            <div className={styles.field}>
                                <label className={styles.label}>Fecha</label>
                                <input
                                    type="date"
                                    className={styles.input}
                                    value={rp.fecha}
                                    onChange={(e) => setRp((prev) => ({ ...prev, fecha: e.target.value }))}
                                />
                            </div>
                        </div>

                        {rp.esLab ? (
                            <div className={styles.field}>
                                <label className={styles.label}>Estudios de laboratorio{rp.esLibre ? ' (opcional)' : ''}</label>
                                {rp.esLibre && <LibreForm draft={libreDraft} setDraft={setLibreDraft} onAdd={addLibre} />}
                                <LabSearch
                                    onAdd={addLab}
                                    nomenclador={nacionalBioq}
                                    loading={loadingBioq}
                                />

                                {rp.estudiosLab.length > 0 && (
                                    <div className={styles.practicasList}>
                                        {rp.estudiosLab.map((l) => (
                                            <LabRow key={l.id} item={l} onRemove={removeLab} />
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className={styles.field}>
                                <label className={styles.label}>Prácticas / estudios solicitados{rp.esLibre ? ' (opcional)' : ''}</label>
                                {rp.esLibre && <LibreForm draft={libreDraft} setDraft={setLibreDraft} onAdd={addLibre} />}
                                <PracticaSearch
                                    onAdd={addPractica}
                                    nacional={nacional}
                                    aoter={aoter}
                                    loading={loadingNomen}
                                />

                                {rp.practicas.length > 0 && (
                                    <div className={styles.practicasList}>
                                        {rp.practicas.map((p) => (
                                            <PracticaRow
                                                key={p.id}
                                                item={p}
                                                onRemove={removePractica}
                                                showCost={true}
                                                hayAoter={hayAoterRp}
                                                insumosCatalogo={insumosCatalogo}
                                                loadingInsumos={loadingInsumos}
                                                onAddInsumo={addInsumo}
                                                onRemoveInsumo={removeInsumo}
                                                onChangeInsumoCantidad={setInsumoCantidad}
                                            />
                                        ))}
                                        <div className={styles.totalRow}>
                                            <span>Honorarios</span>
                                            <strong>{money(totalHonRp)}</strong>
                                        </div>
                                        <div className={styles.totalRow}>
                                            <span>Gastos clínicos</span>
                                            <strong>{money(totalGtoRp)}</strong>
                                        </div>
                                        <div className={styles.totalRow}>
                                            <span>Total RP (solo interno)</span>
                                            <strong>{money(totalRp)}</strong>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className={styles.field}>
                            <label className={styles.label}>Se solicita (editable)</label>
                            <input
                                type="text"
                                className={styles.input}
                                placeholder={solicitaAuto || (rp.esLibre ? 'Escribí lo que se solicita…' : 'Cargá códigos para autocompletar…')}
                                value={rp.solicitaManual || ''}
                                onChange={(e) => setRp((prev) => ({ ...prev, solicitaManual: e.target.value }))}
                            />
                            <p className={styles.hintInline}>
                                Si lo dejás vacío, se autocompleta con las descripciones de lo cargado arriba.
                            </p>
                        </div>

                        <div className={styles.field}>
                            <label className={styles.label}>DG (diagnóstico)</label>
                            <textarea
                                className={styles.textarea}
                                rows={3}
                                value={rp.diagnostico}
                                onChange={(e) => setRp((prev) => ({ ...prev, diagnostico: e.target.value }))}
                                placeholder="Diagnóstico…"
                            />
                        </div>

                        <div className={styles.editorActions}>
                            <button className={styles.btnGhost} onClick={() => { setRp(newRp()); setLibreDraft(LIBRE_VACIO); }}>
                                Limpiar
                            </button>
                            <button
                                className={styles.btnPrimary}
                                disabled={!canAddToList}
                                title={!canAddToList
                                    ? (rp.esLibre
                                        ? 'Completá paciente, médico y lo que se solicita'
                                        : 'Completá paciente, médico y al menos 1 código, o tildá "Escribir libre"')
                                    : ''}
                                onClick={addToList}
                            >
                                ➕ Agregar a la lista
                            </button>
                        </div>
                    </section>

                    {carrito.length > 0 && (
                        <CartSection
                            rps={carrito}
                            selectedIds={selectedIds}
                            onToggleSelected={toggleSelect}
                            onSelectAll={selectMany}
                            onDeselectAll={deselectMany}
                            onEdit={editFromCart}
                            onDelete={removeFromCart}
                            onPrint={(r) => printOne(r, 'cart')}
                            onDownload={downloadOne}
                            onTogglePrinted={toggleImpresoCart}
                            title="🧺 Por guardar"
                            emptyMessage="No hay RPs en el carrito."
                        >
                            <button
                                className={styles.btnDanger}
                                onClick={deleteSelectedFromCart}
                                disabled={selectedIds.size === 0}
                            >
                                🗑️ Eliminar seleccionadas ({selectedIds.size})
                            </button>
                            <button className={styles.btnGhost} onClick={() => printList(carrito, 'cart')}>
                                🖨️ Imprimir {selectedIds.size > 0 ? `(${selectedIds.size})` : 'todas'}
                            </button>
                            <button className={styles.btnGhost} onClick={() => downloadList(carrito)}>
                                📥 Descargar {selectedIds.size > 0 ? `(${selectedIds.size})` : 'todas'}
                            </button>
                            <button className={styles.btnPrimary} onClick={saveAll} disabled={saving}>
                                {saving ? 'Guardando…' : '💾 Guardar todas'}
                            </button>
                        </CartSection>
                    )}
                </>
            )}

            {activeTab === 'historial' && (
                historial.length === 0 ? (
                    <section className={styles.history}>
                        <div className={styles.empty}>Todavía no hay RPs guardadas.</div>
                    </section>
                ) : (
                    <CartSection
                        rps={historial}
                        selectedIds={selectedIds}
                        onToggleSelected={toggleSelect}
                        onSelectAll={selectMany}
                        onDeselectAll={deselectMany}
                        onEdit={editFromHistorial}
                        onDelete={deleteHistorial}
                        onPrint={(r) => printOne(r, 'historial')}
                        onDownload={downloadOne}
                        onTogglePrinted={toggleImpresoHistorial}
                        title="📚 Historial"
                        emptyMessage="Todavía no hay RPs guardadas."
                    >
                        <button
                            className={styles.btnDanger}
                            onClick={deleteSelectedFromHistorial}
                            disabled={selectedIds.size === 0}
                        >
                            🗑️ Eliminar seleccionadas ({selectedIds.size})
                        </button>
                        <button className={styles.btnGhost} onClick={() => printList(historial, 'historial')}>
                            🖨️ Imprimir {selectedIds.size > 0 ? `(${selectedIds.size})` : 'todas'}
                        </button>
                        <button className={styles.btnPrimary} onClick={() => downloadList(historial)}>
                            📥 Descargar {selectedIds.size > 0 ? `(${selectedIds.size})` : 'todas'}
                        </button>
                    </CartSection>
                )
            )}

            {activeTab === 'stats' && <Estadisticas historial={historial} />}

            <SaveAtajoModal
                open={saveAtajoOpen}
                onClose={() => setSaveAtajoOpen(false)}
                onSave={saveAtajo}
                hasContent={hasContent}
            />
            <AtajosModal
                open={atajosOpen}
                onClose={() => setAtajosOpen(false)}
                atajos={atajos}
                onApply={applyAtajo}
                onDelete={deleteAtajo}
            />
        </div>
    );
}