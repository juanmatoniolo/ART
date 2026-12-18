// Cálculos del dashboard de médicos (ROOT > Médicos > Dashboard).
// Fuente: nodo Facturacion (facturas ART). Cada práctica, cirugía o laboratorio
// guarda el profesional como texto en `prestadorNombre` ("APELLIDO, NOMBRE").
import { safeNum } from '../../Facturacion/utils/calculos';

export const TIPOS_ITEM = [
  { campo: 'practicas', label: 'Práctica' },
  { campo: 'cirugias', label: 'Cirugía' },
  { campo: 'laboratorios', label: 'Laboratorio' },
];

const SIN_MEDICO = '__sin_medico__';

/** Nombre comparable: sin tildes, sin "Dr.", sin puntuación, palabras ordenadas
 *  ("Fresco, Alejandro" = "DR. ALEJANDRO FRESCO"). */
export function claveNombre(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bdra?\b\.?/g, ' ')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

/** "Clínica de la Unión" figura como prestador de los gastos sanatoriales: no es un médico. */
export function esClinica(raw) {
  const k = claveNombre(raw);
  return k.includes('clinica') || k.includes('sanatorio');
}

export function estadoFactura(f) {
  return f?.estado || (f?.cerradoAt ? 'cerrado' : 'borrador');
}

/** Fecha que se usa para filtrar: la del cierre si está cerrada; si es borrador, la última modificación. */
export function fechaFactura(f) {
  const est = estadoFactura(f);
  const ts = est === 'cerrado'
    ? (f.cerradoAt || f.closedAt || f.updatedAt || f.createdAt)
    : (f.updatedAt || f.createdAt);
  return Number(ts) || 0;
}

export function nombreDoctor(d) {
  return [d?.apellido, d?.nombre].filter(Boolean).join(', ') || 'Sin nombre';
}

function esFactura(key, f) {
  if (!f || typeof f !== 'object' || key === 'siniestros') return false;
  return Array.isArray(f.practicas) || Array.isArray(f.cirugias) || Array.isArray(f.laboratorios)
    || Array.isArray(f.medicamentos) || Array.isArray(f.descartables) || !!f.paciente;
}

