// app/admin/rp/Estadisticas.jsx
'use client';
import { notify } from "@/lib/notify";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, BarChart3, Calendar, Check, ClipboardList, Copy, FileText, Filter, Info, Moon, Receipt, SlidersHorizontal, Star, Stethoscope, Sun, TrendingUp, User, Users, X } from 'lucide-react';
import styles from './Estadisticas.module.css';
import { fmtDate, extraerValoresConvenio, convenioMasNuevo, calcularPracticaRP } from './helpers';
import { buildStatsPrintHtml } from './statsPrint';
import { parseNumber, isRadiografia } from '@/app/admin/Facturacion/utils/calculos';

// =====================================================================
//  HELPERS
// =====================================================================
const money = (n) =>
    Number(n || 0).toLocaleString('es-AR', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    });
const peso = (n) => `$ ${money(n)}`;
const fmtPct = (n, total) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '—');
const toISO = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};
const formatMonthLabel = (key) => {
    if (!/^\d{4}-\d{2}$/.test(key)) return 'Sin fecha';
    const [y, m] = key.split('-');
    const date = new Date(Number(y), Number(m) - 1, 1);
    const s = date.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
};
const toNum = (v) => {
    if (v === '' || v == null) return null;
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
};
const medKey = (r) => r.medico?.id || r.medico?.apellido || 'sin_medico';
const medName = (r) =>
    r.medico?.apellido
        ? `${r.medico.apellido}, ${r.medico.nombre || ''}`.trim()
        : 'Sin médico';
const pacKey = (r) => r.paciente?.dni || r.paciente?.nombreCompleto || 'sin_paciente';
const pacName = (r) => r.paciente?.nombreCompleto || 'Sin paciente';
const convName = (r) => r.convenioNombre || r.convenio || 'Sin convenio';
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const FILTROS_INICIALES = {
    desde: '', hasta: '',
    medicos: [], pacientes: [], codigos: [],
    tipo: 'todos', impreso: 'todos', convenio: 'todos',
    honMin: '', honMax: '',
    gtoMin: '', gtoMax: '',
    totMin: '', totMax: '',
    soloFiltradas: true,
    topN: 20,
};

const LS_KEYS = {
    presets: 'rp_stats_presets_v1',
    theme: 'rp_stats_theme_v1',
    collapsed: 'rp_stats_filters_collapsed_v1',
};

const normCodeStr = (c) => String(c ?? '').replace(/\D/g, '');

// Clave para agrupar y filtrar. Lo escrito a mano ("Escribir libre") va aparte:
// un código interno puede coincidir con uno del nomenclador, o no haber código.
const codKey = (p) =>
    p.origen === 'libre'
        ? `libre:${String(p.codigo || p.descripcion || '').trim().toUpperCase()}`
        : String(p.codigo);
const codLabel = (p) => p.codigo || (p.origen === 'libre' ? 'Libre' : '—');

// Valores del convenio, calculados una vez por convenio.
const valoresCache = new WeakMap();
const valoresDe = (conv) => {
    if (!conv) return extraerValoresConvenio(null);
    if (!valoresCache.has(conv)) valoresCache.set(conv, extraerValoresConvenio(conv));
    return valoresCache.get(conv);
};

// Cada práctica se calcula igual que en Facturación (helpers.calcularPracticaRP),
// con el convenio con que se hizo el RP; si no tiene, con el más nuevo.
const calcPractice = (p, convenios, nacional = [], aoter = [], rConvenio) => {
    if (p.origen === 'libre') return { hon: 0, gto: 0, total: 0, qgal: 0, gtoBase: 0 };
    const convKey = rConvenio && convenios?.[rConvenio] ? rConvenio : convenioMasNuevo(convenios);
    const c = calcularPracticaRP(p, valoresDe(convenios?.[convKey]), nacional, aoter);
    return {
        hon: c.honorarioMedico,
        gto: c.gastoSanatorial,
        total: c.total,
        qgal: c.qgal || p.qgal || p.q_gal || 0,
        gtoBase: c.gto || p.gto || 0,
    };
};

// RX: el honorario es del médico que la informa (igual que en Facturación,
// RX_DOCTOR de FacturaContainer); el gasto queda en el médico que pidió la RP.
const RX_DOCTOR = 'Retamoso';
const RX_KEY = 'rx:retamoso';
const esRx = (p) => p?.origen !== 'libre' && isRadiografia(p);

const computeView = (r, codeSet, soloFiltradas, convenios, nacional, aoter) => {
    const practicasAll = Array.isArray(r.practicas) ? r.practicas : [];
    const labsAll = Array.isArray(r.estudiosLab) ? r.estudiosLab : [];
    const restrict = soloFiltradas && codeSet.size > 0;
    const practicas = restrict ? practicasAll.filter((p) => codeSet.has(codKey(p))) : practicasAll;
    const labs = restrict ? labsAll.filter((l) => codeSet.has(codKey(l))) : labsAll;

    let hon = 0, gto = 0, rxHon = 0;
    const rxPracticas = [];
    practicas.forEach((p) => {
        const calc = calcPractice(p, convenios, nacional, aoter, r.convenio);
        hon += calc.hon;
        gto += calc.gto;
        if (esRx(p)) {
            rxHon += calc.hon;
            rxPracticas.push(p);
        }
    });
    return { r, practicas, labs, hon, gto, total: hon + gto, rxHon, rxPracticas };
};

const groupBy = (rows, keyFn, nameFn) => {
    const map = new Map();
    rows.forEach((v) => {
        const key = keyFn(v);
        if (!map.has(key)) {
            map.set(key, { key, nombre: nameFn(v), cantidad: 0, hon: 0, gto: 0, total: 0, rps: [] });
        }
        const g = map.get(key);
        g.cantidad += 1;
        g.hon += v.hon;
        g.gto += v.gto;
        g.total += v.total;
        g.rps.push(v);
    });
    return [...map.values()];
};

