'use client';

import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import useDoctors from '../hooks/useDoctors';
import useFacturas from '../hooks/useFacturas';
import { money } from '../../Facturacion/utils/calculos';
import { notify } from '@/lib/notify';
import {
  analizarFacturas, facturasDeMedico, claveDeDoctor, nombreDoctor, mesLabel, SIN_MEDICO,
} from './datos';
import s from './dashboard.module.css';

/* ---------- fechas ---------- */
function isoLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function rangoRapido(id) {
  const hoy = new Date();
  if (id === 'mes') return [isoLocal(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), isoLocal(hoy)];
  if (id === 'mesAnt') {
    return [isoLocal(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), isoLocal(new Date(hoy.getFullYear(), hoy.getMonth(), 0))];
  }
  if (id === 'anio') return [isoLocal(new Date(hoy.getFullYear(), 0, 1)), isoLocal(hoy)];
  return ['', ''];
}
const RANGOS = [
  { id: 'mes', label: 'Este mes' },
  { id: 'mesAnt', label: 'Mes anterior' },
  { id: 'anio', label: 'Este año' },
  { id: 'todo', label: 'Todo' },
];

function fechaCorta(ts) {
  if (!ts) return 'Sin fecha';
  const d = new Date(Number(ts));
  return Number.isNaN(d.getTime()) ? 'Sin fecha' : d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
const pesos = (n) => `$ ${money(n)}`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

const TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'balance', label: 'Balance por médico' },
  { id: 'directorio', label: 'Directorio' },
];

