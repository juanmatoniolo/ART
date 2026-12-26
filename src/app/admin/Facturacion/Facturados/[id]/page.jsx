'use client';
import { notify } from "@/lib/notify";

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ref, get } from 'firebase/database';
import { db } from '@/lib/firebase';
import { money, parseNumber } from '../../utils/calculos';
import styles from './facturadoss.module.css';
import { useReactToPrint } from 'react-to-print';
import getArtImage from '../lib/artImages';
import { useFirma, loadFirma } from '@/lib/firmas';

// ─────────────────────────────────────────────────────────────────────────────
//  Ruta de la firma institucional (Clínica de la Unión)
// ─────────────────────────────────────────────────────────────────────────────
// Archivo de la firma: se pide a la API protegida /api/firmas (ver lib/firmas.js)
const FIRMA_CLINICA = 'CLINICA.jpeg';

// ─────────────────────────────────────────────────────────────────────────────
//  Función para formatear DNI con puntos o CUIL con guiones
// ─────────────────────────────────────────────────────────────────────────────
const formatDNI = (dni) => {
  if (!dni || dni === '—') return '—';
  const digits = String(dni).replace(/\D/g, '');
  if (digits.length === 0) return '—';

  if (digits.length === 7 || digits.length === 8) {
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  } else if (digits.length === 11) {
    const part1 = digits.slice(0, 2);
    const part2 = digits.slice(2, 4);
    const part3 = digits.slice(4, 7);
    const part4 = digits.slice(7, 10);
    const check = digits.slice(10, 11);
    return `${part1}-${part2}.${part3}.${part4}-${check}`;
  } else {
    return dni;
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  Funciones auxiliares
// ─────────────────────────────────────────────────────────────────────────────
const safeNum = (v) => {
  const n = typeof v === 'number' ? v : parseNumber(v);
  return Number.isFinite(n) ? n : 0;
};

function ShortText({ text, max = 30 }) {
  const [open, setOpen] = useState(false);
  const str = String(text ?? '');
  const isLong = str.length > max;

  if (!isLong) return <span>{str || '—'}</span>;

  return (
    <span className={styles.shortWrap}>
      <span className={styles.shortText}>{open ? str : `${str.slice(0, max)}…`}</span>
      <button type="button" className={styles.moreBtn} onClick={() => setOpen((v) => !v)}>
        {open ? 'ver menos' : 'ver más'}
      </button>
    </span>
  );
}

const truncate = (str, max = 40) => {
  if (!str) return '—';
  const s = String(str);
  return s.length > max ? s.slice(0, max) + '…' : s;
};

// ─────────────────────────────────────────────────────────────────────────────
//  Mapeo de IVA según ART (para el script de ARCA)
// ─────────────────────────────────────────────────────────────────────────────
const getIvaForArt = (artNombre) => {
  const key = (artNombre || '').toUpperCase().trim();

  // Factura A – IVA 21%
  const iva21Group = new Set([
    'IAPS AP',
    'FEDERACION PATRONAL AP',
    'LA SEGUNDA PERSONAS'
  ]);

  // Factura A – Exento
  const exentoGroup = new Set([
    'IAPS ART',
    'VICTORIA SEGUROS',
    'FEDERACION PATRONAL ART'
  ]);

  // Factura A – IVA 10.5%
  const iva105Group = new Set([
    'COMFYE'
  ]);

  // Factura B – No llevan IVA en la tabla (se comportan como Exento)
  const facturaBGroup = new Set([
    'RECONQUISTA ART',
    'MEDICAR WORK',
    'ASOCIART',
    'LA SEGUNDA ART'
  ]);

  if (iva21Group.has(key)) return '21%';
  if (exentoGroup.has(key) || facturaBGroup.has(key)) return 'Exento';
  if (iva105Group.has(key)) return '10.5%';

  return '21%';
};

// ─────────────────────────────────────────────────────────────────────────────
//  Vista en pantalla (ScreenView)
// ─────────────────────────────────────────────────────────────────────────────
function ScreenView({
  paciente,
  honorPracticas,
  honorCirugias,
  honorLaboratorios,
  gastoPracticas,
  gastoMedicamentos,
  gastoDescartables,
  totalHonor,
  totalGasto,
  totalFactura,
  id,
  estado,
  convenio,
  onPrint,
  onDownloadCsv,
  onPrintMedDescLab,
  onGenerarARCA,
}) {
  const renderTable = (items, columns) => {
    if (items.length === 0) return <div className={styles.emptySmall}>Sin datos.</div>;
    return (
      <div className={`${styles.tableWrap} rt-wrap`}>
        <table className={`${styles.plainTable} rt-stack`}>
          <thead>
            <tr>
              {columns.map((col, idx) => (
                <th key={idx} className={col.className || ''}>{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr key={idx}>
                {columns.map((col, colIdx) => {
                  let content = item[col.field];
                  if (col.field === 'desc') content = <ShortText text={content} max={45} />;
                  else if (col.field === 'total' || col.field === 'unit') content = `$ ${money(item[col.field])}`;
                  else if (col.field === 'unidades') content = item.unidades;
                  const titleCls = col.field === 'desc' ? 'rt-title' : '';
                  return <td key={colIdx} data-label={col.field === 'desc' ? undefined : col.label} className={`${col.className || ''} ${titleCls}`}>{content || '—'}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const honorColumns = [
    { label: 'Código - Práctica', field: 'desc' },
    { label: 'Dr', field: 'origen' },
    { label: 'Cant.', field: 'unidades', className: styles.num },
    { label: 'Valor unit.', field: 'unit', className: styles.num },
    { label: 'Total', field: 'total', className: styles.numStrong }
  ];

  const gastoPracticasColumns = [
    { label: 'Código - Práctica', field: 'desc' },
    { label: 'CdU', field: 'origen' },
    { label: 'Cant.', field: 'unidades', className: styles.num },
    { label: 'Valor unit.', field: 'unit', className: styles.num },
    { label: 'Total', field: 'total', className: styles.numStrong }
  ];

  const medDescColumns = [
    { label: 'Descripción', field: 'desc' },
    { label: 'Cant.', field: 'unidades', className: styles.num },
    { label: 'Valor unit.', field: 'unit', className: styles.num },
    { label: 'Total', field: 'total', className: styles.numStrong }
  ];

  const dniFormateado = formatDNI(paciente?.dni);

  return (
    <>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <div className={styles.titleBlock}>
            <h1 className={styles.title}>
              {estado === 'cerrado' ? '✅ Factura cerrada' : '💾 Borrador'}
            </h1>
            <p className={styles.subtitle}>
              ID: <b>{id}</b> • Convenio: <b>{convenio || '—'}</b>
            </p>
          </div>
          <div className={styles.headerActions}>
            <Link className={styles.btnGhost} href="/admin/Facturacion/Facturados">← Volver</Link>
            <Link className={styles.btnPrimary} href={`/admin/Facturacion/Nuevo?draft=${id}`}>
              ✏️ Editar
            </Link>
            <button className={styles.btn} onClick={onPrint}>🖨️ Imprimir todo</button>
            <button className={styles.btn} onClick={onPrintMedDescLab}>📋 Med+Desc+Lab</button>
            <button className={`${styles.btn} ${styles.btnArca}`} onClick={onGenerarARCA}>📋 ARCA Script</button>
          </div>
        </div>
      </header>

      <div className={styles.patientLine}>
        <span><b>Nombre completo:</b> {paciente?.nombreCompleto || paciente?.nombre || '—'}</span>
        <span><b>DNI:</b> {dniFormateado}</span>
        <span><b>ART:</b> {paciente?.artSeguro || '—'}</span>
        <span><b>Siniestro:</b> {paciente?.nroSiniestro || '—'}</span>
      </div>

      {/* Honorarios Médicos */}
      <details className={styles.plainSection} open>
        <summary className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>HONORARIOS MÉDICOS</h3>
          <span className={styles.sectionHeaderRight}>
            <span className={styles.sectionSubtotal}>Subtotal: $ {money(totalHonor)}</span>
            <span className={styles.chevron} aria-hidden="true">▾</span>
          </span>
        </summary>
        {honorPracticas.length > 0 && (
          <details className={styles.subsection} open>
            <summary className={styles.subsectionTitle}>
              <span>Prácticas</span>
              <span className={styles.subsectionCount}>{honorPracticas.length}</span>
              <span className={styles.chevron} aria-hidden="true">▾</span>
            </summary>
            {renderTable(honorPracticas, honorColumns)}
          </details>
        )}
        {honorCirugias.length > 0 && (
          <details className={styles.subsection} open>
            <summary className={styles.subsectionTitle}>
              <span>CX</span>
              <span className={styles.subsectionCount}>{honorCirugias.length}</span>
              <span className={styles.chevron} aria-hidden="true">▾</span>
            </summary>
            {renderTable(honorCirugias, honorColumns)}
          </details>
        )}
        {honorLaboratorios.length > 0 && (
          <details className={styles.subsection} open>
            <summary className={styles.subsectionTitle}>
              <span>Laboratorio</span>
              <span className={styles.subsectionCount}>{honorLaboratorios.length}</span>
              <span className={styles.chevron} aria-hidden="true">▾</span>
            </summary>
            {renderTable(honorLaboratorios, honorColumns)}
          </details>
        )}
        {honorPracticas.length === 0 && honorCirugias.length === 0 && honorLaboratorios.length === 0 && (
          <div className={styles.emptySmall}>Sin honorarios médicos.</div>
        )}
      </details>

      {/* Gastos Clínicos */}
      <details className={styles.plainSection} open>
        <summary className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>GASTOS CLÍNICOS</h3>
          <span className={styles.sectionHeaderRight}>
            <span className={styles.sectionSubtotal}>Subtotal: $ {money(totalGasto)}</span>
            <span className={styles.chevron} aria-hidden="true">▾</span>
          </span>
        </summary>
        {gastoPracticas.length > 0 && (
          <details className={styles.subsection} open>
            <summary className={styles.subsectionTitle}>
              <span>Prácticas</span>
              <span className={styles.subsectionCount}>{gastoPracticas.length}</span>
              <span className={styles.chevron} aria-hidden="true">▾</span>
            </summary>
            {renderTable(gastoPracticas, gastoPracticasColumns)}
          </details>
        )}
        {(gastoMedicamentos.length > 0 || gastoDescartables.length > 0) && (
          <details className={styles.subsection} open>
            <summary className={styles.subsectionTitle}>
              <span>Medicación y Descartables</span>
              <span className={styles.subsectionCount}>{gastoMedicamentos.length + gastoDescartables.length}</span>
              <span className={styles.chevron} aria-hidden="true">▾</span>
            </summary>
            {renderTable([...gastoMedicamentos, ...gastoDescartables], medDescColumns)}
          </details>
        )}
        {gastoPracticas.length === 0 && gastoMedicamentos.length === 0 && gastoDescartables.length === 0 && (
          <div className={styles.emptySmall}>Sin gastos clínicos.</div>
        )}
      </details>

      <div className={styles.totalBar}>
        <div className={styles.totalLabelBig}>TOTAL FACTURA</div>
        <div className={styles.totalValueBig}>$ {money(totalFactura)}</div>
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Vista de impresión principal (PrintView)
// ─────────────────────────────────────────────────────────────────────────────
const PrintView = React.forwardRef(({
  paciente,
  honorPracticas,
  honorCirugias,
  honorLaboratorios,
  gastoPracticas,
  gastoMedicamentos,
  gastoDescartables,
  totalHonor,
  totalGasto,
  totalFactura,
  subtotalHonorPracticas,
  subtotalHonorCirugias,
  subtotalHonorLaboratorios,
  subtotalGastoPracticas,
  subtotalGastoMedicamentos,
  subtotalGastoDescartables,
  artNombre,
}, ref) => {
  const artImageUrl = getArtImage(artNombre);

  const apellido = paciente?.apellido || '';
  const nombrePaciente = paciente?.nombre || paciente?.nombreCompleto || '';
  const nombreCompleto = (apellido && nombrePaciente)
    ? `${apellido}, ${nombrePaciente}`
    : (paciente?.nombreCompleto || '—');
  const dniFormateado = formatDNI(paciente?.dni);
  const siniestro = paciente?.nroSiniestro || '—';

  const renderCompactTable = (items, columns) => {
    if (items.length === 0) return null;
    return (
      <table className={styles.printTableCompact}>
        <thead>
          <tr>
            {columns.map((col, idx) => (
              <th key={idx}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={idx}>
              {columns.map((col, colIdx) => {
                let content = item[col.field];
                if (col.field === 'desc') content = truncate(item.desc, 40);
                else if (col.field === 'origen') content = truncate(item.origen, 30);
                else if (col.field === 'total' || col.field === 'unit') content = `$ ${money(item[col.field])}`;
                return <td key={colIdx} className={col.className || ''}>{content || '—'}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  const honorColumns = [
    { label: 'Código - Práctica', field: 'desc' },
    { label: 'Dr', field: 'origen' },
    { label: 'Cant.', field: 'unidades', className: styles.printNumber },
    { label: 'Valor unit.', field: 'unit', className: styles.printNumber },
    { label: 'Total', field: 'total', className: styles.printNumber }
  ];

  const gastoPracticasColumns = [
    { label: 'Código - Práctica', field: 'desc' },
    { label: 'CdU', field: 'origen' },
    { label: 'Cant.', field: 'unidades', className: styles.printNumber },
    { label: 'Valor unit.', field: 'unit', className: styles.printNumber },
    { label: 'Total', field: 'total', className: styles.printNumber }
  ];

  const medDescColumns = [
    { label: 'Descripción', field: 'desc' },
    { label: 'Cant.', field: 'unidades', className: styles.printNumber },
    { label: 'Valor unit.', field: 'unit', className: styles.printNumber },
    { label: 'Total', field: 'total', className: styles.printNumber }
  ];

  return (
    <div ref={ref} className={styles.printRoot}>
      <div className={styles.printHeaderRow}>
        <div className={styles.printPatientData}>
          <div className={styles.printPatientName}>{nombreCompleto}</div>
          <div className={styles.printPatientDni} style={{ fontSize: '13pt', fontWeight: 'bold' }}>
            DNI {dniFormateado}
          </div>
        </div>
        <div className={styles.printArtBlock}>
          <img src={artImageUrl} alt={artNombre} className={styles.printArtLogo} onError={(e) => e.target.src = '/img-art/default.webp'} />
          <div className={styles.printSiniestro}>N° Siniestro: {siniestro}</div>
        </div>
      </div>

      {/* Honorarios Médicos */}
      <div className={styles.printSectionCompact}>
        <div className={styles.printSectionTitle}>
          HONORARIOS MÉDICOS — Total: $ {money(totalHonor)}
        </div>
        {honorPracticas.length > 0 && (
          <>
            <div className={styles.printSubsectionTitle}>
              Prácticas — $ {money(subtotalHonorPracticas)}
            </div>
            {renderCompactTable(honorPracticas, honorColumns)}
          </>
        )}
        {honorCirugias.length > 0 && (
          <>
            <div className={styles.printSubsectionTitle}>
              Cx y/o Prácticas médicas nomecladas — $ {money(subtotalHonorCirugias)}
            </div>
            {renderCompactTable(honorCirugias, honorColumns)}
          </>
        )}
        {honorLaboratorios.length > 0 && (
          <>
            <div className={styles.printSubsectionTitle}>
              Laboratorio — $ {money(subtotalHonorLaboratorios)}
            </div>
            {renderCompactTable(honorLaboratorios, honorColumns)}
          </>
        )}
      </div>

      {/* Gastos Clínicos */}
      <div className={styles.printSectionCompact}>
        <div className={styles.printSectionTitle}>
          GASTOS CLÍNICOS — Total: $ {money(totalGasto)}
        </div>
        {gastoPracticas.length > 0 && (
          <>
            <div className={styles.printSubsectionTitle}>
              Prácticas — $ {money(subtotalGastoPracticas)}
            </div>
            {renderCompactTable(gastoPracticas, gastoPracticasColumns)}
          </>
        )}
        {(gastoMedicamentos.length > 0 || gastoDescartables.length > 0) && (
          <>
            <div className={styles.printSubsectionTitle}>
              Medicación y Descartables — $ {money(subtotalGastoMedicamentos + subtotalGastoDescartables)}
            </div>
            {renderCompactTable([...gastoMedicamentos, ...gastoDescartables], medDescColumns)}
          </>
        )}
      </div>

      {/* Totales finales */}
      <div className={styles.printTotalesCompact}>
        <hr style={{ margin: '8px 0', borderColor: '#ccc' }} />
        <div className={styles.printTotalLine}>
          <span>Subtotal Honorarios:</span>
          <span>$ {money(totalHonor)}</span>
        </div>
        <div className={styles.printTotalLine}>
          <span>Subtotal Gastos:</span>
          <span>$ {money(totalGasto)}</span>
        </div>
        <div className={styles.printTotalLineFinal}>
          <span>TOTAL:</span>
          <span>$ {money(totalFactura)}</span>
        </div>
      </div>
    </div>
  );
});

PrintView.displayName = 'PrintView';

// ─────────────────────────────────────────────────────────────────────────────
//  Vista de impresión solo Medicamentos + Descartables + Laboratorio
//  (con firma escaneada de la Clínica de la Unión)
// ─────────────────────────────────────────────────────────────────────────────
const PrintMedDescLabView = React.forwardRef(({
  paciente,
  medicamentos,
  descartables,
  laboratorios,
  artNombre,
}, ref) => {
  const artImageUrl = getArtImage(artNombre);
  const firmaClinica = useFirma(FIRMA_CLINICA);

  const apellido = paciente?.apellido || '';
  const nombrePaciente = paciente?.nombre || paciente?.nombreCompleto || '';
  const nombreCompleto = (apellido && nombrePaciente)
    ? `${apellido}, ${nombrePaciente}`
    : (paciente?.nombreCompleto || '—');
  const dniFormateado = formatDNI(paciente?.dni);
  const siniestro = paciente?.nroSiniestro || '—';

  const medDesc = [
    ...(Array.isArray(medicamentos) ? medicamentos : []),
    ...(Array.isArray(descartables) ? descartables : []),
  ];

  const medDescColumns = [
    { label: 'Descripción', field: 'desc' },
    { label: 'Cant.', field: 'unidades', className: styles.printNumber },
    { label: 'Valor unit.', field: 'unit', className: styles.printNumber },
    { label: 'Total', field: 'total', className: styles.printNumber }
  ];

  const labColumns = [
    { label: 'Código – Estudio', field: 'desc' },
    { label: 'Bioquímico/a', field: 'origen' },
    { label: 'Cant.', field: 'unidades', className: styles.printNumber },
    { label: 'UB', field: 'unit', className: styles.printNumber },
    { label: 'Total', field: 'total', className: styles.printNumber }
  ];

  const totalMedDesc = medDesc.reduce((sum, m) => sum + safeNum(m.total), 0);
  const totalLab = (Array.isArray(laboratorios) ? laboratorios : []).reduce(
    (sum, l) => sum + safeNum(l.total),
    0
  );
  const totalGeneral = totalMedDesc + totalLab;

  return (
    <div ref={ref} className={styles.printRoot}>
      <div className={styles.printHeaderRow}>
        <div className={styles.printPatientData}>
          <div className={styles.printPatientName}>{nombreCompleto}</div>
          <div className={styles.printPatientDni} style={{ fontSize: '12pt', fontWeight: 'bold' }}>
            DNI {dniFormateado}
          </div>
        </div>
        <div className={styles.printArtBlock}>
          <img
            src={artImageUrl}
            alt={artNombre}
            className={styles.printArtLogo}
            onError={(e) => e.target.src = '/img-art/default.webp'}
          />
          <div className={styles.printSiniestro}>N° Siniestro: {siniestro}</div>
        </div>
      </div>

      {/* Medicamentos y Descartables */}
      {medDesc.length > 0 && (
        <div className={styles.printSectionCompact}>
          <div className={styles.printSectionTitle}>
            MEDICACIÓN Y DESCARTABLES — Total: $ {money(totalMedDesc)}
          </div>
          <table className={styles.printTableCompact}>
            <thead>
              <tr>
                {medDescColumns.map((col, i) => (
                  <th key={i}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {medDesc.map((item, idx) => (
                <tr key={idx}>
                  <td>{item.desc}</td>
                  <td className={styles.printNumber}>{item.unidades}</td>
                  <td className={styles.printNumber}>$ {money(item.unit)}</td>
                  <td className={styles.printNumber}>$ {money(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Laboratorio */}
      {Array.isArray(laboratorios) && laboratorios.length > 0 && (
        <div className={styles.printSectionCompact}>
          <div className={styles.printSectionTitle}>
            LABORATORIO — Total: $ {money(totalLab)}
          </div>
          <table className={styles.printTableCompact}>
            <thead>
              <tr>
                {labColumns.map((col, i) => (
                  <th key={i}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {laboratorios.map((lab, idx) => (
                <tr key={idx}>
                  <td>{lab.desc}</td>
                  <td>{lab.origen}</td>
                  <td className={styles.printNumber}>{lab.unidades}</td>
                  <td className={styles.printNumber}>$ {money(lab.unit)}</td>
                  <td className={styles.printNumber}>$ {money(lab.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Totales */}
      <div className={styles.printTotalesCompact}>
        <hr style={{ margin: '8px 0', borderColor: '#ccc' }} />
        <div className={styles.printTotalLine}>
          <span>Subtotal Medicación y Descartables:</span>
          <span>$ {money(totalMedDesc)}</span>
        </div>
        {totalLab > 0 && (
          <div className={styles.printTotalLine}>
            <span>Subtotal Laboratorio:</span>
            <span>$ {money(totalLab)}</span>
          </div>
        )}
        <div className={styles.printTotalLineFinal}>
          <span>TOTAL GENERAL:</span>
          <span>$ {money(totalGeneral)}</span>
        </div>
      </div>

      {/* Firma institucional con firma escaneada de la Clínica */}
      <div style={{ marginTop: 40, textAlign: 'center' }}>
        <div
          style={{
            position: 'relative',
            width: 240,
            height: 40,
            margin: '0 auto 8px',
            borderBottom: '1.5px solid #1e293b',
          }}
        >
          {firmaClinica && <img
            src={firmaClinica}
            alt="Firma Clínica de la Unión"
            style={{
              position: 'absolute',
              bottom: 2,
              left: '50%',
              transform: 'translateX(-50%)',
              maxHeight: 80,
              maxWidth: 480,
              objectFit: 'contain',
              pointerEvents: 'none',
            }}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />}
        </div>
        <div style={{ fontWeight: 600, marginBottom: 2 }}>Firma y sello del responsable</div>
        <div style={{ fontWeight: 500 }}>Clínica de la Unión</div>
        <div style={{ fontSize: '0.9em' }}>Clínica de la Unión S.A.</div>
        <div style={{ fontSize: '0.85em', color: '#4b5563' }}>
          Chajarí, Entre Ríos - Av. Siburu 1085
        </div>
      </div>
    </div>
  );
});

PrintMedDescLabView.displayName = 'PrintMedDescLabView';

// ─────────────────────────────────────────────────────────────────────────────
//  Componente principal
// ─────────────────────────────────────────────────────────────────────────────
export default function FacturadoDetallePage() {
  const { id } = useParams();
  const [loading, setLoading] = useState(true);
  const [item, setItem] = useState(null);
  const printRef = useRef(null);
  const printMedDescRef = useRef(null);

  const [showArcaModal, setShowArcaModal] = useState(false);
  const [arcaScript, setArcaScript] = useState('');
  const [arcaCopied, setArcaCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const snap = await get(ref(db, `Facturacion/${id}`));
        if (!alive) return;
        setItem(snap.exists() ? snap.val() : null);
      } catch (e) {
        console.error(e);
        if (alive) setItem(null);
      } finally {
        if (alive) setLoading(false);
      }
    }
    if (id) load();
    return () => { alive = false; };
  }, [id]);

  const {
    honorPracticas,
    honorCirugias,
    honorLaboratorios,
    gastoPracticas,
    gastoMedicamentos,
    gastoDescartables,
    totalHonor,
    totalGasto,
    totalFactura,
    subtotalHonorPracticas,
    subtotalHonorCirugias,
    subtotalHonorLaboratorios,
    subtotalGastoPracticas,
    subtotalGastoMedicamentos,
    subtotalGastoDescartables,
  } = useMemo(() => {
    if (!item) return {
      honorPracticas: [], honorCirugias: [], honorLaboratorios: [],
      gastoPracticas: [], gastoMedicamentos: [], gastoDescartables: [],
      totalHonor: 0, totalGasto: 0, totalFactura: 0,
      subtotalHonorPracticas: 0, subtotalHonorCirugias: 0, subtotalHonorLaboratorios: 0,
      subtotalGastoPracticas: 0, subtotalGastoMedicamentos: 0, subtotalGastoDescartables: 0,
    };

    const toArr = (v) => Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []);
    const practicas = toArr(item.practicas);
    const cirugias = toArr(item.cirugias);
    const laboratorios = toArr(item.laboratorios);
    const medicamentos = toArr(item.medicamentos);
    const descartables = toArr(item.descartables);

    const pickName = (x) => x?.descripcion || x?.nombre || x?.practica || x?.detalle || x?.producto || '—';
    const pickCode = (x) => x?.codigo || x?.code || x?.cod || x?.codigoPractica || '';
    const pickDoctor = (x) => x?.doctorNombre || x?.doctor || x?.medico || x?.nombreDr || x?.profesional || x?.prestadorNombre || x?.prestador || '—';
    const pickQty = (x) => {
      const c = x?.cantidad ?? x?.unidades ?? 1;
      const n = safeNum(c);
      return n > 0 ? n : 1;
    };
    const pickUnit = (x) => {
      const unit = x?.valorUnitario ?? x?.unitario ?? x?.precio ?? null;
      if (unit != null && unit !== '') return safeNum(unit);
      const qty = pickQty(x);
      const tot = safeNum(x?.total);
      return qty > 0 ? tot / qty : 0;
    };
    const formatCodeName = (x) => {
      const code = String(pickCode(x) || '').trim();
      const name = String(pickName(x) || '').trim();
      return code ? `${code} - ${name}` : name;
    };

    const honorPracticasArr = [];
    const honorCirugiasArr = [];
    const honorLaboratoriosArr = [];
    const gastoPracticasArr = [];
    const gastoMedicamentosArr = [];
    const gastoDescartablesArr = [];

    practicas.forEach(p => {
      const honorario = safeNum(p?.honorarioMedico);
      const gasto = safeNum(p?.gastoSanatorial);
      const qty = pickQty(p);
      const unit = pickUnit(p);
      const desc = formatCodeName(p);
      const doctor = pickDoctor(p);
      if (honorario > 0) honorPracticasArr.push({ desc, origen: doctor, unidades: qty, unit, total: honorario });
      if (gasto > 0) gastoPracticasArr.push({ desc, origen: 'Clínica de la Unión', unidades: qty, unit, total: gasto });
    });

    cirugias.forEach(c => {
      const honorario = safeNum(c?.honorarioMedico);
      const gasto = safeNum(c?.gastoSanatorial);
      const qty = pickQty(c);
      const unit = pickUnit(c);
      const desc = formatCodeName(c);
      const doctor = pickDoctor(c);
      if (honorario > 0) honorCirugiasArr.push({ desc, origen: doctor, unidades: qty, unit, total: honorario });
      if (gasto > 0) gastoPracticasArr.push({ desc, origen: 'Clínica de la Unión', unidades: qty, unit, total: gasto });
    });

    laboratorios.forEach(l => {
      const honorario = safeNum(l?.honorarioMedico);
      const gasto = safeNum(l?.gastoSanatorial);
      const qty = pickQty(l);
      const unit = pickUnit(l);
      const desc = formatCodeName(l);
      const doctor = pickDoctor(l);
      if (honorario > 0) honorLaboratoriosArr.push({ desc, origen: doctor, unidades: qty, unit, total: honorario });
      if (gasto > 0) gastoPracticasArr.push({ desc, origen: 'Clínica de la Unión', unidades: qty, unit, total: gasto });
    });

    medicamentos.forEach(m => {
      const gasto = safeNum(m?.gastoSanatorial ?? m?.total);
      const qty = pickQty(m);
      const unit = pickUnit(m);
      const nombre = m?.nombre || '—';
      const desc = m?.presentacion ? `${nombre} (${m.presentacion})` : nombre;
      gastoMedicamentosArr.push({ desc, origen: 'Clínica de la Unión', unidades: qty, unit, total: gasto });
    });

    descartables.forEach(d => {
      const gasto = safeNum(d?.gastoSanatorial ?? d?.total);
      const qty = pickQty(d);
      const unit = pickUnit(d);
      const nombre = d?.nombre || '—';
      const desc = d?.presentacion ? `${nombre} (${d.presentacion})` : nombre;
      gastoDescartablesArr.push({ desc, origen: 'Clínica de la Unión', unidades: qty, unit, total: gasto });
    });

    const subtotalHonorPracticas = honorPracticasArr.reduce((a, r) => a + r.total, 0);
    const subtotalHonorCirugias = honorCirugiasArr.reduce((a, r) => a + r.total, 0);
    const subtotalHonorLaboratorios = honorLaboratoriosArr.reduce((a, r) => a + r.total, 0);
    const totalHonor = subtotalHonorPracticas + subtotalHonorCirugias + subtotalHonorLaboratorios;

    const subtotalGastoPracticas = gastoPracticasArr.reduce((a, r) => a + r.total, 0);
    const subtotalGastoMedicamentos = gastoMedicamentosArr.reduce((a, r) => a + r.total, 0);
    const subtotalGastoDescartables = gastoDescartablesArr.reduce((a, r) => a + r.total, 0);
    const totalGasto = subtotalGastoPracticas + subtotalGastoMedicamentos + subtotalGastoDescartables;

    return {
      honorPracticas: honorPracticasArr,
      honorCirugias: honorCirugiasArr,
      honorLaboratorios: honorLaboratoriosArr,
      gastoPracticas: gastoPracticasArr,
      gastoMedicamentos: gastoMedicamentosArr,
      gastoDescartables: gastoDescartablesArr,
      totalHonor,
      totalGasto,
      totalFactura: totalHonor + totalGasto,
      subtotalHonorPracticas,
      subtotalHonorCirugias,
      subtotalHonorLaboratorios,
      subtotalGastoPracticas,
      subtotalGastoMedicamentos,
      subtotalGastoDescartables,
    };
  }, [item]);

  const onPrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Factura_${id}_${item?.paciente?.dni || 'sin_dni'}`,
  });

  const onPrintMedDescLab = useReactToPrint({
    contentRef: printMedDescRef,
    documentTitle: `Med_Desc_Lab_${id}_${item?.paciente?.dni || 'sin_dni'}`,
  });

  // Al llegar desde "Guardar" con ?imprimir=todo|mdl, abre la impresión sola (2026-12-26)
  const searchParams = useSearchParams();
  const router = useRouter();
  const imprimirPedido = searchParams?.get('imprimir');
  const yaImpreso = useRef(false);
  useEffect(() => {
    if (loading || !item || !imprimirPedido || yaImpreso.current) return;
    yaImpreso.current = true;
    (async () => {
      if (imprimirPedido === 'mdl') {
        try { await loadFirma(FIRMA_CLINICA); } catch { /* sin firma igual imprime */ }
      }
      await new Promise((r) => setTimeout(r, 400));
      if (imprimirPedido === 'mdl') onPrintMedDescLab();
      else onPrint();
      router.replace(`/admin/Facturacion/Facturados/${id}`, { scroll: false });
    })();
  }, [loading, item, imprimirPedido, onPrint, onPrintMedDescLab, router, id]);

  const onDownloadCsv = () => {
    notify('Función CSV no implementada aún.');
  };

  // ── Generar Script ARCA ─────────────────────────────────────────────────
  const generarARCA = useCallback(() => {
    if (!item) return;

    const toArr = (v) => Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []);
    const practicas = toArr(item.practicas);
    const cirugias = toArr(item.cirugias);
    const laboratorios = toArr(item.laboratorios);
    const medicamentos = toArr(item.medicamentos);
    const descartables = toArr(item.descartables);

    if (
      practicas.length === 0 && cirugias.length === 0 && laboratorios.length === 0 &&
      medicamentos.length === 0 && descartables.length === 0
    ) {
      notify('No hay datos para generar el script.');
      return;
    }

    const art = item.artNombre || item.paciente?.artSeguro || '';
    const iva = getIvaForArt(art);

    const pickCode = (x) => x?.codigo || x?.code || x?.cod || x?.codigoPractica || '';
    const pickDescripcion = (x) => x?.descripcion || x?.nombre || x?.practica || x?.detalle || x?.producto || '';
    const pickPrestador = (x) =>
      x?.doctorNombre || x?.doctor || x?.medico || x?.nombreDr || x?.profesional ||
      x?.prestadorNombre || x?.prestador || 'Médico';
    const pickRol = (x) => x?.rol || x?.funcion || x?.cargo || '';
    const pickCantidad = (x) => {
      const c = x?.cantidad ?? x?.unidades ?? 1;
      const n = safeNum(c);
      return n > 0 ? n : 1;
    };

    const truncar55 = (desc) => {
      const upperDesc = String(desc).toUpperCase();
      return upperDesc.length > 55 ? upperDesc.slice(0, 52) + '...' : upperDesc;
    };

    const ivaMapSelect = { 'Exento': '2', '21%': '5', '10.5%': '4' };
    const ivaValue = ivaMapSelect[iva] || '0';

    const rowsHonorarios = [];
    const rowsGastos = [];

    // ── Prácticas: honorario y gasto ──────────────────────────────────────
    practicas.forEach((x) => {
      const cantidad = pickCantidad(x);
      const codigo = pickCode(x);
      const descripcion = pickDescripcion(x);
      const honorario = safeNum(x.honorarioMedico);
      const gasto = safeNum(x.gastoSanatorial);
      const prestador = pickPrestador(x);

      if (honorario > 0) {
        rowsHonorarios.push({
          codigo: '2',
          descripcion: truncar55(`Dr ${prestador} - ${codigo} ${descripcion}`),
          cantidad,
          precio: (honorario / cantidad).toFixed(2),
          iva: ivaValue,
        });
      }
      if (gasto > 0) {
        rowsGastos.push({
          codigo: '7',
          descripcion: truncar55(`Gto San. - ${codigo} ${descripcion}`),
          cantidad,
          precio: (gasto / cantidad).toFixed(2),
          iva: ivaValue,
        });
      }
    });

    // ── Cx y/o Prácticas nomecladas: honorario con rol, gasto ─────────────
    cirugias.forEach((x) => {
      const cantidad = pickCantidad(x);
      const codigo = pickCode(x);
      const descripcion = pickDescripcion(x);
      const honorario = safeNum(x.honorarioMedico);
      const gasto = safeNum(x.gastoSanatorial);
      const prestador = pickPrestador(x);
      const rol = pickRol(x);

      if (honorario > 0) {
        const desc = rol
          ? `Dr ${prestador} - ${rol} ${codigo} ${descripcion}`
          : `Dr ${prestador} - ${codigo} ${descripcion}`;
        rowsHonorarios.push({
          codigo: '2',
          descripcion: truncar55(desc),
          cantidad,
          precio: (honorario / cantidad).toFixed(2),
          iva: ivaValue,
        });
      }
      if (gasto > 0) {
        rowsGastos.push({
          codigo: '7',
          descripcion: truncar55(`Gto San. - ${codigo} ${descripcion}`),
          cantidad,
          precio: (gasto / cantidad).toFixed(2),
          iva: ivaValue,
        });
      }
    });

    // ── Laboratorio: honorarios consolidados en UNA fila por médico ───────
    const labHonorPorDoctor = new Map();
    laboratorios.forEach((x) => {
      const honorario = safeNum(x.honorarioMedico);
      if (honorario > 0) {
        const prestador = pickPrestador(x);
        labHonorPorDoctor.set(prestador, (labHonorPorDoctor.get(prestador) || 0) + honorario);
      }
      const gasto = safeNum(x.gastoSanatorial);
      if (gasto > 0) {
        const codigo = pickCode(x);
        const descripcion = pickDescripcion(x);
        const cantidad = pickCantidad(x);
        rowsGastos.push({
          codigo: '7',
          descripcion: truncar55(`Gto San. - ${codigo} ${descripcion}`),
          cantidad,
          precio: (gasto / cantidad).toFixed(2),
          iva: ivaValue,
        });
      }
    });
    labHonorPorDoctor.forEach((total, prestador) => {
      rowsHonorarios.push({
        codigo: '2',
        descripcion: truncar55(`Dr ${prestador} - Laboratorio`),
        cantidad: 1,
        precio: total.toFixed(2),
        iva: ivaValue,
      });
    });

    // ── Medicación y Descartables: UNA sola fila con el total ─────────────
    const totalMedDesc = [...medicamentos, ...descartables].reduce(
      (sum, m) => sum + safeNum(m?.gastoSanatorial ?? m?.total),
      0
    );
    if (totalMedDesc > 0) {
      rowsGastos.push({
        codigo: '7',
        descripcion: truncar55('Medicación y Descartables'),
        cantidad: 1,
        precio: totalMedDesc.toFixed(2),
        iva: ivaValue,
      });
    }

    // ── FILA ADICIONAL DEL PACIENTE ────────────────────────────────────────
    const paciente = item.paciente || {};
    const nombrePaciente = paciente.nombreCompleto || paciente.nombre || '';
    const dniPaciente = paciente.dni || '';
    const pacienteDesc = `Pte ${nombrePaciente} - dni ${dniPaciente} - ${art} -`.toUpperCase();
    rowsGastos.push({
      codigo: '',
      descripcion: pacienteDesc,
      cantidad: 1,
      precio: '0.00',
      iva: '2',
    });

    const rowsData = [...rowsHonorarios, ...rowsGastos];

    if (rowsData.length === 0) {
      notify('No se generaron filas.');
      return;
    }

    const rowsDataJson = JSON.stringify(rowsData);

    const script = `
(function() {
  const rowsData = ${rowsDataJson};
  const MEDIDA_UNIDADES = '7';

  function getTable() {
    let table = document.querySelector('table#idoperacion tbody');
    if (!table) table = document.querySelector('table.jig_formvertical tbody');
    if (!table) {
      const allTables = document.querySelectorAll('table tbody');
      for (const t of allTables) {
        if (t.querySelector('input[name="detalleCodigoArticulo"]')) { table = t; break; }
      }
    }
    return table;
  }

  function getDataRows(table) {
    const rows = [];
    for (let i = 0; i < table.rows.length; i++) {
      if (table.rows[i].querySelector('input[name="detalleCodigoArticulo"]')) {
        rows.push(table.rows[i]);
      }
    }
    return rows;
  }

  function getAddButton() {
    return document.querySelector('input[value="Agregar línea descripción"]');
  }

  function fireChange(el) {
    if (!el) return;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('keyup', { bubbles: true }));
  }

  function setRowValues(row, data) {
    const codigoInput = row.querySelector('input[name="detalleCodigoArticulo"]');
    if (codigoInput) codigoInput.value = data.codigo;

    const descTextarea = row.querySelector('textarea[name="detalleDescripcion"]');
    if (descTextarea) descTextarea.value = data.descripcion;

    const cantInput = row.querySelector('input[name="detalleCantidad"]');
    if (cantInput) cantInput.value = data.cantidad;

    const medidaSelect = row.querySelector('select[name="detalleMedida"]');
    if (medidaSelect) {
      medidaSelect.value = MEDIDA_UNIDADES;
      fireChange(medidaSelect);
    }

    const precioInput = row.querySelector('input[name="detallePrecio"]');
    if (precioInput) precioInput.value = data.precio;

    const ivaSelect = row.querySelector('select[name="detalleTipoIVA"]');
    if (ivaSelect) ivaSelect.value = data.iva;

    fireChange(cantInput);
    fireChange(precioInput);
    fireChange(ivaSelect);
  }

  const table = getTable();
  if (!table) { notify('No se encontró la tabla de detalles.'); return; }

  const addBtn = getAddButton();
  if (!addBtn) { notify('No se encontró el botón "Agregar línea descripción".'); return; }

  let dataRows = getDataRows(table);
  const targetCount = rowsData.length;

  let guard = 0;
  while (dataRows.length < targetCount && guard < 200) {
    addBtn.click();
    dataRows = getDataRows(table);
    guard++;
  }

  guard = 0;
  while (dataRows.length > targetCount && guard < 200) {
    const lastRow = dataRows[dataRows.length - 1];
    const delBtn = lastRow.querySelector('input[name="Eliminar"]');
    if (delBtn) delBtn.click();
    else break;
    dataRows = getDataRows(table);
    guard++;
  }

  if (dataRows.length !== targetCount) {
    notify('No se pudo ajustar la cantidad de filas (' + dataRows.length + ' de ' + targetCount + ').');
    return;
  }

  for (let i = 0; i < targetCount; i++) {
    setRowValues(dataRows[i], rowsData[i]);
  }

  console.log('✅ Se procesaron ' + targetCount + ' filas.');
  notify('✅ Se procesaron ' + targetCount + ' filas correctamente.');
})();
`;

    setArcaScript(script);
    setShowArcaModal(true);
  }, [item]);

  const handleCopyArca = useCallback(() => {
    navigator.clipboard.writeText(arcaScript)
      .then(() => {
        setArcaCopied(true);
        setTimeout(() => setArcaCopied(false), 3000);
      })
      .catch(() => notify('No se pudo copiar el texto.'));
  }, [arcaScript]);

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Cargando…</h1>
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>No encontrado</h1>
          <p className={styles.subtitle}>No existe el registro /Facturacion/{id}</p>
          <Link className={styles.btnGhost} href="/admin/Facturacion/Facturados">← Volver</Link>
        </div>
      </div>
    );
  }

  const paciente = item.paciente || {};
  const estado = item.estado || (item.cerradoAt ? 'cerrado' : 'borrador');
  const artNombre = item.artNombre || paciente.artSeguro || item.convenioNombre || 'SIN ART';

  return (
    <div className={styles.container}>
      <div className={styles.screenView}>
        <ScreenView
          paciente={paciente}
          honorPracticas={honorPracticas}
          honorCirugias={honorCirugias}
          honorLaboratorios={honorLaboratorios}
          gastoPracticas={gastoPracticas}
          gastoMedicamentos={gastoMedicamentos}
          gastoDescartables={gastoDescartables}
          totalHonor={totalHonor}
          totalGasto={totalGasto}
          totalFactura={totalFactura}
          id={id}
          estado={estado}
          convenio={item.convenioNombre || item.convenio}
          onPrint={onPrint}
          onDownloadCsv={onDownloadCsv}
          onPrintMedDescLab={onPrintMedDescLab}
          onGenerarARCA={generarARCA}
        />
      </div>

      <PrintView
        ref={printRef}
        paciente={paciente}
        honorPracticas={honorPracticas}
        honorCirugias={honorCirugias}
        honorLaboratorios={honorLaboratorios}
        gastoPracticas={gastoPracticas}
        gastoMedicamentos={gastoMedicamentos}
        gastoDescartables={gastoDescartables}
        totalHonor={totalHonor}
        totalGasto={totalGasto}
        totalFactura={totalFactura}
        subtotalHonorPracticas={subtotalHonorPracticas}
        subtotalHonorCirugias={subtotalHonorCirugias}
        subtotalHonorLaboratorios={subtotalHonorLaboratorios}
        subtotalGastoPracticas={subtotalGastoPracticas}
        subtotalGastoMedicamentos={subtotalGastoMedicamentos}
        subtotalGastoDescartables={subtotalGastoDescartables}
        artNombre={artNombre}
      />

      <PrintMedDescLabView
        ref={printMedDescRef}
        paciente={paciente}
        medicamentos={gastoMedicamentos}
        descartables={gastoDescartables}
        laboratorios={honorLaboratorios}
        artNombre={artNombre}
      />

      {showArcaModal && (
        <div className={styles.modalOverlay} onClick={() => setShowArcaModal(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            <h2>📋 ARCA Script</h2>
            <p style={{ marginBottom: '20px' }}>
              Copiá el siguiente script y pegálo en la consola de ARCA (F12) para cargar los detalles automáticamente.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <button
                className={styles.btnPrimary}
                onClick={handleCopyArca}
                disabled={arcaCopied}
                style={{ minWidth: '150px' }}
              >
                {arcaCopied ? '✅ ¡Copiado!' : '📋 Copiar script'}
              </button>
              <button
                className={styles.btnGhost}
                onClick={() => setShowArcaModal(false)}
              >
                Cerrar
              </button>
            </div>
            {arcaCopied && (
              <p style={{ marginTop: '12px', color: '#22c55e', fontWeight: 'bold' }}>
                ✅ Script copiado al portapapeles. Ahora pegálo en la consola de ARCA.
              </p>
            )}
            <details style={{ marginTop: '20px', textAlign: 'left' }}>
              <summary style={{ cursor: 'pointer', color: '#64748b' }}>Ver script (opcional)</summary>
              <pre style={{
                background: '#04060B',
                padding: '12px',
                borderRadius: '6px',
                fontSize: '12px',
                overflow: 'auto',
                maxHeight: '200px',
                marginTop: '8px',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all'
              }}>
                {arcaScript}
              </pre>
            </details>
          </div>
        </div>
      )}
    </div>
  );
}