export function mesClave(ts) {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export function mesLabel(clave) {
  const [a, m] = String(clave).split('-');
  const i = Number(m) - 1;
  return MESES[i] ? `${MESES[i]} ${a}` : clave || 'Sin fecha';
}

export function rangoTs(desde, hasta) {
  return {
    desdeTs: desde ? new Date(`${desde}T00:00:00`).getTime() : null,
    hastaTs: hasta ? new Date(`${hasta}T23:59:59.999`).getTime() : null,
  };
}

/**
 * Recorre las facturas y devuelve todo lo que usa el dashboard.
 * filtros: { desde, hasta, estado: 'todas' | 'cerrado' | 'borrador' }
 */
export function analizarFacturas(facturas, doctors, { desde, hasta, estado }) {
  const { desdeTs, hastaTs } = rangoTs(desde, hasta);

  // Médicos del listado, por nombre comparable
  const porClaveDoctor = new Map();
  (doctors || []).forEach((d) => {
    const k = claveNombre(nombreDoctor(d));
    if (k && !porClaveDoctor.has(k)) porClaveDoctor.set(k, d);
  });

  const medicos = new Map(); // clave -> acumulado
  const porArt = new Map();
  const porMes = new Map();
  const practicas = new Map();
  const lineas = [];
  const conteoEstado = { cerrado: 0, borrador: 0 };

  const tot = {
    facturas: 0,
    honorarios: 0,
    honorariosAsignados: 0,
    honorariosSinMedico: 0,
    itemsSinMedico: 0,
    gastos: 0,
    total: 0,
  };

  const medicoDe = (clave, nombreVisible) => {
    if (!medicos.has(clave)) {
      const doc = clave === SIN_MEDICO ? null : porClaveDoctor.get(clave) || null;
      medicos.set(clave, {
        clave,
        sinMedico: clave === SIN_MEDICO,
        doctor: doc,
        nombre: clave === SIN_MEDICO ? 'Sin médico asignado' : doc ? nombreDoctor(doc) : nombreVisible,
        enListado: !!doc,
        honorarios: 0,
        items: 0,
        facturas: new Set(),
        pacientes: new Set(),
        arts: new Map(),
        meses: new Map(),
      });
    }
    return medicos.get(clave);
  };

  Object.entries(facturas || {}).forEach(([id, f]) => {
    if (!esFactura(id, f)) return;
    const est = estadoFactura(f);
    const ts = fechaFactura(f);
    if (desdeTs !== null && ts < desdeTs) return;
    if (hastaTs !== null && ts > hastaTs) return;
    conteoEstado[est === 'cerrado' ? 'cerrado' : 'borrador'] += 1;
    if (estado !== 'todas' && est !== estado) return;

    const pac = f.paciente || {};
    const art = String(pac.artSeguro || f.artNombre || f.artSeguro || '').trim() || 'Sin ART';
    const paciente = String(pac.nombreCompleto || f.nombreCompleto || f.nombre || '').trim() || 'Sin nombre';
    const dni = String(pac.dni || f.dni || '').trim();
    const siniestro = String(pac.nroSiniestro || f.nroSiniestro || '').trim();
    const pacKey = dni || paciente.toLowerCase();
    const mes = mesClave(ts);

    let fHon = 0;
    let fGas = 0;

    TIPOS_ITEM.forEach(({ campo, label }) => {
      (Array.isArray(f[campo]) ? f[campo] : []).forEach((it) => {
        if (!it || typeof it !== 'object') return;
        const hon = safeNum(it.honorarioMedico);
        const gas = safeNum(it.gastoSanatorial);
        fHon += hon;
        fGas += gas;

        const cod = String(it.codigo || '').trim();
        const desc = String(it.descripcion || it.nombre || '').trim();
        const pk = cod || desc || 'Sin código';
        if (!practicas.has(pk)) practicas.set(pk, { codigo: cod, descripcion: desc, veces: 0, honorarios: 0 });
        const pr = practicas.get(pk);
        pr.veces += 1;
        pr.honorarios += hon;

        if (hon <= 0) return; // los renglones de gasto los cobra la clínica

        const raw = String(it.prestadorNombre || '').trim();
        const clave = !raw || esClinica(raw) ? SIN_MEDICO : claveNombre(raw) || SIN_MEDICO;
        const m = medicoDe(clave, raw);
        m.honorarios += hon;
        m.items += 1;
        m.facturas.add(id);
        m.pacientes.add(pacKey);
        m.arts.set(art, (m.arts.get(art) || 0) + hon);
        if (mes) m.meses.set(mes, (m.meses.get(mes) || 0) + hon);

        if (clave === SIN_MEDICO) {
          tot.honorariosSinMedico += hon;
          tot.itemsSinMedico += 1;
        } else {
          tot.honorariosAsignados += hon;
        }

        lineas.push({
          facturaId: id,
          medico: clave,
          estado: est,
          fecha: ts,
          paciente,
          dni,
          art,
          siniestro,
          tipo: label,
          codigo: cod,
          descripcion: desc,
          rol: String(it.prestadorRol || '').trim(),
          cantidad: it.cantidad ?? 1,
          honorario: hon,
        });
      });
    });

    ['medicamentos', 'descartables'].forEach((campo) => {
      (Array.isArray(f[campo]) ? f[campo] : []).forEach((it) => {
        fGas += safeNum(it?.gastoSanatorial ?? it?.total);
      });
    });

    tot.facturas += 1;
    tot.honorarios += fHon;
    tot.gastos += fGas;
    tot.total += fHon + fGas;

    if (!porArt.has(art)) porArt.set(art, { art, honorarios: 0, gastos: 0, facturas: 0 });
    const a = porArt.get(art);
    a.honorarios += fHon;
    a.gastos += fGas;
    a.facturas += 1;

    if (mes) {
      if (!porMes.has(mes)) porMes.set(mes, { mes, honorarios: 0, gastos: 0, facturas: 0 });
      const pm = porMes.get(mes);
      pm.honorarios += fHon;
      pm.gastos += fGas;
      pm.facturas += 1;
    }
  });

  const listaMedicos = Array.from(medicos.values())
    .map((m) => ({
      ...m,
      facturas: m.facturas.size,
      pacientes: m.pacientes.size,
      arts: Array.from(m.arts.entries()).map(([art, hon]) => ({ art, honorarios: hon })).sort((x, y) => y.honorarios - x.honorarios),
      meses: Array.from(m.meses.entries()).map(([mes, hon]) => ({ mes, honorarios: hon })).sort((x, y) => y.mes.localeCompare(x.mes)),
    }))
    .sort((x, y) => (x.sinMedico - y.sinMedico) || (y.honorarios - x.honorarios));

  return {
    tot,
    conteoEstado,
    medicos: listaMedicos,
    porClaveDoctor,
    porArt: Array.from(porArt.values()).sort((x, y) => (y.honorarios + y.gastos) - (x.honorarios + x.gastos)),
    porMes: Array.from(porMes.values()).sort((x, y) => y.mes.localeCompare(x.mes)),
    practicas: Array.from(practicas.values()).sort((x, y) => y.veces - x.veces).slice(0, 15),
    lineas,
  };
}

/** Agrupa las líneas de un médico por factura (para el balance). */
export function facturasDeMedico(lineas, clave) {
  const map = new Map();
  lineas.forEach((l) => {
    if (l.medico !== clave) return;
    if (!map.has(l.facturaId)) {
      map.set(l.facturaId, {
        id: l.facturaId, estado: l.estado, fecha: l.fecha, paciente: l.paciente, dni: l.dni,
        art: l.art, siniestro: l.siniestro, honorarios: 0, items: [],
      });
    }
    const g = map.get(l.facturaId);
    g.honorarios += l.honorario;
    g.items.push(l);
  });
  return Array.from(map.values());
}

export function claveDeDoctor(d) {
  return claveNombre(nombreDoctor(d));
}

export { SIN_MEDICO };