// =====================================================================
//  MULTI SELECT
// =====================================================================
function MultiSelect({ icon, labelAll, items, selected, onChange, placeholder }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const boxRef = useRef(null);

    useEffect(() => {
        const onClick = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    const filtrados = useMemo(() => {
        const t = q.trim().toLowerCase();
        return t ? items.filter((i) => i.label.toLowerCase().includes(t)) : items;
    }, [q, items]);
    const visibles = filtrados.slice(0, 150);

    const toggle = (id) =>
        onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

    const label =
        selected.length === 0
            ? `${labelAll} (${items.length})`
            : selected.length === 1
            ? items.find((i) => i.id === selected[0])?.label || '1 seleccionado'
            : `${selected.length} seleccionados`;

    return (
        <div className={styles.multiSelect} ref={boxRef}>
            <button type="button" className={`${styles.multiSelectBtn} ${selected.length ? styles.multiSelectBtnOn : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
                <span className={styles.multiSelectIcon} aria-hidden="true">{icon}</span>
                <span className={styles.multiSelectName}>{label}</span>
                <span className={`${styles.multiSelectArrow} ${open ? styles.multiSelectArrowOpen : ''}`}>▾</span>
            </button>
            {open && (
                <div className={styles.multiSelectDropdown}>
                    <input
                        className={styles.input}
                        placeholder={placeholder}
                        value={q}
                        onChange={(e) => setQ(e.target.value)}
                        autoFocus
                    />
                    <div className={styles.multiSelectActions}>
                        <button type="button" className={styles.btnGhost} onClick={() => onChange(Array.from(new Set([...selected, ...visibles.map((i) => i.id)])))}>Marcar visibles</button>
                        <button type="button" className={styles.btnGhost} onClick={() => onChange([])}>Limpiar</button>
                    </div>
                    <div className={styles.multiSelectList}>
                        {visibles.length === 0 ? (
                            <p className={styles.emptyMsg}>Sin resultados</p>
                        ) : (
                            visibles.map((i) => (
                                <label key={i.id} className={styles.multiSelectItem}>
                                    <input type="checkbox" checked={selected.includes(i.id)} onChange={() => toggle(i.id)} />
                                    <span className={styles.multiSelectName} title={i.label}>{i.label}</span>
                                    <span className={styles.multiSelectMeta}>{i.meta}</span>
                                </label>
                            ))
                        )}
                        {filtrados.length > visibles.length && (
                            <p className={styles.emptyMsg}>+{filtrados.length - visibles.length} más — escribí para acotar</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

// =====================================================================
//  FILTRO DE FECHAS
// =====================================================================
function FechaFilter({ desde, hasta, onChange }) {
    const hoy = new Date();
    const activo = (rango) => {
        const iso = (dt) => toISO(dt);
        switch (rango) {
            case 'hoy': return desde === iso(hoy) && hasta === iso(hoy);
            case 'ayer': { const a = new Date(hoy); a.setDate(a.getDate() - 1); return desde === iso(a) && hasta === iso(a); }
            case '7d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 6); return desde === iso(dd) && hasta === iso(hoy); }
            case '30d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 29); return desde === iso(dd) && hasta === iso(hoy); }
            case '90d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 89); return desde === iso(dd) && hasta === iso(hoy); }
            case 'mes-actual': return desde === iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)) && hasta === iso(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0));
            case 'mes-pasado': return desde === iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)) && hasta === iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0));
            case 'trimestre': { const q = Math.floor(hoy.getMonth() / 3); return desde === iso(new Date(hoy.getFullYear(), q * 3, 1)) && hasta === iso(new Date(hoy.getFullYear(), q * 3 + 3, 0)); }
            case 'año': return desde === `${hoy.getFullYear()}-01-01` && hasta === `${hoy.getFullYear()}-12-31`;
            case 'todo': return !desde && !hasta;
            default: return false;
        }
    };
    const aplicar = (rango) => {
        let d = '', h = '';
        const iso = (dt) => toISO(dt);
        switch (rango) {
            case 'hoy': d = h = iso(hoy); break;
            case 'ayer': { const a = new Date(hoy); a.setDate(a.getDate() - 1); d = h = iso(a); break; }
            case '7d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 6); d = iso(dd); h = iso(hoy); break; }
            case '30d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 29); d = iso(dd); h = iso(hoy); break; }
            case '90d': { const dd = new Date(hoy); dd.setDate(dd.getDate() - 89); d = iso(dd); h = iso(hoy); break; }
            case 'mes-actual': d = iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)); h = iso(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0)); break;
            case 'mes-pasado': d = iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)); h = iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0)); break;
            case 'trimestre': { const q = Math.floor(hoy.getMonth() / 3); d = iso(new Date(hoy.getFullYear(), q * 3, 1)); h = iso(new Date(hoy.getFullYear(), q * 3 + 3, 0)); break; }
            case 'año': d = `${hoy.getFullYear()}-01-01`; h = `${hoy.getFullYear()}-12-31`; break;
            default: break;
        }
        onChange({ desde: d, hasta: h });
    };

    const presets = [
        ['todo', 'Todo'], ['hoy', 'Hoy'], ['ayer', 'Ayer'],
        ['7d', '7 días'], ['30d', '30 días'], ['90d', '90 días'],
        ['mes-actual', 'Este mes'], ['mes-pasado', 'Mes pasado'],
        ['trimestre', 'Trimestre'], ['año', 'Este año'],
    ];

    return (
        <div className={styles.filterGroup}>
            <div className={styles.filterGroupTitle}><Calendar size={14} aria-hidden="true" /> Período</div>
            <div className={styles.dateQuickRow} role="group" aria-label="Períodos rápidos">
                {presets.map(([id, label]) => (
                    <button
                        key={id}
                        type="button"
                        className={`${styles.quickBtn} ${activo(id) ? styles.quickBtnOn : ''}`}
                        aria-pressed={activo(id)}
                        onClick={() => aplicar(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <div className={styles.dateInputsRow}>
                <label className={styles.dateInputLabel}>
                    Desde
                    <input type="date" className={styles.input} value={desde} onChange={(e) => onChange({ desde: e.target.value, hasta })} />
                </label>
                <label className={styles.dateInputLabel}>
                    Hasta
                    <input type="date" className={styles.input} value={hasta} onChange={(e) => onChange({ desde, hasta: e.target.value })} />
                </label>
            </div>
        </div>
    );
}

function MontosFilter({ filas }) {
    return (
        <div className={`${styles.filterGroup} ${styles.montosGroup}`}>
            <div className={styles.filterGroupTitle}><Banknote size={14} aria-hidden="true" /> Montos por RP</div>
            {filas.map(({ label, minVal, maxVal, onMin, onMax }) => (
                <div key={label} className={styles.rangeRow} role="group" aria-label={`${label} por RP`}>
                    <span className={styles.rangeLabel}>{label}</span>
                    <input className={styles.input} inputMode="decimal" placeholder="Desde $" aria-label={`${label} desde`} value={minVal} onChange={(e) => onMin(e.target.value)} />
                    <span className={styles.rangeSep} aria-hidden="true">a</span>
                    <input className={styles.input} inputMode="decimal" placeholder="Hasta $" aria-label={`${label} hasta`} value={maxVal} onChange={(e) => onMax(e.target.value)} />
                </div>
            ))}
        </div>
    );
}

// =====================================================================
//  TABLA GENÉRICA
// =====================================================================
const COLLATOR = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

function DataTable({ columns, rows, rowKey, footer, defaultSort, renderDetail, pageSize = 100, empty = 'Sin datos.', search, caption }) {
    const [sort, setSort] = useState(defaultSort || null);
    const [open, setOpen] = useState(null);
    const [visible, setVisible] = useState(pageSize);

    useEffect(() => { setVisible(pageSize); }, [rows, pageSize]);

    const filtered = useMemo(() => {
        if (!search || !search.trim()) return rows;
        const t = search.trim().toLowerCase();
        return rows.filter((r) =>
            columns.some((c) => {
                const raw = c.sortValue ? c.sortValue(r) : r[c.key];
                return String(raw ?? '').toLowerCase().includes(t);
            })
        );
    }, [rows, search, columns]);

    const sorted = useMemo(() => {
        if (!sort) return filtered;
        const col = columns.find((c) => c.key === sort.key);
        if (!col) return filtered;
        const get = col.sortValue || ((r) => r[col.key]);
        const dir = sort.dir === 'asc' ? 1 : -1;
        return [...filtered].sort((a, b) => {
            const x = get(a);
            const y = get(b);
            if (typeof x === 'string' || typeof y === 'string') return COLLATOR.compare(String(x ?? ''), String(y ?? '')) * dir;
            return ((x || 0) - (y || 0)) * dir;
        });
    }, [filtered, sort, columns]);

    const onSort = (key) =>
        setSort((prev) => (prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));

    // Un monto en 0 se ve apagado para que resalten los que tienen valor.
    const esCero = (c, row) => {
        if (!c.num) return false;
        const v = c.sortValue ? c.sortValue(row) : row[c.key];
        return typeof v === 'number' && v === 0;
    };

    if (!rows.length) return <p className={styles.emptyMsg}>{empty}</p>;

    const shown = sorted.slice(0, visible);

    return (
        <div className={styles.tablaWrap}>
            <table className={styles.dataTable} data-no-stack>
                {caption && <caption className={styles.srOnly}>{caption}</caption>}
                <thead>
                    <tr>
                        {columns.map((c) => (
                            <th
                                key={c.key}
                                scope="col"
                                className={c.num ? styles.numCol : ''}
                                aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                            >
                                <button type="button" className={styles.thBtn} onClick={() => onSort(c.key)} aria-description="Ordenar">
                                    {c.label}
                                    <span className={styles.sortIcon} aria-hidden="true" />
                                </button>
                            </th>
                        ))}
                        {renderDetail && <th scope="col"><span className={styles.srOnly}>Detalle</span></th>}
                    </tr>
                </thead>
                <tbody>
                    {shown.map((row, i) => {
                        const id = rowKey(row);
                        const isOpen = open === id;
                        return (
                            <Fragment key={id}>
                                <tr
                                    className={`${renderDetail ? styles.monthRow : ''} ${isOpen ? styles.monthRowOpen : ''}`}
                                    onClick={renderDetail ? () => setOpen(isOpen ? null : id) : undefined}
                                >
                                    {columns.map((c, ci) => (
                                        <td
                                            key={c.key}
                                            data-label={c.label}
                                            className={[
                                                c.num ? styles.numCol : '',
                                                c.wrap ? styles.cellWrap : '',
                                                ci === 0 ? styles.celdaTitulo : '',
                                                esCero(c, row) ? styles.cero : '',
                                            ].join(' ')}
                                        >
                                            {c.render ? c.render(row, i) : row[c.key]}
                                        </td>
                                    ))}
                                    {renderDetail && (
                                        <td className={styles.expandCol}>
                                            <button
                                                type="button"
                                                className={styles.expandBtn}
                                                aria-expanded={isOpen}
                                                onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : id); }}
                                            >
                                                {isOpen ? '▲ Ocultar' : '▼ Detalle'}
                                            </button>
                                        </td>
                                    )}
                                </tr>
                                {renderDetail && isOpen && (
                                    <tr className={styles.monthDetailRow}>
                                        <td colSpan={columns.length + 1} className={styles.detalleCelda}>{renderDetail(row)}</td>
                                    </tr>
                                )}
                            </Fragment>
                        );
                    })}
                </tbody>
                {footer && (
                    <tfoot>
                        <tr>
                            {footer.map((c, i) => (
                                <td
                                    key={i}
                                    data-label={columns[i]?.label}
                                    className={`${columns[i]?.num ? styles.numCol : ''} ${i === 0 ? styles.celdaTitulo : ''}`}
                                >
                                    {c}
                                </td>
                            ))}
                            {renderDetail && <td />}
                        </tr>
                    </tfoot>
                )}
            </table>
            {sorted.length > visible && (
                <div className={styles.moreRow}>
                    <button className={styles.btnGhost} onClick={() => setVisible((v) => v + pageSize)}>
                        Ver más ({sorted.length - visible} restantes)
                    </button>
                    <button className={styles.btnGhost} onClick={() => setVisible(sorted.length)}>Ver todo</button>
                </div>
            )}
        </div>
    );
}

// =====================================================================
//  MINI BAR CHART
// =====================================================================
function Ranking({ items, valueKey = 'total', labelKey = 'nombre', max = 5, formatValue, subFn, titulo }) {
    const top = useMemo(() => [...items].sort((a, b) => (b[valueKey] || 0) - (a[valueKey] || 0)).slice(0, max), [items, valueKey, max]);
    const maxVal = top.length ? Math.max(...top.map((i) => i[valueKey] || 0)) : 0;
    if (!top.length || maxVal === 0) return <p className={styles.emptyMsg}>Sin datos en el período.</p>;
    const fmt = formatValue || ((v) => peso(v));
    return (
        <ol className={styles.ranking} aria-label={titulo}>
            {top.map((it, i) => {
                const v = it[valueKey] || 0;
                const sub = subFn ? subFn(it) : '';
                return (
                    <li key={it.key || i} className={styles.rankRow}>
                        <span className={styles.rankPos} aria-hidden="true">{i + 1}</span>
                        <div className={styles.rankBody}>
                            <div className={styles.rankTop}>
                                <span className={styles.rankName} title={it[labelKey]}>{it[labelKey] || '(sin nombre)'}</span>
                                <span className={styles.rankValue}>{fmt(v)}</span>
                            </div>
                            {sub && <div className={styles.rankSub} title={sub}>{sub}</div>}
                            <div className={styles.rankTrack} aria-hidden="true">
                                <div className={styles.rankBar} style={{ width: `${Math.max(2, (v / maxVal) * 100)}%` }} />
                            </div>
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}

// =====================================================================
//  FACTURACIÓN POR MES (columnas apiladas: honorarios + gastos)
// =====================================================================
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesCorto = (key) => {
    if (!/^\d{4}-\d{2}$/.test(key)) return 'Sin fecha';
    const [y, m] = key.split('-');
    return `${MESES_CORTOS[Number(m) - 1]} ${y.slice(2)}`;
};
const compacto = (n) => {
    const a = Math.abs(n);
    if (a >= 1e6) return `$ ${(n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
    if (a >= 1e3) return `$ ${Math.round(n / 1e3).toLocaleString('es-AR')} mil`;
    return `$ ${Math.round(n).toLocaleString('es-AR')}`;
};

function MesesChart({ meses }) {
    const todos = useMemo(() => meses.filter((m) => /^\d{4}-\d{2}$/.test(m.key)).sort((a, b) => a.key.localeCompare(b.key)), [meses]);
    const datos = todos.slice(-12);
    const maxVal = datos.length ? Math.max(...datos.map((m) => m.total)) : 0;
    if (!datos.length || maxVal === 0) return <p className={styles.emptyMsg}>Sin RPs con fecha en el período.</p>;
    const n = datos.length;
    return (
        <>
            <div className={styles.serieLeyenda}>
                <span><i className={`${styles.serieDot} ${styles.serieHon}`} /> Honorarios</span>
                <span><i className={`${styles.serieDot} ${styles.serieGto}`} /> Gastos clínicos</span>
                {todos.length > n && <span className={styles.serieNota}>Últimos 12 meses de {todos.length}</span>}
            </div>
            <ul className={styles.mesChart} style={{ '--cols': n }}>
                {datos.map((m, i) => {
                    const lado = n > 2 && i < n / 3 ? styles.mesTipIzq : n > 2 && i >= (2 * n) / 3 ? styles.mesTipDer : '';
                    return (
                        <li
                            key={m.key}
                            className={styles.mesCol}
                            tabIndex={0}
                            aria-label={`${m.nombre}: total ${peso(m.total)}, honorarios ${peso(m.hon)}, gastos ${peso(m.gto)}, ${m.cantidad} RP`}
                        >
                            <div className={styles.mesPlot}>
                                <span className={styles.mesTotal}>{compacto(m.total)}</span>
                                <div className={styles.mesBarra} style={{ height: `${Math.max(1.5, (m.total / maxVal) * 100)}%` }}>
                                    {m.gto > 0 && <div className={styles.mesGto} style={{ flexGrow: m.gto }} />}
                                    {m.hon > 0 && <div className={styles.mesHon} style={{ flexGrow: m.hon }} />}
                                </div>
                            </div>
                            <span className={styles.mesLabel}>{mesCorto(m.key)}</span>
                            <div className={`${styles.mesTip} ${lado}`} aria-hidden="true">
                                <strong>{m.nombre}</strong>
                                <span><i className={`${styles.serieDot} ${styles.serieHon}`} /> Honorarios <b>{peso(m.hon)}</b></span>
                                <span><i className={`${styles.serieDot} ${styles.serieGto}`} /> Gastos <b>{peso(m.gto)}</b></span>
                                <span className={styles.mesTipTotal}>Total <b>{peso(m.total)}</b> · {m.cantidad} RP</span>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

// =====================================================================
//  KPI CARD con tendencia
// =====================================================================
function KpiCard({ icon, label, value, sub, trend, destacado, texto, marca, children }) {
    const trendClass =
        trend == null ? '' :
        trend > 0 ? styles.kpiTrendUp :
        trend < 0 ? styles.kpiTrendDown :
        styles.kpiTrendFlat;
    const trendIcon = trend == null ? '' : trend > 0 ? '▲' : trend < 0 ? '▼' : '=';
    return (
        <div className={`${styles.kpiCard} ${destacado ? styles.kpiDestacado : ''}`}>
            <div className={styles.kpiLabel}>
                {marca ? <i className={`${styles.serieDot} ${marca}`} aria-hidden="true" /> : <span className={styles.kpiIcon} aria-hidden="true">{icon}</span>}
                {label}
            </div>
            <div className={`${styles.kpiValue} ${texto ? styles.kpiValueTexto : ''}`} title={texto ? String(value) : undefined}>{value}</div>
            {(sub || trend != null) && (
                <div className={styles.kpiBottom}>
                    {sub && <div className={styles.kpiSub}>{sub}</div>}
                    {trend != null && (
                        <span className={`${styles.kpiTrend} ${trendClass}`} title="Diferencia con el período anterior de igual duración">
                            {trendIcon} {Math.abs(trend).toFixed(1)}% <span className={styles.kpiTrendTxt}>vs. anterior</span>
                        </span>
                    )}
                </div>
            )}
            {children}
        </div>
    );
}

function Composicion({ hon, gto }) {
    const total = hon + gto;
    if (total <= 0) return null;
    const pHon = (hon / total) * 100;
    return (
        <div className={styles.compo}>
            <div className={styles.compoBar} role="img" aria-label={`Honorarios ${pHon.toFixed(1)}%, gastos ${(100 - pHon).toFixed(1)}%`}>
                {hon > 0 && <div className={styles.serieHon} style={{ flexGrow: hon }} />}
                {gto > 0 && <div className={styles.serieGto} style={{ flexGrow: gto }} />}
            </div>
            <div className={styles.compoLeyenda}>
                <span><i className={`${styles.serieDot} ${styles.serieHon}`} /> Honorarios <b>{pHon.toFixed(1)}%</b></span>
                <span><i className={`${styles.serieDot} ${styles.serieGto}`} /> Gastos <b>{(100 - pHon).toFixed(1)}%</b></span>
            </div>
        </div>
    );
}

// =====================================================================
//  INSIGHTS
// =====================================================================
function Insights({ rows, totales, medicos, codigos, meses }) {
    const items = useMemo(() => {
        if (!rows.length) return [];
        const out = [];
        const top3 = [...medicos].sort((a, b) => b.total - a.total).slice(0, 3);
        const sumTop3 = top3.reduce((a, m) => a + m.total, 0);
        const pctTop3 = totales.total > 0 ? (sumTop3 / totales.total) * 100 : 0;
        if (pctTop3 > 0) out.push({ icon: '🎯', text: `Los 3 médicos top concentran el ${pctTop3.toFixed(1)}% de la facturación.` });
        const mejorMes = [...meses].sort((a, b) => b.total - a.total)[0];
        if (mejorMes) out.push({ icon: '📈', text: `El mes más fuerte fue ${mejorMes.nombre} con ${peso(mejorMes.total)} (${mejorMes.cantidad} RP).` });
        const topCod = [...codigos].sort((a, b) => b.cantidad - a.cantidad)[0];
        if (topCod) out.push({ icon: '🔝', text: `El código ${topCod.codigo} (${topCod.nombre}) se pidió ${topCod.cantidad} vez(ces).` });
        const prom = totales.rps ? totales.total / totales.rps : 0;
        if (prom > 0) out.push({ icon: '💵', text: `El ticket promedio por RP es ${peso(prom)}.` });
        if (totales.total > 0) {
            const pctHon = (totales.hon / totales.total) * 100;
            out.push({
                icon: pctHon > 50 ? '💰' : '🏥',
                text: pctHon > 50
                    ? `Los honorarios representan el ${pctHon.toFixed(1)}% del total facturado.`
                    : `Los gastos clínicos representan el ${(100 - pctHon).toFixed(1)}% del total facturado.`,
            });
        }
        return out;
    }, [rows, totales, medicos, codigos, meses]);

    if (!items.length) return null;

    return (
        <div className={styles.insightsBox}>
            <div className={styles.insightsTitle}>💡 Insights automáticos</div>
            <ul className={styles.insightsList}>
                {items.map((it, i) => (
                    <li key={i}>
                        <span className={styles.insightIcon}>{it.icon}</span>
                        <span>{it.text}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

// =====================================================================
//  PRESETS DE FILTROS
// =====================================================================
function PresetFilters({ currentFilter, onApply }) {
    const [open, setOpen] = useState(false);
    const [presets, setPresets] = useState([]);
    const [name, setName] = useState('');
    const boxRef = useRef(null);

    useEffect(() => {
        try {
            const raw = localStorage.getItem(LS_KEYS.presets);
            if (raw) setPresets(JSON.parse(raw));
        } catch {}
    }, []);

    useEffect(() => {
        const onClick = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    const persist = (list) => {
        setPresets(list);
        try { localStorage.setItem(LS_KEYS.presets, JSON.stringify(list)); } catch {}
    };

    const guardar = () => {
        const n = name.trim();
        if (!n) return;
        const nuevo = { id: Date.now().toString(), nombre: n, filtro: currentFilter };
        persist([...presets, nuevo]);
        setName('');
    };

    const eliminar = (id) => persist(presets.filter((p) => p.id !== id));

    return (
        <div className={styles.presetWrap} ref={boxRef}>
            <button type="button" className={styles.btnGhost} onClick={() => setOpen((v) => !v)} title="Guardar o aplicar combinaciones de filtros" aria-expanded={open}>
                <Star size={15} aria-hidden="true" /> Filtros guardados{presets.length > 0 ? ` (${presets.length})` : ''}
            </button>
            {open && (
                <div className={styles.presetDropdown}>
                    <div className={styles.presetHeader}>Guardar combinación actual</div>
                    <div className={styles.presetSaveRow}>
                        <input
                            className={styles.input}
                            placeholder="Nombre del preset…"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') guardar(); }}
                        />
                        <button className={styles.btnPrimary} onClick={guardar} disabled={!name.trim()}>💾</button>
                    </div>
                    {presets.length > 0 && (
                        <>
                            <div className={styles.presetHeader} style={{ marginTop: 8 }}>Guardados</div>
                            <div className={styles.presetList}>
                                {presets.map((p) => (
                                    <div key={p.id} className={styles.presetItem}>
                                        <button className={styles.presetItemMain} onClick={() => { onApply(p.filtro); setOpen(false); }}>
                                            {p.nombre}
                                        </button>
                                        <button className={styles.presetItemDelete} onClick={() => eliminar(p.id)} title="Eliminar">×</button>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

// =====================================================================
//  SECCIONES IMPRIMIBLES
// =====================================================================
const PRINT_SECTIONS = [
    { id: 'resumen', label: 'Resumen ejecutivo + KPIs' },
    { id: 'meses', label: 'Totales por mes' },
    { id: 'medicos', label: 'Por médico' },
    { id: 'pacientes', label: 'Por paciente' },
    { id: 'convenios', label: 'Por convenio' },
    { id: 'practicas', label: 'Por práctica / código' },
    { id: 'detalle', label: 'Listado detallado de RPs' },
];

// =====================================================================
//  PRINCIPAL
// =====================================================================
export default function Estadisticas({ historial, convenios = {}, nacional = [], aoter = [] }) {
    const [f, setF] = useState(FILTROS_INICIALES);
    const patch = (p) => setF((prev) => ({ ...prev, ...p }));
    const [vista, setVista] = useState('meses');

    const [printOpen, setPrintOpen] = useState(false);
    const [printPreview, setPrintPreview] = useState(null);
    const [printObs, setPrintObs] = useState('');
    const [printOpts, setPrintOpts] = useState({
        resumen: true, meses: true, medicos: true,
        pacientes: false, convenios: false,
        practicas: true, detalle: false,
    });

    const [theme, setTheme] = useState('dark'); // Por defecto MODO OSCURO
    const [collapsed, setCollapsed] = useState(false);
    const [compare, setCompare] = useState(false);
    const [tableSearch, setTableSearch] = useState('');
    const [copied, setCopied] = useState(false);

    // Cargar preferencias
    useEffect(() => {
        try {
            const t = localStorage.getItem(LS_KEYS.theme);
            if (t) setTheme(t);
            const c = localStorage.getItem(LS_KEYS.collapsed);
            if (c === '1') setCollapsed(true);
        } catch {}
    }, []);

    useEffect(() => {
        try { localStorage.setItem(LS_KEYS.theme, theme); } catch {}
    }, [theme]);

    useEffect(() => {
        try { localStorage.setItem(LS_KEYS.collapsed, collapsed ? '1' : '0'); } catch {}
    }, [collapsed]);

    const codeSet = useMemo(() => new Set(f.codigos), [f.codigos]);

    // ---------- Opciones selectores ----------
    const opciones = useMemo(() => {
        const meds = new Map();
        const pacs = new Map();
        const cods = new Map();
        const convs = new Set();
        const bump = (map, id, label) => {
            if (!map.has(id)) map.set(id, { id, label, n: 0 });
            map.get(id).n += 1;
        };
        historial.forEach((r) => {
            bump(meds, medKey(r), medName(r));
            bump(pacs, pacKey(r), `${pacName(r)}${r.paciente?.dni ? ` · ${r.paciente.dni}` : ''}`);
            convs.add(convName(r));
            (r.practicas || []).forEach((p) => bump(cods, codKey(p), `${codLabel(p)} — ${p.descripcion || ''}`));
            (r.estudiosLab || []).forEach((l) => bump(cods, codKey(l), `${codLabel(l)} — ${l.descripcion || ''}`));
        });
        const toItems = (map) => [...map.values()].sort((a, b) => b.n - a.n).map((x) => ({ id: x.id, label: x.label, meta: `${x.n} RP` }));
        return {
            medicos: toItems(meds),
            pacientes: toItems(pacs),
            codigos: toItems(cods),
            convenios: [...convs].sort((a, b) => a.localeCompare(b, 'es')),
        };
    }, [historial]);

    // ---------- Filtrado principal ----------
    const applyFilter = useCallback((filter) => {
        const medSet = new Set(filter.medicos);
        const pacSet = new Set(filter.pacientes);
        const codes = new Set(filter.codigos);
        const hMin = toNum(filter.honMin), hMax = toNum(filter.honMax);
        const gMin = toNum(filter.gtoMin), gMax = toNum(filter.gtoMax);
        const tMin = toNum(filter.totMin), tMax = toNum(filter.totMax);

        return historial
            .map((r) => computeView(r, codes, filter.soloFiltradas, convenios, nacional, aoter))
            .filter((v) => {
                const r = v.r;
                if (filter.desde && (r.fecha || '') < filter.desde) return false;
                if (filter.hasta && (r.fecha || '') > filter.hasta) return false;
                if (medSet.size && !medSet.has(medKey(r))) return false;
                if (pacSet.size && !pacSet.has(pacKey(r))) return false;
                if (codes.size) {
                    const tiene =
                        (r.practicas || []).some((p) => codes.has(codKey(p))) ||
                        (r.estudiosLab || []).some((l) => codes.has(codKey(l)));
                    if (!tiene) return false;
                }
                if (filter.tipo === 'rp' && r.esLab) return false;
                if (filter.tipo === 'lab' && !r.esLab) return false;
                if (filter.impreso === 'si' && !r.impreso) return false;
                if (filter.impreso === 'no' && r.impreso) return false;
                if (filter.convenio !== 'todos' && convName(r) !== filter.convenio) return false;
                if (hMin != null && v.hon < hMin) return false;
                if (hMax != null && v.hon > hMax) return false;
                if (gMin != null && v.gto < gMin) return false;
                if (gMax != null && v.gto > gMax) return false;
                if (tMin != null && v.total < tMin) return false;
                if (tMax != null && v.total > tMax) return false;
                return true;
            });
    }, [historial, convenios, nacional, aoter]);

    const rows = useMemo(() => applyFilter(f), [applyFilter, f]);

    // Con qué convenio se calculó cada RP (el suyo; si no tiene, el vigente).
    const vigente = useMemo(() => convenioMasNuevo(convenios), [convenios]);
    const conveniosUsados = useMemo(() => {
        const m = new Map();
        rows.forEach((v) => {
            const k = v.r.convenio && convenios[v.r.convenio] ? v.r.convenio : vigente;
            m.set(k, (m.get(k) || 0) + 1);
        });
        return [...m.entries()].sort((a, b) => b[1] - a[1]);
    }, [rows, convenios, vigente]);
    const nombreConvenio = (k) => String(convenios[k]?.nombre || k || 'sin convenio').replace(/_/g, ' ');
    const cargandoValores = !Object.keys(convenios).length || !nacional.length;

    // ---------- Filtrado período anterior (comparación) ----------
    const prevRows = useMemo(() => {
        if (!compare || !f.desde || !f.hasta) return [];
        const d1 = new Date(f.desde + 'T00:00:00');
        const d2 = new Date(f.hasta + 'T00:00:00');
        const dias = Math.round((d2 - d1) / 86400000) + 1;
        const p2 = new Date(d1);
        p2.setDate(p2.getDate() - 1);
        const p1 = new Date(p2);
        p1.setDate(p1.getDate() - (dias - 1));
        const prevFilter = { ...f, desde: toISO(p1), hasta: toISO(p2) };
        return applyFilter(prevFilter);
    }, [compare, f, applyFilter]);

    const totalesPrev = useMemo(() => {
        let hon = 0, gto = 0;
        prevRows.forEach((v) => { hon += v.hon; gto += v.gto; });
        return { hon, gto, total: hon + gto, rps: prevRows.length };
    }, [prevRows]);

    const trend = (curr, prev) => {
        if (!compare || prev == null || prev === 0) return null;
        return ((curr - prev) / prev) * 100;
    };

    // ---------- Agregados ----------
    const totales = useMemo(() => {
        let hon = 0, gto = 0;
        rows.forEach((v) => { hon += v.hon; gto += v.gto; });
        return {
            hon, gto, total: hon + gto, rps: rows.length,
            pacientes: new Set(rows.map((v) => pacKey(v.r))).size,
            medicos: new Set(rows.map((v) => medKey(v.r))).size,
        };
    }, [rows]);

    const meses = useMemo(() => groupBy(rows, (v) => (v.r.fecha || '').slice(0, 7) || 'sin-fecha', (v) => formatMonthLabel((v.r.fecha || '').slice(0, 7))), [rows]);
    // Por médico: el honorario de cada RX va a RX_DOCTOR; el que pidió la RP se queda con el gasto.
    const medicos = useMemo(() => {
        const vistas = rows.map((v) => (v.rxHon > 0 ? { ...v, hon: v.hon - v.rxHon, total: v.total - v.rxHon, rxAparte: v.rxHon } : v));
        const grupos = groupBy(vistas, (v) => medKey(v.r), (v) => medName(v.r));
        const conRx = rows.filter((v) => v.rxPracticas.length > 0);
        if (!conRx.length) return grupos;
        const g = { key: RX_KEY, nombre: `DR. ${RX_DOCTOR.toUpperCase()} (RX)`, esRx: true, cantidad: 0, hon: 0, gto: 0, total: 0, rps: [] };
        const porMedico = new Map();
        conRx.forEach((v) => {
            g.cantidad += 1;
            g.hon += v.rxHon;
            g.total += v.rxHon;
            const k = medKey(v.r);
            if (!porMedico.has(k)) porMedico.set(k, { key: k, nombre: medName(v.r), cantidad: 0, hon: 0 });
            const m = porMedico.get(k);
            m.cantidad += 1;
            m.hon += v.rxHon;
            g.rps.push({ ...v, practicas: v.rxPracticas, labs: [], hon: v.rxHon, gto: 0, total: v.rxHon, esRx: true });
        });
        // De quién vienen sus honorarios: "Honorarios $X · RX pedidas por Dr. Y"
        g.porMedico = [...porMedico.values()].sort((a, b) => b.hon - a.hon);
        g.pedidoPor = g.porMedico.length;
        return [...grupos, g];
    }, [rows]);
    const pacientes = useMemo(
        () => groupBy(rows, (v) => pacKey(v.r), (v) => pacName(v.r)).map((g) => ({ ...g, dni: g.rps[0]?.r.paciente?.dni || '' })),
        [rows]
    );
    const conveniosGroup = useMemo(() => groupBy(rows, (v) => convName(v.r), (v) => convName(v.r)), [rows]);

    const codigos = useMemo(() => {
        const map = new Map();
        const add = (p, origen, rConv) => {
            const k = codKey(p);
            if (!map.has(k)) map.set(k, { key: k, codigo: codLabel(p), nombre: p.descripcion || '', origen, cantidad: 0, hon: 0, gto: 0, total: 0 });
            const g = map.get(k);
            const calc = calcPractice(p, convenios, nacional, aoter, rConv);
            g.cantidad += 1; g.hon += calc.hon; g.gto += calc.gto; g.total += calc.total;
        };
        rows.forEach((v) => {
            v.practicas.forEach((p) => add(p, p.origen || 'nacional', v.r.convenio));
            v.labs.forEach((l) => add(l, l.origen || 'laboratorio', v.r.convenio));
        });
        return [...map.values()];
    }, [rows, convenios, nacional, aoter]);

    const totalVecesCodigos = codigos.reduce((a, c) => a + c.cantidad, 0);
    const topMedico = useMemo(() => [...medicos].sort((a, b) => b.total - a.total)[0] || null, [medicos]);
    const topCodigo = useMemo(() => [...codigos].sort((a, b) => b.cantidad - a.cantidad)[0] || null, [codigos]);

    // ---------- Chips de filtros ----------
    const activeFilters = useMemo(() => {
        const list = (ids, items) => {
            const names = ids.map((id) => items.find((i) => i.id === id)?.label || id);
            return names.length > 3 ? `${names.length} seleccionados` : names.join(' | ');
        };
        const rango = (min, max) => {
            const a = toNum(min), b = toNum(max);
            if (a != null && b != null) return `${peso(a)} – ${peso(b)}`;
            if (a != null) return `≥ ${peso(a)}`;
            if (b != null) return `≤ ${peso(b)}`;
            return null;
        };
        const a = [];
        if (f.desde || f.hasta)
            a.push({ id: 'fecha', label: 'Fecha', value: `${f.desde ? fmtDate(f.desde) : '…'} → ${f.hasta ? fmtDate(f.hasta) : '…'}`, clear: { desde: '', hasta: '' } });
        if (f.medicos.length) a.push({ id: 'med', label: 'Médicos', value: list(f.medicos, opciones.medicos), clear: { medicos: [] } });
        if (f.pacientes.length) a.push({ id: 'pac', label: 'Pacientes', value: list(f.pacientes, opciones.pacientes), clear: { pacientes: [] } });
        if (f.codigos.length)
            a.push({ id: 'cod', label: 'Prácticas', value: list(f.codigos, opciones.codigos) + (f.soloFiltradas ? ' (solo esas)' : ' (RP completa)'), clear: { codigos: [] } });
        if (f.tipo !== 'todos') a.push({ id: 'tipo', label: 'Tipo', value: f.tipo === 'lab' ? 'Solo laboratorio' : 'Solo prácticas', clear: { tipo: 'todos' } });
        if (f.impreso !== 'todos') a.push({ id: 'imp', label: 'Impresión', value: f.impreso === 'si' ? 'Impresas' : 'Sin imprimir', clear: { impreso: 'todos' } });
        if (f.convenio !== 'todos') a.push({ id: 'conv', label: 'Convenio', value: f.convenio, clear: { convenio: 'todos' } });
        const rh = rango(f.honMin, f.honMax); if (rh) a.push({ id: 'hon', label: 'Honorarios', value: rh, clear: { honMin: '', honMax: '' } });
        const rg = rango(f.gtoMin, f.gtoMax); if (rg) a.push({ id: 'gto', label: 'Gastos', value: rg, clear: { gtoMin: '', gtoMax: '' } });
        const rt = rango(f.totMin, f.totMax); if (rt) a.push({ id: 'tot', label: 'Total', value: rt, clear: { totMin: '', totMax: '' } });
        return a;
    }, [f, opciones]);

    // ---------- Columnas ----------
    const moneyCols = (base) => [
        { key: 'hon', label: 'Honorarios', num: true, render: (g) => peso(g.hon) },
        { key: 'gto', label: 'Gastos', num: true, render: (g) => peso(g.gto) },
        { key: 'total', label: 'Total', num: true, render: (g) => <b>{peso(g.total)}</b> },
        { key: 'pct', label: '%', num: true, sortValue: (g) => g.total, render: (g) => <span className={styles.pctBadge}>{fmtPct(g.total, base)}</span> },
    ];

    const rpColumns = [
        { key: 'fecha', label: 'Fecha', sortValue: (v) => v.r.fecha || '', render: (v) => fmtDate(v.r.fecha) },
        { key: 'paciente', label: 'Paciente', wrap: true, sortValue: (v) => pacName(v.r), render: (v) => (<span title={v.r.paciente?.dni || ''}>{pacName(v.r)}{v.r.esLab ? ' 🧪' : ''}</span>) },
        { key: 'medico', label: 'Médico', wrap: true, sortValue: (v) => medName(v.r), render: (v) => (v.esRx ? <span>Pidió: {medName(v.r)}</span> : medName(v.r)) },
        { key: 'np', label: 'Práct.', num: true, sortValue: (v) => v.practicas.length, render: (v) => v.practicas.length },
        { key: 'nl', label: '🧪', num: true, sortValue: (v) => v.labs.length, render: (v) => v.labs.length },
        { key: 'hon', label: 'Honorarios', num: true, sortValue: (v) => v.hon, render: (v) => (
            <>
                {peso(v.hon)}
                {v.rxAparte > 0 && <div className={styles.notaRx}>RX a {RX_DOCTOR}: {peso(v.rxAparte)}</div>}
            </>
        ) },
        { key: 'gto', label: 'Gastos', num: true, sortValue: (v) => v.gto, render: (v) => (v.esRx ? <span className={styles.notaRx}>Queda en quien pidió</span> : peso(v.gto)) },
        { key: 'total', label: 'Total', num: true, sortValue: (v) => v.total, render: (v) => <b>{peso(v.total)}</b> },
        { key: 'impreso', label: '🖨️', num: true, sortValue: (v) => (v.r.impreso ? 1 : 0), render: (v) => (v.r.impreso ? '✅' : '⬜') },
    ];

    // modo 'rx': vista de RX_DOCTOR (solo el honorario de la RX); 'pidio': vista del médico
    // que pidió la RP (el honorario de la RX no es suyo).
    const montosPractica = (p, rConvenio, modo) => {
        const calc = calcPractice(p, convenios, nacional, aoter, rConvenio);
        if (modo === 'rx') return { ...calc, gto: null, total: calc.hon };
        if (modo === 'pidio' && esRx(p)) return { ...calc, honRx: calc.hon, hon: 0, total: calc.gto };
        return calc;
    };
    const buildPracticaColumns = (rConvenio, modo) => [
        { key: 'codigo', label: 'Código', render: (p) => <span className={styles.codeCell}>{codLabel(p)}</span> },
        { key: 'descripcion', label: 'Descripción', wrap: true, render: (p) => p.descripcion },
        { key: 'hon', label: 'Honorarios', num: true, render: (p) => {
            const calc = montosPractica(p, rConvenio, modo);
            return (
                <div>
                    {peso(calc.hon)}
                    {calc.honRx > 0 && <div className={styles.notaRx}>RX a {RX_DOCTOR}: {peso(calc.honRx)}</div>}
                    {calc.qgal > 0 && <div style={{ fontSize: '0.8em', opacity: 0.7 }}>Gal: {calc.qgal}</div>}
                </div>
            );
        }},
        { key: 'gto', label: 'Gastos', num: true, render: (p) => {
            const calc = montosPractica(p, rConvenio, modo);
            if (calc.gto == null) return <span className={styles.notaRx}>Queda en quien pidió</span>;
            return (
                <div>
                    {peso(calc.gto)}
                    {calc.gtoBase > 0 && <div style={{ fontSize: '0.8em', opacity: 0.7 }}>Gto: {calc.gtoBase}</div>}
                    {(p.insumos || []).length > 0 && <div style={{ fontSize: '0.8em', color: '#b45309' }}>+ Insumos</div>}
                </div>
            );
        }},
        { key: 'total', label: 'Total', num: true, render: (p) => <b>{peso(montosPractica(p, rConvenio, modo).total)}</b> },
    ];

    const rpFooter = [
        <b key="t">Total ({totales.rps})</b>, '', '', '', '',
        <b key="h">{peso(totales.hon)}</b>,
        <b key="g">{peso(totales.gto)}</b>,
        <b key="tt">{peso(totales.total)}</b>, '',
    ];

    const groupFooter = (first) => [
        <b key="a">{first}</b>,
        <b key="b">{totales.rps}</b>,
        <b key="c">{peso(totales.hon)}</b>,
        <b key="d">{peso(totales.gto)}</b>,
        <b key="e">{peso(totales.total)}</b>,
        <b key="f">100%</b>,
    ];

    const groupCols = (label, extra) => [
        { key: 'nombre', label, wrap: true, sortValue: (g) => g.nombre, render: (g) => (
            <>
                <b>{g.nombre}</b>
                {g.esRx && (
                    <>
                        <div className={styles.notaRx}>Honorarios de RX; el gasto queda en el médico que pidió la RP</div>
                        <ul className={styles.rxPorMedico}>
                            {g.porMedico.map((m) => (
                                <li key={m.key}>
                                    <span>Honorarios <b>{peso(m.hon)}</b></span>
                                    <span>RX pedidas por Dr/a. {m.nombre} ({m.cantidad} RP)</span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </>
        ) },
        ...(extra ? [extra] : []),
        { key: 'cantidad', label: 'RPs', num: true, render: (g) => g.cantidad },
        ...moneyCols(totales.total),
    ];

    // ---------- Acciones ----------
    const abrirBlob = (html, type = 'text/html;charset=utf-8') => {
        const url = URL.createObjectURL(new Blob([html], { type }));
        const w = window.open(url, '_blank');
        if (!w) { URL.revokeObjectURL(url); notify('⚠️ Habilitá las ventanas emergentes para poder imprimir.'); return; }
        w.focus();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };

    const exportCsv = () => {
        const head = ['Fecha', 'Paciente', 'DNI', 'Médico', 'Convenio', 'Tipo', 'Prácticas', 'Labs', 'Honorarios', 'Gastos', 'Total', 'Impresa'];
        const lines = rows
            .slice()
            .sort((a, b) => (b.r.fecha || '').localeCompare(a.r.fecha || ''))
            .map((v) => [
                fmtDate(v.r.fecha), pacName(v.r), v.r.paciente?.dni || '', medName(v.r), convName(v.r),
                v.r.esLab ? 'Laboratorio' : 'Prácticas', v.practicas.length, v.labs.length,
                Math.round(v.hon), Math.round(v.gto), Math.round(v.total), v.r.impreso ? 'Sí' : 'No',
            ].map(csvCell).join(';'));
        const csv = '\uFEFF' + [head.map(csvCell).join(';'), ...lines].join('\r\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `estadisticas-rp-${toISO(new Date())}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };

    const copiarFiltros = async () => {
        const txt = activeFilters.map((a) => `${a.label}: ${a.value}`).join('\n') || 'Sin filtros';
        try {
            await navigator.clipboard.writeText(txt);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch {}
    };

    // ---------- Informe ----------
    const buildPrintData = () => {
        const sections = [];
        const gCols = (first) => [
            { label: first, wrap: true }, { label: 'RPs', num: true },
            { label: 'Honorarios', num: true }, { label: 'Gastos', num: true },
            { label: 'Total', num: true }, { label: '%', num: true },
        ];
        const gRow = (g) => [g.nombre, String(g.cantidad), peso(g.hon), peso(g.gto), peso(g.total), fmtPct(g.total, totales.total)];
        const gFoot = (t) => [t, String(totales.rps), peso(totales.hon), peso(totales.gto), peso(totales.total), '100%'];

        if (printOpts.meses) sections.push({ title: 'Totales por mes', columns: gCols('Mes'), rows: [...meses].sort((a, b) => b.key.localeCompare(a.key)).map(gRow), footer: gFoot('Total') });
        if (printOpts.medicos) {
            const filasMed = [];
            [...medicos].sort((a, b) => b.total - a.total).forEach((g) => {
                filasMed.push(gRow(g));
                // Debajo del Dr. RX: honorarios de cada médico que pidió la RX
                (g.porMedico || []).forEach((m) => filasMed.push([
                    `↳ Honorarios ${peso(m.hon)} · RX pedidas por Dr/a. ${m.nombre}`, String(m.cantidad), peso(m.hon), '', '', '',
                ]));
            });
            sections.push({
                title: 'Por médico',
                subtitle: medicos.some((g) => g.esRx) ? `En las RX el honorario es del Dr. ${RX_DOCTOR} (debajo, qué médico pidió cada RX) y el gasto queda en el médico que pidió la RP.` : undefined,
                columns: gCols('Médico'), rows: filasMed, footer: gFoot('Total'), highlight: true,
            });
        }
        if (printOpts.pacientes) sections.push({
            title: 'Por paciente', columns: gCols('Paciente'),
            rows: [...pacientes].sort((a, b) => b.total - a.total).map((g) => { const r = gRow(g); r[0] = g.dni ? `${g.nombre} (${g.dni})` : g.nombre; return r; }),
            footer: gFoot('Total'),
        });
        if (printOpts.convenios) sections.push({ title: 'Por convenio', columns: gCols('Convenio'), rows: [...conveniosGroup].sort((a, b) => b.total - a.total).map(gRow), footer: gFoot('Total') });
        if (printOpts.practicas) sections.push({
            title: 'Por práctica / código',
            columns: [{ label: 'Código' }, { label: 'Descripción', wrap: true }, { label: 'Veces', num: true }, { label: 'Honorarios', num: true }, { label: 'Gastos', num: true }, { label: 'Total', num: true }, { label: '%', num: true }],
            rows: [...codigos].sort((a, b) => b.cantidad - a.cantidad).slice(0, f.topN).map((c) => [c.codigo, c.nombre, String(c.cantidad), peso(c.hon), peso(c.gto), peso(c.total), fmtPct(c.cantidad, totalVecesCodigos)]),
            subtitle: codigos.length > f.topN ? `Top ${f.topN} de ${codigos.length}` : undefined,
            footer: ['Total', '', String(totalVecesCodigos), peso(totales.hon), peso(totales.gto), peso(totales.total), '100%'],
        });
        if (printOpts.detalle) sections.push({
            title: `Listado de RPs (${rows.length})`,
            columns: [{ label: 'Fecha' }, { label: 'Paciente', wrap: true }, { label: 'Médico', wrap: true }, { label: 'Pr.', num: true }, { label: 'Lab', num: true }, { label: 'Honorarios', num: true }, { label: 'Gastos', num: true }, { label: 'Total', num: true }],
            rows: rows.slice().sort((a, b) => (b.r.fecha || '').localeCompare(a.r.fecha || '')).map((v) => [fmtDate(v.r.fecha), pacName(v.r), medName(v.r), String(v.practicas.length), String(v.labs.length), peso(v.hon), peso(v.gto), peso(v.total)]),
            footer: ['Total', '', '', '', '', peso(totales.hon), peso(totales.gto), peso(totales.total)],
        });

        const kpis = printOpts.resumen ? [
            { label: 'RPs', value: String(totales.rps), sub: `${totales.pacientes} paciente(s) · ${totales.medicos} médico(s)` },
            { label: 'Honorarios', value: peso(totales.hon), sub: `${fmtPct(totales.hon, totales.total)} del total`, accent: '#44794d' },
            { label: 'Gastos clínicos', value: peso(totales.gto), sub: `${fmtPct(totales.gto, totales.total)} del total`, accent: '#b45309' },
            { label: 'Total', value: peso(totales.total), sub: totales.rps ? `Prom. ${peso(totales.total / totales.rps)} / RP` : '', accent: '#0f172a' },
        ] : [];

        const resumen = {
            rps: totales.rps, pacientes: totales.pacientes, medicos: totales.medicos,
            practicas: totalVecesCodigos,
            promedio: totales.rps ? peso(totales.total / totales.rps) : '$ 0',
            rango: f.desde || f.hasta ? `${f.desde ? fmtDate(f.desde) : '…'} → ${f.hasta ? fmtDate(f.hasta) : '…'}` : 'Todo el historial',
        };

        return { sections, kpis, resumen };
    };

    const abrirPreview = () => {
        const data = buildPrintData();
        if (!data.sections.length && !data.kpis.length) { notify('Elegí al menos una sección para imprimir.'); return; }
        setPrintPreview(data);
    };

    const confirmarImpresion = () => {
        if (!printPreview) return;
        const { sections, kpis, resumen } = printPreview;
        abrirBlob(buildStatsPrintHtml({
            logoSrc: `${window.location.origin}/logo.png`,
            filtros: activeFilters.map((a) => ({ label: a.label, value: a.value })),
            kpis, resumen, sections,
            observaciones: printObs.trim(),
        }));
        setPrintPreview(null);
        setPrintOpen(false);
        setPrintObs('');
    };

    // ---------- Keyboard shortcuts ----------
    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                document.querySelector(`.${styles.tableSearchInput}`)?.focus();
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
                e.preventDefault();
                setPrintOpen(true);
            }
            if (e.key === 'Escape') {
                if (printPreview) setPrintPreview(null);
                else if (printOpen) setPrintOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [printOpen, printPreview]);

    // ---------- Render ----------
    if (historial.length === 0) {
        return (
            <section className={styles.stats} data-theme={theme}>
                <div className={styles.empty}>
                    <div className={styles.emptyIcon}>📊</div>
                    <h3 className={styles.emptyTitle}>Todavía no hay RPs guardadas</h3>
                    <p className={styles.emptyText}>Guardá al menos una RP desde la pestaña <b>Nueva RP</b> para ver las estadísticas.</p>
                </div>
            </section>
        );
    }

    const VISTAS = [
        ['meses', `📅 Meses`, meses.length],
        ['medicos', `🩺 Médicos`, medicos.length],
        ['pacientes', `👤 Pacientes`, pacientes.length],
        ['practicas', `🔝 Prácticas`, codigos.length],
        ['detalle', `📋 RPs`, rows.length],
    ];

    const codigosTop = codigos.slice(0, f.topN);
    const medicosTop = medicos.slice(0, f.topN);
    const pacientesTop = pacientes.slice(0, f.topN);


    return (
        <section className={styles.stats} data-theme={theme}>
            {/* ================= HEADER ================= */}
            <div className={styles.statsHeader}>
                <div className={styles.statsHeaderLeft}>
                    <h2 className={styles.statsTitle}>📊 Panel de estadísticas</h2>
                    <span className={styles.statsSubtitle}>{rows.length} de {historial.length} RPs analizadas</span>
                </div>
                <div className={styles.statsHeaderRight}>
                    <PresetFilters currentFilter={f} onApply={(p) => setF({ ...FILTROS_INICIALES, ...p })} />
                    <button type="button" className={styles.btnGhost} onClick={copiarFiltros} title="Copiar los filtros activos como texto">
                        {copied ? <><Check size={15} aria-hidden="true" /> Copiado</> : <><Copy size={15} aria-hidden="true" /> Copiar filtros</>}
                    </button>
                    <button type="button" className={`${styles.btnGhost} ${styles.switchBtn}`} onClick={() => setCompare((v) => !v)} aria-pressed={compare} title="Muestra en los indicadores la diferencia con el período anterior de igual duración">
                        <TrendingUp size={15} aria-hidden="true" /> Comparar con período anterior
                        <span className={styles.switchTrack} aria-hidden="true"><span className={styles.switchThumb} /></span>
                    </button>
                    <button type="button" className={`${styles.btnGhost} ${styles.iconBtn}`} onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))} title={theme === 'light' ? 'Tema oscuro' : 'Tema claro'} aria-label={theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}>
                        {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
                    </button>
                </div>
            </div>

            {/* ================= FILTROS ================= */}
            <div className={`${styles.filtersPanel} ${collapsed ? styles.filtersPanelCollapsed : ''}`}>
                <div className={styles.filtersHeader}>
                    <button type="button" className={styles.filtersToggle} onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed}>
                        <span className={`${styles.filtersToggleArrow} ${collapsed ? styles.filtersToggleArrowCollapsed : ''}`} aria-hidden="true">▾</span>
                        <Filter size={16} aria-hidden="true" />
                        <span className={styles.filtersToggleLabel}>Filtros</span>
                        {activeFilters.length > 0 && (
                            <span className={styles.filtersActivos}>{activeFilters.length} activo{activeFilters.length === 1 ? '' : 's'}</span>
                        )}
                    </button>
                    <span className={styles.filtersCount}>{rows.length} de {historial.length} RPs</span>
                    {activeFilters.length > 0 && (
                        <button type="button" className={styles.btnGhost} onClick={() => setF(FILTROS_INICIALES)}><X size={14} aria-hidden="true" /> Limpiar todo</button>
                    )}
                </div>

                {!collapsed && (
                    <>
                        <div className={styles.filterGrid}>
                            <FechaFilter desde={f.desde} hasta={f.hasta} onChange={({ desde, hasta }) => patch({ desde, hasta })} />
                            <div className={styles.filterGroup}>
                                <div className={styles.filterGroupTitle}><Users size={14} aria-hidden="true" /> Médico, paciente y práctica</div>
                                <MultiSelect icon={<Stethoscope size={15} />} labelAll="Todos los médicos" placeholder="Buscar médico…" items={opciones.medicos} selected={f.medicos} onChange={(v) => patch({ medicos: v })} />
                                <MultiSelect icon={<User size={15} />} labelAll="Todos los pacientes" placeholder="Buscar paciente o DNI…" items={opciones.pacientes} selected={f.pacientes} onChange={(v) => patch({ pacientes: v })} />
                                <MultiSelect icon={<ClipboardList size={15} />} labelAll="Todas las prácticas" placeholder="Buscar código o descripción…" items={opciones.codigos} selected={f.codigos} onChange={(v) => patch({ codigos: v })} />
                                {f.codigos.length > 0 && (
                                    <label className={styles.checkInline}>
                                        <input type="checkbox" checked={f.soloFiltradas} onChange={(e) => patch({ soloFiltradas: e.target.checked })} />
                                        Sumar solo los montos de las prácticas filtradas
                                    </label>
                                )}
                            </div>
                            <div className={styles.filterGroup}>
                                <div className={styles.filterGroupTitle}><SlidersHorizontal size={14} aria-hidden="true" /> Tipo, impresión y convenio</div>
                                <select className={styles.select} aria-label="Tipo de RP" value={f.tipo} onChange={(e) => patch({ tipo: e.target.value })}>
                                    <option value="todos">Prácticas y laboratorio</option>
                                    <option value="rp">Solo prácticas</option>
                                    <option value="lab">Solo laboratorio</option>
                                </select>
                                <select className={styles.select} aria-label="Impresión" value={f.impreso} onChange={(e) => patch({ impreso: e.target.value })}>
                                    <option value="todos">Impresas y sin imprimir</option>
                                    <option value="si">Solo impresas</option>
                                    <option value="no">Solo sin imprimir</option>
                                </select>
                                <select className={styles.select} aria-label="Convenio" value={f.convenio} onChange={(e) => patch({ convenio: e.target.value })}>
                                    <option value="todos">Todos los convenios</option>
                                    {opciones.convenios.map((c) => (<option key={c} value={c}>{c}</option>))}
                                </select>
                            </div>
                            <MontosFilter filas={[
                                { label: 'Honorarios', minVal: f.honMin, maxVal: f.honMax, onMin: (v) => patch({ honMin: v }), onMax: (v) => patch({ honMax: v }) },
                                { label: 'Gastos', minVal: f.gtoMin, maxVal: f.gtoMax, onMin: (v) => patch({ gtoMin: v }), onMax: (v) => patch({ gtoMax: v }) },
                                { label: 'Total', minVal: f.totMin, maxVal: f.totMax, onMin: (v) => patch({ totMin: v }), onMax: (v) => patch({ totMax: v }) },
                            ]} />
                        </div>

                        {activeFilters.length > 0 && (
                            <div className={styles.chipsRow}>
                                {activeFilters.map((a) => (
                                    <span key={a.id} className={styles.filterChip}>
                                        <b>{a.label}:</b> {a.value}
                                        <button type="button" onClick={() => patch(a.clear)} title="Quitar filtro" aria-label={`Quitar filtro ${a.label}`}>×</button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* ================= CONVENIO ================= */}
            <p className={styles.convenioNota} role="status">
                <Info size={15} aria-hidden="true" className={styles.convenioNotaIcon} />
                {cargandoValores ? (
                    <>Cargando convenios y nomencladores para calcular los montos…</>
                ) : (
                    <>
                        Montos calculados como en Facturación, con el convenio de cada RP
                        {conveniosUsados.length > 0 && (
                            <>: {conveniosUsados.map(([k, n], i) => (
                                <Fragment key={k}>
                                    {i > 0 && ' · '}
                                    <strong>{nombreConvenio(k)}</strong> ({n} RP{n === 1 ? '' : 's'})
                                </Fragment>
                            ))}</>
                        )}
                        . Vigente: <strong>{nombreConvenio(vigente)}</strong>.
                    </>
                )}
            </p>

            {/* ================= KPIs ================= */}
            <div className={styles.kpiGrid}>
                <KpiCard destacado icon={<Receipt size={15} />} label="Total facturado" value={peso(totales.total)} sub={totales.rps ? `Promedio ${peso(totales.total / totales.rps)} por RP` : 'Sin RPs en el período'} trend={trend(totales.total, totalesPrev.total)}>
                    <Composicion hon={totales.hon} gto={totales.gto} />
                </KpiCard>
                <KpiCard marca={styles.serieHon} label="Honorarios" value={peso(totales.hon)} sub={`${fmtPct(totales.hon, totales.total)} del total`} trend={trend(totales.hon, totalesPrev.hon)} />
                <KpiCard marca={styles.serieGto} label="Gastos clínicos" value={peso(totales.gto)} sub={`${fmtPct(totales.gto, totales.total)} del total`} trend={trend(totales.gto, totalesPrev.gto)} />
                <KpiCard icon={<FileText size={15} />} label="RPs" value={totales.rps.toLocaleString('es-AR')} sub={`${totales.pacientes} paciente${totales.pacientes === 1 ? '' : 's'} · ${totales.medicos} médico${totales.medicos === 1 ? '' : 's'}`} trend={trend(totales.rps, totalesPrev.rps)} />
                <KpiCard texto icon={<Stethoscope size={15} />} label="Médico con más facturación" value={topMedico?.nombre || 'Sin datos'} sub={topMedico ? `${peso(topMedico.total)} · ${topMedico.cantidad} RP` : ''} />
                <KpiCard texto icon={<ClipboardList size={15} />} label="Práctica más pedida" value={topCodigo ? `${topCodigo.codigo}${topCodigo.nombre ? ` · ${topCodigo.nombre}` : ''}` : 'Sin datos'} sub={topCodigo ? `${topCodigo.cantidad} ${topCodigo.cantidad === 1 ? 'vez' : 'veces'}` : ''} />
            </div>

            {/* ================= INSIGHTS ================= */}
            <Insights rows={rows} totales={totales} medicos={medicos} codigos={codigos} meses={meses} />

            {/* ================= CHARTS ================= */}
            <div className={styles.chartsGrid}>
                <div className={`${styles.chartCard} ${styles.chartAncho}`}>
                    <h4 className={styles.chartTitle}><BarChart3 size={16} aria-hidden="true" /> Facturación por mes</h4>
                    <MesesChart meses={meses} />
                </div>
                <div className={styles.chartCard}>
                    <h4 className={styles.chartTitle}><Stethoscope size={16} aria-hidden="true" /> Médicos con más facturación <span className={styles.chartSub}>Top 5</span></h4>
                    <Ranking titulo="Médicos con más facturación" items={medicos} subFn={(m) => (m.esRx ? `RX pedidas por ${m.porMedico.map((x) => `${x.nombre} ${peso(x.hon)}`).join(' · ')}` : `${m.cantidad} RP · ${fmtPct(m.total, totales.total)} del total`)} />
                </div>
                <div className={styles.chartCard}>
                    <h4 className={styles.chartTitle}><ClipboardList size={16} aria-hidden="true" /> Prácticas más pedidas <span className={styles.chartSub}>Top 5</span></h4>
                    <Ranking titulo="Prácticas más pedidas" items={codigos} valueKey="cantidad" labelKey="codigo" subFn={(c) => c.nombre} formatValue={(v) => `${v} ${v === 1 ? 'vez' : 'veces'}`} />
                </div>
                <div className={styles.chartCard}>
                    <h4 className={styles.chartTitle}><User size={16} aria-hidden="true" /> Pacientes con más facturación <span className={styles.chartSub}>Top 5</span></h4>
                    <Ranking titulo="Pacientes con más facturación" items={pacientes} subFn={(p) => `${p.dni ? `DNI ${p.dni} · ` : ''}${p.cantidad} RP`} />
                </div>
            </div>

            {/* ================= STICKY ACTIONS ================= */}
            <div className={styles.stickyActions}>
                <div className={styles.statsActions}>
                    <label className={styles.inlineControl}>
                        Top N:
                        <select className={styles.select} value={f.topN} onChange={(e) => patch({ topN: Number(e.target.value) })}>
                            {[10, 20, 50, 100, 200].map((n) => (<option key={n} value={n}>{n}</option>))}
                        </select>
                    </label>
                    <div className={styles.tableSearchWrap}>
                        <span className={styles.tableSearchIcon}>🔍</span>
                        <input
                            className={`${styles.input} ${styles.tableSearchInput}`}
                            placeholder="Buscar en tablas… (Ctrl+F)"
                            value={tableSearch}
                            onChange={(e) => setTableSearch(e.target.value)}
                        />
                        {tableSearch && (
                            <button className={styles.tableSearchClear} onClick={() => setTableSearch('')} title="Limpiar">×</button>
                        )}
                    </div>
                    <button className={styles.btnPrimary} onClick={() => setPrintOpen(true)} disabled={rows.length === 0}>
                        🖨️ Imprimir informe
                    </button>
                    <button className={styles.btnGhost} onClick={exportCsv} disabled={rows.length === 0}>
                        📤 Exportar CSV
                    </button>
                </div>
            </div>

            {/* ================= TABS VISTAS ================= */}
            <div className={styles.tabs}>
                {VISTAS.map(([id, label, count]) => (
                    <button
                        key={id}
                        className={`${styles.tab} ${vista === id ? styles.tabActive : ''}`}
                        onClick={() => setVista(id)}
                    >
                        {label} <span className={styles.tabCount}>{count}</span>
                    </button>
                ))}
            </div>

            <div className={styles.tableBlock}>
                {rows.length === 0 ? (
                    <div className={styles.emptyStateSmall}>
                        <div className={styles.emptyIcon}>🔍</div>
                        <p className={styles.emptyMsg}>No hay RPs que coincidan con los filtros.</p>
                        <button className={styles.btnGhost} onClick={() => setF(FILTROS_INICIALES)}>✕ Limpiar filtros</button>
                    </div>
                ) : vista === 'meses' ? (
                    <DataTable
                        columns={groupCols('Mes')} rows={meses} rowKey={(g) => g.key}
                        defaultSort={{ key: 'nombre', dir: 'desc' }} footer={groupFooter('Total')}
                        search={tableSearch}
                        renderDetail={(g) => (
                            <DataTable
                                columns={rpColumns}
                                rows={g.rps}
                                rowKey={(v) => v.r.id}
                                defaultSort={{ key: 'fecha', dir: 'desc' }}
                                pageSize={50}
                                renderDetail={(v) => (
                                    <DataTable
                                        columns={buildPracticaColumns(v.r.convenio)}
                                        rows={v.practicas}
                                        rowKey={(p) => p.id || `${p.codigo}-${Math.random()}`}
                                        defaultSort={{ key: 'codigo', dir: 'asc' }}
                                    />
                                )}
                            />
                        )}
                    />
                ) : vista === 'medicos' ? (
                    <DataTable
                        columns={groupCols('Médico')} rows={medicosTop} rowKey={(g) => g.key}
                        defaultSort={{ key: 'total', dir: 'desc' }} footer={groupFooter('Total')}
                        search={tableSearch}
                        renderDetail={(g) => (
                            <DataTable
                                columns={rpColumns}
                                rows={g.rps}
                                rowKey={(v) => v.r.id}
                                defaultSort={{ key: 'fecha', dir: 'desc' }}
                                pageSize={50}
                                renderDetail={(v) => (
                                    <DataTable
                                        columns={buildPracticaColumns(v.r.convenio, v.esRx ? 'rx' : v.rxAparte ? 'pidio' : null)}
                                        rows={v.practicas}
                                        rowKey={(p) => p.id || `${p.codigo}-${Math.random()}`}
                                        defaultSort={{ key: 'codigo', dir: 'asc' }}
                                    />
                                )}
                            />
                        )}
                    />
                ) : vista === 'pacientes' ? (
                    <DataTable
                        columns={groupCols('Paciente', { key: 'dni', label: 'DNI', sortValue: (g) => g.dni, render: (g) => g.dni || '—' })}
                        rows={pacientesTop} rowKey={(g) => g.key}
                        defaultSort={{ key: 'total', dir: 'desc' }}
                        footer={[<b key="a">Total</b>, '', <b key="b">{totales.rps}</b>, <b key="c">{peso(totales.hon)}</b>, <b key="d">{peso(totales.gto)}</b>, <b key="e">{peso(totales.total)}</b>, <b key="f">100%</b>]}
                        search={tableSearch}
                        renderDetail={(g) => (
                            <DataTable
                                columns={rpColumns}
                                rows={g.rps}
                                rowKey={(v) => v.r.id}
                                defaultSort={{ key: 'fecha', dir: 'desc' }}
                                pageSize={50}
                                renderDetail={(v) => (
                                    <DataTable
                                        columns={buildPracticaColumns(v.r.convenio)}
                                        rows={v.practicas}
                                        rowKey={(p) => p.id || `${p.codigo}-${Math.random()}`}
                                        defaultSort={{ key: 'codigo', dir: 'asc' }}
                                    />
                                )}
                            />
                        )}
                    />
                ) : vista === 'practicas' ? (
                    <DataTable
                        columns={[
                            { key: 'codigo', label: 'Código', sortValue: (c) => c.codigo, render: (c) => <span className={styles.codeCell}>{c.codigo}</span> },
                            { key: 'nombre', label: 'Descripción', wrap: true, sortValue: (c) => c.nombre, render: (c) => c.nombre },
                            { key: 'origen', label: 'Origen', sortValue: (c) => c.origen, render: (c) => c.origen },
                            { key: 'cantidad', label: 'Veces', num: true, render: (c) => c.cantidad },
                            { key: 'hon', label: 'Honorarios', num: true, render: (c) => peso(c.hon) },
                            { key: 'gto', label: 'Gastos', num: true, render: (c) => peso(c.gto) },
                            { key: 'total', label: 'Total', num: true, render: (c) => <b>{peso(c.total)}</b> },
                            { key: 'pct', label: '% veces', num: true, sortValue: (c) => c.cantidad, render: (c) => (<span className={styles.pctBadge}>{fmtPct(c.cantidad, totalVecesCodigos)}</span>) },
                        ]}
                        rows={codigosTop} rowKey={(c) => c.key}
                        defaultSort={{ key: 'cantidad', dir: 'desc' }}
                        footer={['', <b key="a">Total</b>, '', <b key="b">{totalVecesCodigos}</b>, <b key="c">{peso(totales.hon)}</b>, <b key="d">{peso(totales.gto)}</b>, <b key="e">{peso(totales.total)}</b>, '']}
                        search={tableSearch}
                    />
                ) : (
                    <DataTable
                        columns={rpColumns}
                        rows={rows}
                        rowKey={(v) => v.r.id}
                        defaultSort={{ key: 'fecha', dir: 'desc' }}
                        footer={rpFooter}
                        search={tableSearch}
                        renderDetail={(v) => (
                            <DataTable
                                columns={buildPracticaColumns(v.r.convenio)}
                                rows={v.practicas}
                                rowKey={(p) => p.id || `${p.codigo}-${Math.random()}`}
                                defaultSort={{ key: 'codigo', dir: 'asc' }}
                            />
                        )}
                    />
                )}
            </div>

            {/* ================= MODAL CONFIG IMPRESIÓN ================= */}
            {printOpen && !printPreview && (
                <div className={styles.modalOverlay} onClick={() => setPrintOpen(false)}>
                    <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
                        <div className={styles.modalHeader}>
                            <h3 className={styles.modalTitle}>🖨️ Configurar informe</h3>
                            <button className={styles.modalClose} onClick={() => setPrintOpen(false)}>✕</button>
                        </div>
                        <div className={styles.modalBody}>
                            <p className={styles.modalHelp}>
                                Usa los filtros actuales ({activeFilters.length ? `${activeFilters.length} activo(s)` : 'sin filtros'}) y {rows.length} RP(s). Elegí qué secciones incluir:
                            </p>
                            <div className={styles.printOptions}>
                                {PRINT_SECTIONS.map((s) => (
                                    <label key={s.id} className={styles.checkInline}>
                                        <input type="checkbox" checked={!!printOpts[s.id]} onChange={(e) => setPrintOpts((p) => ({ ...p, [s.id]: e.target.checked }))} />
                                        {s.label}
                                    </label>
                                ))}
                            </div>
                            <label className={styles.label} style={{ marginTop: '3mm' }}>Observaciones (opcional)</label>
                            <textarea className={styles.textarea} rows={2} placeholder="Ej: Informe para presentar en reunión de dirección…" value={printObs} onChange={(e) => setPrintObs(e.target.value)} />
                            <div className={styles.modalSummary}>Total: <b>{peso(totales.total)}</b> · Honorarios <b>{peso(totales.hon)}</b> · Gastos <b>{peso(totales.gto)}</b></div>
                        </div>
                        <div className={styles.modalFooter}>
                            <button className={styles.btnGhost} onClick={() => setPrintOpen(false)}>Cancelar</button>
                            <button className={styles.btnPrimary} onClick={abrirPreview}>👁️ Previsualizar</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ================= MODAL PREVIEW ================= */}
            {printPreview && (
                <div className={styles.modalOverlay} onClick={() => setPrintPreview(null)}>
                    <div className={`${styles.modalCard} ${styles.modalCardWide}`} onClick={(e) => e.stopPropagation()}>
                        <div className={styles.modalHeader}>
                            <h3 className={styles.modalTitle}>👁️ Previsualización del informe</h3>
                            <button className={styles.modalClose} onClick={() => setPrintPreview(null)}>✕</button>
                        </div>
                        <div className={styles.modalBody}>
                            <div className={styles.previewSummary}>
                                {printPreview.kpis.length > 0 && (
                                    <div className={styles.previewKpis}>
                                        {printPreview.kpis.map((k, i) => (
                                            <div key={i} className={styles.previewKpi}>
                                                <div className={styles.previewKpiLabel}>{k.label}</div>
                                                <div className={styles.previewKpiValue}>{k.value}</div>
                                                {k.sub && <div className={styles.previewKpiSub}>{k.sub}</div>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className={styles.previewSections}>
                                    {printPreview.sections.map((s, i) => (
                                        <div key={i} className={styles.previewSection}>
                                            <b>{s.title}</b>
                                            <span>{s.rows.length} fila(s)</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <div className={styles.modalFooter}>
                            <button className={styles.btnGhost} onClick={() => setPrintPreview(null)}>← Volver</button>
                            <button className={styles.btnPrimary} onClick={confirmarImpresion}>🖨️ Generar e imprimir</button>
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
}