export default function DashboardMedicosPage() {
  const { doctors, loading: loadingDoctors } = useDoctors();
  const { facturas, loading: loadingFacturas } = useFacturas();

  const [tab, setTab] = useState('resumen');
  const [rango, setRango] = useState('todo');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [estado, setEstado] = useState('todas');
  const [medicoSel, setMedicoSel] = useState('');

  const loading = loadingDoctors || loadingFacturas;

  const datos = useMemo(
    () => analizarFacturas(facturas, doctors, { desde, hasta, estado }),
    [facturas, doctors, desde, hasta, estado],
  );

  const elegirRango = (id) => {
    const [d, h] = rangoRapido(id);
    setRango(id);
    setDesde(d);
    setHasta(h);
  };

  const verBalance = useCallback((clave) => {
    setMedicoSel(clave);
    setTab('balance');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const totalEstados = datos.conteoEstado.cerrado + datos.conteoEstado.borrador;

  return (
    <div className={s.wrap}>
      <header className={s.header}>
        <div>
          <h1 className={s.titulo}>Dashboard de médicos</h1>
          <p className={s.sub}>Honorarios de cada médico según las facturas ART cargadas en Facturación.</p>
        </div>
        <Link href="/admin/medicos" className={s.btnSec}>Volver al listado</Link>
      </header>

      <section className={s.filtros} aria-label="Filtros">
        <div className={s.filtroGrupo}>
          <span className={s.filtroLabel}>Período</span>
          <div className={s.seg}>
            {RANGOS.map((r) => (
              <button key={r.id} type="button" className={rango === r.id ? s.segOn : ''} onClick={() => elegirRango(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <label className={s.filtroGrupo}>
          <span className={s.filtroLabel}>Desde</span>
          <input type="date" className={s.input} value={desde} max={hasta || undefined}
            onChange={(e) => { setDesde(e.target.value); setRango(''); }} />
        </label>
        <label className={s.filtroGrupo}>
          <span className={s.filtroLabel}>Hasta</span>
          <input type="date" className={s.input} value={hasta} min={desde || undefined}
            onChange={(e) => { setHasta(e.target.value); setRango(''); }} />
        </label>
        <div className={s.filtroGrupo}>
          <span className={s.filtroLabel}>Facturas</span>
          <div className={s.seg}>
            <button type="button" className={estado === 'todas' ? s.segOn : ''} onClick={() => setEstado('todas')}>Todas ({totalEstados})</button>
            <button type="button" className={estado === 'cerrado' ? s.segOn : ''} onClick={() => setEstado('cerrado')}>Cerradas ({datos.conteoEstado.cerrado})</button>
            <button type="button" className={estado === 'borrador' ? s.segOn : ''} onClick={() => setEstado('borrador')}>Borradores ({datos.conteoEstado.borrador})</button>
          </div>
        </div>
        <p className={s.filtroNota}>
          Se toma la fecha de cierre de la factura; en los borradores, la de la última modificación.
        </p>
      </section>

      <nav className={s.tabs} aria-label="Secciones">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`${s.tab} ${tab === t.id ? s.tabOn : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {loading ? (
        <div className={s.vacio}>Cargando datos...</div>
      ) : (
        <>
          {tab === 'resumen' && <Resumen datos={datos} onVer={verBalance} />}
          {tab === 'balance' && (
            <Balance datos={datos} doctors={doctors} clave={medicoSel} setClave={setMedicoSel} desde={desde} hasta={hasta} />
          )}
          {tab === 'directorio' && <Directorio datos={datos} doctors={doctors} onVer={verBalance} />}
        </>
      )}
    </div>
  );
}

/* ================================================================
   Resumen
   ================================================================ */
function Kpi({ label, valor, nota, tono }) {
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <strong className={`${s.kpiValor} ${tono ? s[tono] : ''}`}>{valor}</strong>
      {nota && <span className={s.kpiNota}>{nota}</span>}
    </div>
  );
}

function Barra({ valor, max }) {
  const pct = max > 0 ? Math.max(2, Math.round((valor / max) * 100)) : 0;
  return (
    <span className={s.pista} aria-hidden="true">
      <span className={s.relleno} style={{ width: `${pct}%` }} />
    </span>
  );
}

function Resumen({ datos, onVer }) {
  const { tot, medicos, porArt, porMes, practicas } = datos;
  const conMedico = medicos.filter((m) => !m.sinMedico);
  const sinMedico = medicos.find((m) => m.sinMedico);
  const fueraListado = conMedico.filter((m) => !m.enListado);
  const maxHon = conMedico[0]?.honorarios || 0;
  const maxArt = Math.max(0, ...porArt.map((a) => a.honorarios + a.gastos));
  const maxMes = Math.max(0, ...porMes.map((m) => m.honorarios + m.gastos));

  if (tot.facturas === 0) {
    return <div className={s.vacio}>No hay facturas en este período. Probá con otro rango de fechas o con “Todo”.</div>;
  }

  return (
    <div className={s.col}>
      <div className={s.kpis}>
        <Kpi label="Honorarios médicos" valor={pesos(tot.honorarios)} tono="azul" nota={plural(tot.facturas, 'factura', 'facturas')} />
        <Kpi label="Gastos sanatoriales" valor={pesos(tot.gastos)} tono="ambar" nota="Incluye medicación y descartables" />
        <Kpi label="Total facturado" valor={pesos(tot.total)} tono="verde" />
        <Kpi label="Médicos con honorarios" valor={conMedico.length} nota={fueraListado.length ? `${fueraListado.length} no están en el listado` : 'Todos están en el listado'} />
      </div>

      {sinMedico && (
        <button type="button" className={s.aviso} onClick={() => onVer(SIN_MEDICO)}>
          <strong>{pesos(tot.honorariosSinMedico)} en honorarios sin médico asignado</strong>
          <span>{plural(tot.itemsSinMedico, 'renglón', 'renglones')} en {plural(sinMedico.facturas, 'factura', 'facturas')}. Tocá para ver cuáles y corregirlas en Facturación.</span>
        </button>
      )}

      <section className={s.panel}>
        <h2 className={s.panelTitulo}>Honorarios por médico</h2>
        <p className={s.panelNota}>Tocá un médico para ver su balance con cada factura y práctica.</p>
        {conMedico.length === 0 ? (
          <div className={s.vacioChico}>Ninguna práctica del período tiene médico asignado.</div>
        ) : (
          <ul className={s.ranking}>
            {conMedico.map((m) => (
              <li key={m.clave}>
                <button type="button" className={s.rankFila} onClick={() => onVer(m.clave)}>
                  <span className={s.rankNombre}>
                    {m.nombre}
                    {!m.enListado && <span className={s.tagAviso}>No está en el listado</span>}
                  </span>
                  <span className={s.rankMeta}>
                    {plural(m.items, 'práctica', 'prácticas')} · {plural(m.pacientes, 'paciente', 'pacientes')} · {m.arts[0]?.art || 'Sin ART'}
                  </span>
                  <Barra valor={m.honorarios} max={maxHon} />
                  <span className={s.rankValor}>{pesos(m.honorarios)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className={s.grid2}>
        <section className={s.panel}>
          <h2 className={s.panelTitulo}>Por ART</h2>
          <p className={s.panelNota}>Total de las facturas: honorarios + gastos.</p>
          <ul className={s.ranking}>
            {porArt.map((a) => (
              <li key={a.art} className={s.rankFilaFija}>
                <span className={s.rankNombre}>{a.art}</span>
                <span className={s.rankMeta}>
                  {plural(a.facturas, 'factura', 'facturas')} · Hon. {pesos(a.honorarios)} · Gastos {pesos(a.gastos)}
                </span>
                <Barra valor={a.honorarios + a.gastos} max={maxArt} />
                <span className={s.rankValor}>{pesos(a.honorarios + a.gastos)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={s.panel}>
          <h2 className={s.panelTitulo}>Por mes</h2>
          <p className={s.panelNota}>Del más reciente al más viejo.</p>
          <ul className={s.ranking}>
            {porMes.map((m) => (
              <li key={m.mes} className={s.rankFilaFija}>
                <span className={s.rankNombre}>{mesLabel(m.mes)}</span>
                <span className={s.rankMeta}>
                  {plural(m.facturas, 'factura', 'facturas')} · Hon. {pesos(m.honorarios)} · Gastos {pesos(m.gastos)}
                </span>
                <Barra valor={m.honorarios + m.gastos} max={maxMes} />
                <span className={s.rankValor}>{pesos(m.honorarios + m.gastos)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className={s.panel}>
        <h2 className={s.panelTitulo}>Prácticas más facturadas</h2>
        <p className={s.panelNota}>Cantidad de veces que aparece cada código (prácticas, cirugías y laboratorios).</p>
        <ol className={s.practicas}>
          {practicas.map((p) => (
            <li key={`${p.codigo}|${p.descripcion}`} className={s.practica}>
              {p.codigo && <span className={s.codigo}>{p.codigo}</span>}
              <span className={s.practicaDesc}>{p.descripcion || 'Sin descripción'}</span>
              <span className={s.practicaVeces}>{plural(p.veces, 'vez', 'veces')}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/* ================================================================
   Balance por médico
   ================================================================ */
const ORDENES = [
  { id: 'fechaDesc', label: 'Más recientes primero' },
  { id: 'fechaAsc', label: 'Más viejas primero' },
  { id: 'honDesc', label: 'Mayor honorario primero' },
];

function Balance({ datos, doctors, clave, setClave, desde, hasta }) {
  const [buscar, setBuscar] = useState('');
  const [orden, setOrden] = useState('fechaDesc');
  const q = useDeferredValue(buscar.trim().toLowerCase());

  const porClave = useMemo(() => new Map(datos.medicos.map((m) => [m.clave, m])), [datos.medicos]);
  const conHonorarios = datos.medicos.filter((m) => !m.sinMedico);
  const sinHonorarios = useMemo(
    () => doctors.filter((d) => !porClave.has(claveDeDoctor(d))),
    [doctors, porClave],
  );

  const medico = porClave.get(clave) || null;
  const doctorSinDatos = !medico && clave ? doctors.find((d) => claveDeDoctor(d) === clave) : null;

  const facturas = useMemo(() => {
    if (!clave) return [];
    const lista = facturasDeMedico(datos.lineas, clave).filter((f) => !q
      || f.paciente.toLowerCase().includes(q)
      || f.dni.includes(q)
      || f.siniestro.toLowerCase().includes(q)
      || f.art.toLowerCase().includes(q));
    const cmp = {
      fechaDesc: (a, b) => b.fecha - a.fecha,
      fechaAsc: (a, b) => a.fecha - b.fecha,
      honDesc: (a, b) => b.honorarios - a.honorarios,
    }[orden];
    return lista.sort(cmp);
  }, [datos.lineas, clave, q, orden]);

  const totales = useMemo(() => ({
    honorarios: facturas.reduce((a, f) => a + f.honorarios, 0),
    items: facturas.reduce((a, f) => a + f.items.length, 0),
    pacientes: new Set(facturas.map((f) => f.dni || f.paciente)).size,
  }), [facturas]);

  const nombre = medico?.nombre || (doctorSinDatos ? nombreDoctor(doctorSinDatos) : '');

  const descargar = async () => {
    if (!facturas.length) return;
    try {
      const XLSX = await import('xlsx');
      const filas = facturas.flatMap((f) => f.items.map((l) => ({
        Fecha: fechaCorta(f.fecha),
        Estado: f.estado === 'cerrado' ? 'Cerrada' : 'Borrador',
        Paciente: f.paciente,
        DNI: f.dni,
        ART: f.art,
        Siniestro: f.siniestro,
        Tipo: l.tipo,
        Código: l.codigo,
        Descripción: l.descripcion,
        Rol: l.rol,
        Cantidad: Number(l.cantidad) || 1,
        Honorario: Math.round(l.honorario * 100) / 100,
      })));
      filas.push({ Descripción: 'TOTAL', Honorario: Math.round(totales.honorarios * 100) / 100 });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), 'Honorarios');
      const periodo = [desde || 'inicio', hasta || 'hoy'].join('_a_');
      const archivo = `honorarios_${nombre.replace(/[^\w]+/g, '_')}_${periodo}.xlsx`;
      XLSX.writeFile(wb, archivo);
    } catch (e) {
      console.error(e);
      notify.error('No se pudo armar el Excel.');
    }
  };

  return (
    <div className={s.col}>
      <div className={s.filtros}>
        <label className={`${s.filtroGrupo} ${s.crece}`}>
          <span className={s.filtroLabel}>Médico</span>
          <select className={s.input} value={clave} onChange={(e) => setClave(e.target.value)}>
            <option value="">Elegí un médico</option>
            {conHonorarios.length > 0 && (
              <optgroup label="Con honorarios en el período">
                {conHonorarios.map((m) => (
                  <option key={m.clave} value={m.clave}>{m.nombre} ({pesos(m.honorarios)})</option>
                ))}
              </optgroup>
            )}
            {porClave.has(SIN_MEDICO) && (
              <optgroup label="Para revisar">
                <option value={SIN_MEDICO}>Sin médico asignado</option>
              </optgroup>
            )}
            {sinHonorarios.length > 0 && (
              <optgroup label="Sin honorarios en el período">
                {sinHonorarios.map((d) => (
                  <option key={d.id} value={claveDeDoctor(d)}>{nombreDoctor(d)}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label className={`${s.filtroGrupo} ${s.crece}`}>
          <span className={s.filtroLabel}>Buscar</span>
          <input type="search" className={s.input} placeholder="Paciente, DNI, siniestro o ART" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </label>
        <label className={s.filtroGrupo}>
          <span className={s.filtroLabel}>Orden</span>
          <select className={s.input} value={orden} onChange={(e) => setOrden(e.target.value)}>
            {ORDENES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
      </div>

      {!clave ? (
        <div className={s.vacio}>Elegí un médico para ver en qué facturas participó y cuánto le corresponde.</div>
      ) : (
        <>
          <div className={s.balanceHead}>
            <h2 className={s.balanceNombre}>
              {nombre}
              {medico && !medico.enListado && !medico.sinMedico && <span className={s.tagAviso}>No está en el listado</span>}
            </h2>
            <button type="button" className={s.btnSec} onClick={descargar} disabled={!facturas.length}>Descargar Excel</button>
          </div>

          {clave === SIN_MEDICO && (
            <p className={s.notaAviso}>
              Estos renglones tienen honorario pero no tienen un médico elegido. Abrí cada factura y elegí el profesional en el resumen.
            </p>
          )}

          <div className={s.kpis}>
            <Kpi label="Honorarios" valor={pesos(totales.honorarios)} tono="azul" />
            <Kpi label="Facturas" valor={facturas.length} />
            <Kpi label="Prácticas" valor={totales.items} />
            <Kpi label="Pacientes" valor={totales.pacientes} />
          </div>

          {medico && medico.arts.length > 0 && !q && (
            <div className={s.chips}>
              {medico.arts.map((a) => (
                <span key={a.art} className={s.chip}>{a.art}: <strong>{pesos(a.honorarios)}</strong></span>
              ))}
            </div>
          )}

          {facturas.length === 0 ? (
            <div className={s.vacio}>{q ? 'Ninguna factura coincide con la búsqueda.' : 'No tiene honorarios en este período.'}</div>
          ) : (
            <div className={s.facturas}>
              {facturas.map((f) => (
                <details key={f.id} className={s.factura}>
                  <summary className={s.facturaSum}>
                    <span className={s.facturaPac}>
                      <strong>{f.paciente}</strong>
                      <span className={s.facturaMeta}>
                        {f.dni ? `DNI ${f.dni}` : 'Sin DNI'} · {f.siniestro ? `Siniestro ${f.siniestro}` : 'Sin siniestro'} · {fechaCorta(f.fecha)}
                      </span>
                    </span>
                    <span className={s.facturaTags}>
                      <span className={s.tag}>{f.art}</span>
                      <span className={f.estado === 'cerrado' ? s.tagOk : s.tagBorrador}>{f.estado === 'cerrado' ? 'Cerrada' : 'Borrador'}</span>
                      <span className={s.tag}>{plural(f.items.length, 'práctica', 'prácticas')}</span>
                    </span>
                    <span className={s.facturaMonto}>{pesos(f.honorarios)}</span>
                    <span className={s.chevron} aria-hidden="true">▾</span>
                  </summary>
                  <div className={s.facturaBody}>
                    <div className="rt-wrap">
                      <table className={`${s.tabla} rt-stack`}>
                        <thead>
                          <tr><th>Descripción</th><th>Tipo</th><th>Código</th><th>Rol</th><th>Cant.</th><th>Honorario</th></tr>
                        </thead>
                        <tbody>
                          {f.items.map((l, i) => (
                            <tr key={i}>
                              <td className="rt-title">{l.descripcion || 'Sin descripción'}</td>
                              <td data-label="Tipo">{l.tipo}</td>
                              <td data-label="Código" className={s.mono}>{l.codigo || '-'}</td>
                              <td data-label="Rol">{l.rol || '-'}</td>
                              <td data-label="Cantidad" className={s.num}>{l.cantidad ?? 1}</td>
                              <td data-label="Honorario" className={`${s.num} ${s.fuerte}`}>{pesos(l.honorario)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className={s.facturaPie}>
                      <Link href={`/admin/Facturacion/Facturados/${f.id}`} className={s.btnSec}>Abrir factura</Link>
                      <span>Total del médico en esta factura: <strong>{pesos(f.honorarios)}</strong></span>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ================================================================
   Directorio
   ================================================================ */
function Directorio({ datos, doctors, onVer }) {
  const [buscar, setBuscar] = useState('');
  const q = useDeferredValue(buscar.trim().toLowerCase());
  const porClave = useMemo(() => new Map(datos.medicos.map((m) => [m.clave, m])), [datos.medicos]);

  const lista = useMemo(() => doctors
    .filter((d) => !q || [d.apellido, d.nombre, d.matricula, d.especialidad, d.telefono]
      .some((v) => String(v || '').toLowerCase().includes(q))),
  [doctors, q]);

  const fueraListado = datos.medicos.filter((m) => !m.sinMedico && !m.enListado);

  return (
    <div className={s.col}>
      <div className={s.filtros}>
        <label className={`${s.filtroGrupo} ${s.crece}`}>
          <span className={s.filtroLabel}>Buscar</span>
          <input type="search" className={s.input} placeholder="Apellido, nombre, matrícula, especialidad o teléfono" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </label>
        <Link href="/admin/medicos/nuevo" className={s.btnPri}>+ Nuevo médico</Link>
      </div>

      <section className={s.panel}>
        <h2 className={s.panelTitulo}>Médicos del listado <span className={s.contador}>{lista.length}</span></h2>
        <p className={s.panelNota}>Los honorarios son los del período y las facturas elegidas arriba.</p>
        {lista.length === 0 ? (
          <div className={s.vacioChico}>No se encontraron médicos.</div>
        ) : (
          <div className="rt-wrap">
            <table className={`${s.tabla} rt-stack`}>
              <thead>
                <tr><th>#</th><th>Apellido y nombre</th><th>Matrícula</th><th>Especialidad</th><th>Teléfono</th><th>Honorarios</th><th>Facturas</th><th>Acciones</th></tr>
              </thead>
              <tbody>
                {lista.map((d, i) => {
                  const clave = claveDeDoctor(d);
                  const m = porClave.get(clave);
                  const tel = String(d.telefono || '').replace(/\D/g, '');
                  return (
                    <tr key={d.id}>
                      <td data-label="N°" className={s.num}>{d.numero ?? i + 1}</td>
                      <td className="rt-title">{nombreDoctor(d)}</td>
                      <td data-label="Matrícula">{d.matricula || '-'}</td>
                      <td data-label="Especialidad">{d.especialidad || '-'}</td>
                      <td data-label="Teléfono">
                        {tel ? (
                          <a href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" className={s.wa} title="Abrir WhatsApp">{d.telefono}</a>
                        ) : '-'}
                      </td>
                      <td data-label="Honorarios" className={`${s.num} ${m ? s.fuerte : s.apagado}`}>{m ? pesos(m.honorarios) : '$ 0,00'}</td>
                      <td data-label="Facturas" className={s.num}>{m?.facturas || 0}</td>
                      <td data-label="Acciones">
                        <span className={s.acciones}>
                          <button type="button" className={s.btnChico} onClick={() => onVer(clave)}>Balance</button>
                          <Link href={`/admin/medicos/${d.id}`} className={s.btnChico}>Editar</Link>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {fueraListado.length > 0 && (
        <section className={s.panel}>
          <h2 className={s.panelTitulo}>Nombres en facturas que no están en el listado <span className={s.contador}>{fueraListado.length}</span></h2>
          <p className={s.panelNota}>
            Se escribieron a mano en la factura o el médico se borró o cambió de nombre. Cargalo con “+ Nuevo médico” con el mismo apellido y nombre para que se sume a su ficha.
          </p>
          <ul className={s.ranking}>
            {fueraListado.map((m) => (
              <li key={m.clave}>
                <button type="button" className={s.rankFila} onClick={() => onVer(m.clave)}>
                  <span className={s.rankNombre}>{m.nombre}</span>
                  <span className={s.rankMeta}>{plural(m.items, 'práctica', 'prácticas')} · {plural(m.facturas, 'factura', 'facturas')}</span>
                  <Barra valor={m.honorarios} max={fueraListado[0]?.honorarios || 0} />
                  <span className={s.rankValor}>{pesos(m.honorarios)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
