"use client";
// Estadísticas de internación (Habitaciones > Estadísticas). Solo Admisión, ROOT y SUPERROOT.
// Fuente: `habitaciones/historial` (estadías ya terminadas por egreso o traslado) + las camas
// ocupadas ahora. Una internación = las estadías seguidas de un mismo paciente (los traslados
// se unen: el egreso de una cama y el ingreso a la otra quedan a menos de 10 minutos).
//
// Rediseño 2026-12-18 (pedido del usuario): se ve por día, mes o año; dos medidas claras:
//   - Pacientes internados: internaciones que estuvieron en cama en algún momento del período.
//   - Días ocupados (antes "días cobrables"; no todos se cobran igual): días corridos de cama
//     ocupada. Cada fecha entre la entrada y la salida (sin contar el día de salida) es un día; una
//     internación de un solo día cuenta 1. Así piso + UTI suman el total y se reparten por período.
// Gráficos con Chart.js (barras, una medida por gráfico) y descarga en Excel.
import { useMemo, useState } from "react";
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip } from "chart.js";
import { Bar } from "react-chartjs-2";
import { Download } from "lucide-react";
import { siglaCobertura } from "@/lib/ingresoUnico";
import { diasPorTipo, textoDias, clavePaciente, UNION_MS } from "@/lib/diasInternacion";
import { notify } from "@/lib/notify";
import s from "./admision.module.css";
import e from "./estadisticas.module.css";

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip);

const DIA = 24 * 60 * 60 * 1000;
const lista = (obj) => Object.entries(obj || {}).map(([id, v]) => ({ id, ...v }));
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MESES_LARGO = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DIAS_SEMANA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const COBERTURAS = { ART: "ART", PAMI: "PAMI", OS: "Obra social", P: "Particular", "": "Sin dato" };
const POR = [["dia", "Por día"], ["mes", "Por mes"], ["anio", "Por año"]];
const fechaCorta = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-");
const num = (n) => Number(n || 0).toLocaleString("es-AR");
const inicioDia = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const sumarDias = (ts, n) => { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); };
const mesInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
/** Nombre de la ART u obra social (sin el prefijo "ART"). */
const entidad = (p, cob) => {
  const t = String(p?.cobertura || "").trim().toUpperCase();
  if (cob === "ART") return t.replace(/^ART\b\s*/, "") || "ART sin especificar";
  return t && t !== "OS" && t !== "OBRA SOCIAL" ? t : "Obra social sin especificar";
};

// Colores (paleta de gráficos validada para fondo oscuro): una medida = un color en toda la pantalla
// Cada cobertura tiene su color fijo en los dos gráficos (paleta validada: separación para daltonismo,
// contraste 3:1 sobre el fondo de los paneles). "Sin dato" en gris neutro, solo si aparece.
const COBS = [
  { id: "PAMI", label: "PAMI", color: "#338ced" },
  { id: "OS", label: "Obra social", color: "#e76624" },
  { id: "ART", label: "ART", color: "#00a888" },
  { id: "P", label: "Particular", color: "#d28e05" },
  { id: "", label: "Sin dato", color: "#64748b" },
];
const SUPERFICIE = "#111827";
const porCob = () => Object.fromEntries(COBS.map((c) => [c.id, 0]));
const TEXTO = "#cbd5e1";
const TEXTO_SUAVE = "#94a3b8";
const GRILLA = "rgba(148, 163, 184, 0.14)";

/** Fechas ocupadas de una internación: [{ dia, tipo }]. Ver comentario de arriba. */
function fechasOcupadas(estadias) {
  const out = [];
  for (const x of estadias) {
    for (let d = inicioDia(x.desde), fin = inicioDia(x.hasta); d < fin; d = sumarDias(d, 1)) out.push({ dia: d, tipo: x.tipo });
  }
  if (!out.length && estadias.length) out.push({ dia: inicioDia(estadias[0].desde), tipo: estadias[estadias.length - 1].tipo });
  return out;
}

export default function EstadisticasCamas({ data, camas, tipoCama, ubicacionDe, habNombreDe, ahora }) {
  const [por, setPor] = useState("mes");
  const [mes, setMes] = useState(() => mesInput(ahora)); // vista por día
  const [anio, setAnio] = useState("12m"); // vista por mes
  const [tipo, setTipo] = useState("TODOS");

  // Estadías: historial + ocupación actual
  const estadias = useMemo(() => {
    const out = [];
    const camaPorId = Object.fromEntries(camas.map((c) => [c.id, c]));
    for (const [camaId, regs] of Object.entries(data?.historial || {})) {
      const c = camaPorId[camaId];
      for (const h of lista(regs)) {
        if (!h.desde || !h.hasta) continue;
        out.push({ camaId, habId: c?.habId, tipo: c ? tipoCama(c) : "PISO", paciente: h.paciente || {}, desde: h.desde, hasta: h.hasta, enCurso: false });
      }
    }
    for (const c of camas) {
      if (c.estado !== "ocupada" || !c.paciente?.desde) continue;
      out.push({ camaId: c.id, habId: c.habId, tipo: tipoCama(c), paciente: c.paciente, desde: c.paciente.desde, hasta: ahora, enCurso: true });
    }
    return out.sort((a, b) => a.desde - b.desde);
  }, [data, camas, tipoCama, ahora]);

  // Internaciones: estadías seguidas del mismo paciente
  const internaciones = useMemo(() => {
    const abiertas = new Map();
    const out = [];
    for (const st of estadias) {
      const k = clavePaciente(st.paciente);
      const prev = k && abiertas.get(k);
      if (prev && st.desde - prev.hasta <= UNION_MS) {
        prev.estadias.push(st);
        prev.hasta = Math.max(prev.hasta, st.hasta);
        prev.enCurso = prev.enCurso || st.enCurso;
        continue;
      }
      const nueva = { paciente: st.paciente, desde: st.desde, hasta: st.hasta, enCurso: st.enCurso, estadias: [st] };
      out.push(nueva);
      if (k) abiertas.set(k, nueva);
    }
    for (const i of out) {
      i.split = diasPorTipo(i.estadias);
      i.fechas = fechasOcupadas(i.estadias);
      i.traslados = i.estadias.length - 1;
      i.cob = siglaCobertura(i.paciente);
    }
    return out;
  }, [estadias]);

  const anios = useMemo(() => {
    const set = new Set(internaciones.map((i) => new Date(i.desde).getFullYear()));
    set.add(new Date(ahora).getFullYear());
    return [...set].sort((a, b) => b - a);
  }, [internaciones, ahora]);

  // Períodos del gráfico (columnas) y rango total elegido
  const rango = useMemo(() => {
    const hoy = new Date(ahora);
    let periodos;
    let titulo;
    if (por === "dia") {
      const [y, m] = mes.split("-").map(Number);
      const dias = new Date(y, m, 0).getDate();
      periodos = Array.from({ length: dias }, (_, k) => {
        const ini = new Date(y, m - 1, k + 1).getTime();
        return { ini, fin: sumarDias(ini, 1), corto: String(k + 1), largo: new Date(ini).toLocaleDateString("es-AR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }) };
      });
      titulo = `${MESES_LARGO[m - 1]} ${y}`;
    } else if (por === "mes") {
      const base = anio === "12m" ? new Date(hoy.getFullYear(), hoy.getMonth() - 11, 1) : new Date(Number(anio), 0, 1);
      periodos = Array.from({ length: 12 }, (_, k) => {
        const d = new Date(base.getFullYear(), base.getMonth() + k, 1);
        return { ini: d.getTime(), fin: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(), corto: anio === "12m" ? `${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` : MESES[d.getMonth()], largo: `${MESES_LARGO[d.getMonth()]} ${d.getFullYear()}` };
      });
      titulo = anio === "12m" ? "Últimos 12 meses" : `Año ${anio}`;
    } else {
      const ys = [...anios].sort((a, b) => a - b);
      periodos = ys.map((y) => ({ ini: new Date(y, 0, 1).getTime(), fin: new Date(y + 1, 0, 1).getTime(), corto: String(y), largo: `Año ${y}` }));
      titulo = ys.length > 1 ? `${ys[0]} a ${ys[ys.length - 1]}` : `Año ${ys[0]}`;
    }
    // Los períodos que todavía no empezaron se muestran vacíos; el rango total corta en "ahora"
    return { periodos, titulo, ini: periodos[0].ini, fin: Math.min(periodos[periodos.length - 1].fin, ahora) };
  }, [por, mes, anio, anios, ahora]);

  const st = useMemo(() => {
    const deTipo = (t) => tipo === "TODOS" || t === tipo;
    const toca = (i, ini, fin) => i.estadias.some((x) => deTipo(x.tipo) && x.desde < fin && x.hasta > ini);
    const ingresaEn = (i, ini, fin) => i.desde >= ini && i.desde < fin && i.estadias.some((x) => deTipo(x.tipo));
    const diasEn = (i, ini, fin) => i.fechas.filter((f) => deTipo(f.tipo) && f.dia >= ini && f.dia < fin).length;

    const porPeriodo = rango.periodos.map((p) => {
      let pacientes = 0, ingresos = 0, dias = 0;
      const pacCob = porCob();
      const ingCob = porCob();
      if (p.ini < ahora) {
        for (const i of internaciones) {
          const c = i.cob in pacCob ? i.cob : "";
          if (toca(i, p.ini, p.fin)) { pacientes++; pacCob[c]++; }
          if (ingresaEn(i, p.ini, p.fin)) { ingresos++; ingCob[c]++; }
          dias += diasEn(i, p.ini, p.fin);
        }
      }
      return { ...p, pacientes, ingresos, dias, pacCob, ingCob, futuro: p.ini >= ahora };
    });

    const { ini, fin } = rango;
    const ints = internaciones.filter((i) => toca(i, ini, fin)).map((i) => ({ ...i, diasPeriodo: diasEn(i, ini, fin) }));
    const ingresos = internaciones.filter((i) => ingresaEn(i, ini, fin));
    const diasPiso = ints.reduce((a, i) => a + i.fechas.filter((f) => f.tipo !== "UTI" && f.dia >= ini && f.dia < fin).length, 0);
    const diasUti = ints.reduce((a, i) => a + i.fechas.filter((f) => f.tipo === "UTI" && f.dia >= ini && f.dia < fin).length, 0);
    const diasTotal = ints.reduce((a, i) => a + i.diasPeriodo, 0);
    const camasTipo = camas.filter((c) => deTipo(tipoCama(c)));
    const diasRango = Math.max(1, Math.round((inicioDia(fin) - inicioDia(ini)) / DIA));

    // Habitaciones y camas: pacientes y días ocupados dentro del período
    const habs = {};
    const cms = {};
    for (const i of ints) {
      const vistas = new Set();
      for (const x of i.estadias) {
        if (!deTipo(x.tipo) || !(x.desde < fin && x.hasta > ini)) continue;
        const dias = fechasOcupadas([x]).filter((f) => f.dia >= ini && f.dia < fin).length;
        const h = (habs[x.habId || "?"] ||= { label: habNombreDe(x.habId) || "Habitación eliminada", pacientes: 0, dias: 0 });
        const c = (cms[x.camaId] ||= { label: ubicacionDe(x.camaId) || "Cama eliminada", pacientes: 0, dias: 0 });
        if (!vistas.has("h" + x.habId)) { h.pacientes++; vistas.add("h" + x.habId); }
        if (!vistas.has("c" + x.camaId)) { c.pacientes++; vistas.add("c" + x.camaId); }
        h.dias += dias;
        c.dias += dias;
      }
    }
    const orden = (o, n) => Object.values(o).sort((a, b) => b.dias - a.dias || b.pacientes - a.pacientes).slice(0, n);

    // Cobertura y, dentro de ART y OS, la entidad
    const cob = {};
    const arts = {};
    const oss = {};
    for (const i of ints) {
      const r = (cob[i.cob] ||= { label: COBERTURAS[i.cob] || i.cob, pacientes: 0, dias: 0 });
      r.pacientes++; r.dias += i.diasPeriodo;
      if (i.cob === "ART" || i.cob === "OS") {
        const grupo = i.cob === "ART" ? arts : oss;
        const n = entidad(i.paciente, i.cob);
        const g = (grupo[n] ||= { label: n, pacientes: 0, dias: 0 });
        g.pacientes++; g.dias += i.diasPeriodo;
      }
    }

    // Duración (internación completa) e ingresos por día de la semana y horario
    const tramos = [
      { label: "1 día", min: 1, max: 1 }, { label: "2 a 3 días", min: 2, max: 3 }, { label: "4 a 7 días", min: 4, max: 7 },
      { label: "8 a 14 días", min: 8, max: 14 }, { label: "15 días o más", min: 15, max: Infinity },
    ].map((t) => ({ label: t.label, pacientes: ingresos.filter((i) => i.split.total >= t.min && i.split.total <= t.max).length }));
    const semana = DIAS_SEMANA.map((label) => ({ label, pacientes: 0 }));
    const franjas = [{ label: "0 a 6 h", pacientes: 0 }, { label: "6 a 12 h", pacientes: 0 }, { label: "12 a 18 h", pacientes: 0 }, { label: "18 a 24 h", pacientes: 0 }];
    for (const i of ingresos) {
      const d = new Date(i.desde);
      semana[d.getDay()].pacientes++;
      franjas[Math.floor(d.getHours() / 6)].pacientes++;
    }

    return {
      porPeriodo,
      ints,
      pacientes: ints.length,
      ingresos: ingresos.length,
      traslados: ints.reduce((a, i) => a + i.traslados, 0),
      diasTotal,
      diasPiso,
      diasUti,
      promedio: ingresos.length ? ingresos.reduce((a, i) => a + i.split.total, 0) / ingresos.length : 0,
      ocupacion: camasTipo.length ? (diasTotal / (camasTipo.length * diasRango)) * 100 : 0,
      camasTotal: camasTipo.length,
      internadosHoy: camasTipo.filter((c) => c.estado === "ocupada").length,
      habs: orden(habs, 12),
      camas: orden(cms, 10),
      cob: Object.values(cob).sort((a, b) => b.pacientes - a.pacientes),
      arts: Object.values(arts).sort((a, b) => b.pacientes - a.pacientes).slice(0, 12),
      oss: Object.values(oss).sort((a, b) => b.pacientes - a.pacientes).slice(0, 12),
      tramos,
      semana: [...semana.slice(1), semana[0]],
      franjas,
      topPacientes: [...ints].sort((a, b) => b.split.total - a.split.total).slice(0, 10),
    };
  }, [internaciones, camas, tipoCama, rango, tipo, habNombreDe, ubicacionDe, ahora]);

  // Coberturas que se muestran: las cuatro siempre; "Sin dato" solo si hay alguno en el período
  const cobsVisibles = COBS.filter((c) => c.id !== "" || st.porPeriodo.some((p) => p.pacCob[""] || p.ingCob[""]));
  const unidad = por === "dia" ? "día" : por === "mes" ? "mes" : "año";
  const etiquetaTipo = tipo === "TODOS" ? "piso y UTI" : tipo === "PISO" ? "piso" : "UTI";

  const descargar = async () => {
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const hoja = (filas, nombre, anchos) => {
        const ws = XLSX.utils.json_to_sheet(filas);
        if (anchos) ws["!cols"] = anchos.map((wch) => ({ wch }));
        XLSX.utils.book_append_sheet(wb, ws, nombre);
      };
      hoja(st.porPeriodo.filter((p) => !p.futuro).map((p) => ({
        Período: p.largo,
        "Pacientes internados": p.pacientes,
        ...Object.fromEntries(cobsVisibles.map((c) => [`Internados ${c.label}`, p.pacCob[c.id]])),
        Ingresos: p.ingresos,
        ...Object.fromEntries(cobsVisibles.map((c) => [`Ingresos ${c.label}`, p.ingCob[c.id]])),
        "Días ocupados": p.dias,
      })), `Por ${unidad}`, [24, 20, ...cobsVisibles.map(() => 16), 10, ...cobsVisibles.map(() => 16), 14]);
      hoja(st.ints.map((i) => ({
        Paciente: i.paciente?.nombre || "",
        DNI: i.paciente?.dni || i.paciente?.documento || "",
        Cobertura: i.paciente?.cobertura || COBERTURAS[i.cob] || "",
        Ingreso: fechaCorta(i.desde),
        Egreso: i.enCurso ? "Internado" : fechaCorta(i.hasta),
        Camas: [...new Set(i.estadias.map((x) => ubicacionDe(x.camaId) || "?"))].join(" > "),
        "Días piso (internación completa)": i.split.piso,
        "Días UTI (internación completa)": i.split.uti,
        "Días ocupados (internación completa)": i.split.total,
        "Días ocupados en el período": i.diasPeriodo,
      })), "Internaciones", [32, 12, 22, 16, 16, 28, 14, 14, 16, 16]);
      hoja(st.cob.map((r) => ({ Cobertura: r.label, Pacientes: r.pacientes, "Días ocupados": r.dias })), "Por cobertura", [22, 12, 14]);
      hoja(st.habs.map((r) => ({ Habitación: r.label, Pacientes: r.pacientes, "Días ocupados": r.dias })), "Por habitación", [22, 12, 14]);
      hoja([
        { Dato: "Período", Valor: rango.titulo },
        { Dato: "Camas", Valor: etiquetaTipo },
        { Dato: "Pacientes internados", Valor: st.pacientes },
        { Dato: "Ingresos", Valor: st.ingresos },
        { Dato: "Días ocupados", Valor: st.diasTotal },
        { Dato: "Días ocupados en piso", Valor: st.diasPiso },
        { Dato: "Días ocupados en UTI", Valor: st.diasUti },
        { Dato: "Estadía promedio (días)", Valor: Number(st.promedio.toFixed(1)) },
        { Dato: "Ocupación (%)", Valor: Math.round(st.ocupacion) },
      ], "Resumen", [26, 22]);
      const nombre = `internaciones_${por === "dia" ? mes : por === "mes" ? anio : "anios"}_${tipo.toLowerCase()}.xlsx`;
      XLSX.writeFile(wb, nombre);
    } catch (err) {
      notify.error("No se pudo generar el Excel: " + (err?.message || err));
    }
  };

  const sinDatos = internaciones.length === 0;

  return (
    <div className={e.wrap}>
      <div className={e.filtros}>
        <div className={s.seg} role="group" aria-label="Ver por">
          {POR.map(([id, label]) => <button key={id} type="button" aria-pressed={por === id} onClick={() => setPor(id)}>{label}</button>)}
        </div>
        {por === "dia" && (
          <label className={e.filtroCampo}>
            <span>Mes</span>
            <input type="month" className={s.input} value={mes} max={mesInput(ahora)} onChange={(ev) => ev.target.value && setMes(ev.target.value)} />
          </label>
        )}
        {por === "mes" && (
          <label className={e.filtroCampo}>
            <span>Año</span>
            <select className={s.select} value={anio} onChange={(ev) => setAnio(ev.target.value)}>
              <option value="12m">Últimos 12 meses</option>
              {anios.map((y) => <option key={y} value={String(y)}>{y}</option>)}
            </select>
          </label>
        )}
        <div className={s.seg} role="group" aria-label="Tipo de cama">
          {[["TODOS", "Todas"], ["PISO", "Piso"], ["UTI", "UTI"]].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tipo === id} onClick={() => setTipo(id)}>{label}</button>
          ))}
        </div>
        <button type="button" className={`${s.btn} ${e.descargar}`} onClick={descargar} disabled={sinDatos}>
          <Download size={16} aria-hidden /> Descargar Excel
        </button>
      </div>

      {sinDatos && (
        <div className={`${s.card} ${s.empty}`}>
          Todavía no hay internaciones registradas en el croquis. Las estadísticas se arman con los ingresos, traslados y egresos que se hagan desde Habitaciones.
        </div>
      )}

      <h3 className={e.periodo}>{rango.titulo} <span>· camas de {etiquetaTipo}</span></h3>

      <div className={e.kpis}>
        <Kpi label="Pacientes internados" valor={num(st.pacientes)} nota={`${num(st.ingresos)} ingresaron en el período`} />
        <Kpi label="Días ocupados" valor={num(st.diasTotal)} nota={`${num(st.diasPiso)} en piso · ${num(st.diasUti)} en UTI`} />
        <Kpi label="Estadía promedio" valor={`${st.promedio.toLocaleString("es-AR", { maximumFractionDigits: 1 })} ${Math.round(st.promedio * 10) === 10 ? "día" : "días"}`} nota="por internación que ingresó" />
        <Kpi label="Ocupación" valor={`${Math.round(st.ocupacion)}%`} nota={`días ocupados sobre ${num(st.camasTotal)} camas`} />
        <Kpi label="Internados ahora" valor={`${num(st.internadosHoy)} de ${num(st.camasTotal)}`} nota="camas ocupadas hoy" />
      </div>

      <ul className={e.leyenda} aria-label="Colores por cobertura">
        {cobsVisibles.map((c) => (
          <li key={c.id}><span className={e.muestra} style={{ "--kpi": c.color }} aria-hidden />{c.label}</li>
        ))}
      </ul>
      <div className={e.grid2}>
        <Panel titulo={`Pacientes internados por ${unidad}`} nota={`Pacientes que estuvieron en cama ese ${unidad}, aunque hayan ingresado antes. Arriba de cada barra, el total.`}>
          <Columnas periodos={st.porPeriodo} campo="pacCob" totalCampo="pacientes" cobs={cobsVisibles} unidad="pacientes internados" />
        </Panel>
        <Panel titulo={`Ingresos por ${unidad}`} nota={`Pacientes que ingresaron ese ${unidad}, por cobertura. Arriba de cada barra, el total.`}>
          <Columnas periodos={st.porPeriodo} campo="ingCob" totalCampo="ingresos" cobs={cobsVisibles} unidad="ingresos" />
        </Panel>
      </div>

      <details className={e.tablaDet}>
        <summary>Ver la tabla por {unidad}</summary>
        <div className="rt-wrap">
          <table className={`${e.tabla} rt-stack`}>
            <thead><tr><th>{unidad === "día" ? "Día" : unidad === "mes" ? "Mes" : "Año"}</th><th>Pacientes internados</th><th>Ingresos</th>{cobsVisibles.map((c) => <th key={c.id}>Ingresos {c.label}</th>)}<th>Días ocupados</th></tr></thead>
            <tbody>
              {st.porPeriodo.filter((p) => !p.futuro).map((p) => (
                <tr key={p.ini}><td className="rt-title">{p.largo}</td><td data-label="Pacientes" className={e.num}>{num(p.pacientes)}</td><td data-label="Ingresos" className={e.num}>{num(p.ingresos)}</td>{cobsVisibles.map((c) => <td key={c.id} data-label={`Ingresos ${c.label}`} className={e.num}>{num(p.ingCob[c.id])}</td>)}<td data-label="Días ocupados" className={e.num}>{num(p.dias)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <div className={e.grid2}>
        <Panel titulo="Por cobertura" nota="Pacientes internados en el período y sus días ocupados.">
          <Ranking items={st.cob} />
        </Panel>
        <Panel titulo="Habitaciones más usadas" nota="Ordenadas por días ocupados en el período.">
          <Ranking items={st.habs} />
        </Panel>
      </div>

      <Panel titulo="Pacientes con más días" nota="Internación completa, con traslados: días en piso, en UTI y el total.">
        {st.topPacientes.length === 0 ? <div className={s.muted}>Sin internaciones en el período.</div> : (
          <div className="rt-wrap">
            <table className={`${e.tabla} rt-stack`}>
              <thead><tr><th>Paciente</th><th>Cobertura</th><th>Ingreso</th><th>Egreso</th><th>Camas</th><th>Piso</th><th>UTI</th><th>Días ocupados</th></tr></thead>
              <tbody>
                {st.topPacientes.map((i, k) => (
                  <tr key={`${i.desde}-${k}`}>
                    <td className="rt-title"><b>{i.paciente?.nombre || "Sin nombre"}</b>{i.paciente?.dni ? <span className={s.muted}> · DNI {i.paciente.dni}</span> : null}</td>
                    <td data-label="Cobertura">{i.paciente?.cobertura || COBERTURAS[i.cob] || "-"}</td>
                    <td data-label="Ingreso">{fechaCorta(i.desde)}</td>
                    <td data-label="Egreso">{i.enCurso ? <span className={e.enCurso}>Internado</span> : fechaCorta(i.hasta)}</td>
                    <td data-label="Camas">{[...new Set(i.estadias.map((x) => ubicacionDe(x.camaId) || "?"))].join(" → ")}</td>
                    <td data-label="Días piso" className={e.num}>{num(i.split.piso)}</td>
                    <td data-label="Días UTI" className={e.num}>{num(i.split.uti)}</td>
                    <td data-label="Días ocupados" className={e.num}><b>{num(i.split.total)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className={e.grid3}>
        <Panel titulo="ART que más internan"><Ranking items={st.arts} /></Panel>
        <Panel titulo="Obras sociales que más internan"><Ranking items={st.oss} /></Panel>
        <Panel titulo="Camas más usadas"><Ranking items={st.camas} /></Panel>
        <Panel titulo="Duración de la internación" nota="Pacientes que ingresaron en el período."><Ranking items={st.tramos} sinDias ordenFijo /></Panel>
        <Panel titulo="Ingresos por día de la semana"><Ranking items={st.semana} sinDias ordenFijo /></Panel>
        <Panel titulo="Ingresos por horario"><Ranking items={st.franjas} sinDias ordenFijo /></Panel>
      </div>

      <p className={s.muted}>
        Se cuentan las internaciones registradas en el croquis (ingreso a cama, traslados y egresos). Los pacientes cargados &quot;sin cama&quot; no entran.
        Días ocupados: cada fecha de cama ocupada entre la entrada y la salida, sin contar el día de salida; mínimo 1 por internación.
      </p>
    </div>
  );
}

function Kpi({ label, valor, nota }) {
  return (
    <div className={e.kpi}>
      <div className={e.kpiLabel}>{label}</div>
      <div className={e.kpiValor}>{valor}</div>
      {nota && <div className={e.kpiNota}>{nota}</div>}
    </div>
  );
}

function Panel({ titulo, nota, children }) {
  return (
    <section className={e.panel}>
      <h3 className={e.panelTitulo}>{titulo}</h3>
      {nota && <p className={e.panelNota}>{nota}</p>}
      {children}
    </section>
  );
}

// Escribe el total arriba de cada columna apilada cuando entran (pocas columnas); si no, queda el tooltip y la tabla
const totalesArriba = {
  id: "totalesArriba",
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts?.mostrar || !opts.totales) return;
    const { ctx } = chart;
    const meta = chart.getDatasetMeta(0);
    ctx.save();
    ctx.fillStyle = TEXTO;
    ctx.font = "700 11px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    opts.totales.forEach((v, k) => {
      const bar = meta.data[k];
      if (v && bar) ctx.fillText(num(v), bar.x, chart.scales.y.getPixelForValue(v) - 3);
    });
    ctx.restore();
  },
};

/** Columnas apiladas por cobertura (una medida: pacientes internados o ingresos). */
function Columnas({ periodos, campo, totalCampo, cobs, unidad }) {
  const pocos = periodos.length <= 16;
  const totales = periodos.map((p) => p[totalCampo]);
  const vacio = totales.every((v) => !v);
  const datos = {
    labels: periodos.map((p) => p.corto),
    datasets: cobs.map((c) => ({
      label: c.label,
      data: periodos.map((p) => p[campo][c.id]),
      backgroundColor: c.color,
      hoverBackgroundColor: c.color,
      borderColor: SUPERFICIE, // separación de 1 px entre tramos de la columna
      borderWidth: { top: 1, bottom: 0, left: 0, right: 0 },
      borderSkipped: false,
      maxBarThickness: 44,
    })),
  };
  const opciones = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    layout: { padding: { top: pocos ? 18 : 4 } },
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      totalesArriba: { mostrar: pocos, totales },
      tooltip: {
        backgroundColor: "#0b1220",
        borderColor: "#334155",
        borderWidth: 1,
        padding: 10,
        titleColor: "#f1f5f9",
        bodyColor: TEXTO,
        footerColor: "#f1f5f9",
        boxPadding: 4,
        filter: (item) => item.raw > 0,
        itemSort: (a, b) => a.datasetIndex - b.datasetIndex,
        callbacks: {
          title: (items) => periodos[items[0].dataIndex].largo,
          label: (item) => ` ${item.dataset.label}: ${num(item.raw)}`,
          footer: (items) => {
            const p = periodos[items[0]?.dataIndex];
            if (!p) return "";
            if (p.futuro) return "Todavía no pasó";
            return [`Total ${unidad}: ${num(p[totalCampo])}`, totalCampo === "pacientes" ? `Ingresos: ${num(p.ingresos)}` : `Internados: ${num(p.pacientes)}`];
          },
        },
      },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, border: { color: "#475569" }, ticks: { color: TEXTO_SUAVE, font: { size: 11 }, maxRotation: 0, autoSkip: true, autoSkipPadding: 6 } },
      y: { stacked: true, beginAtZero: true, grid: { color: GRILLA }, border: { display: false }, ticks: { color: TEXTO_SUAVE, font: { size: 11 }, precision: 0, maxTicksLimit: 5 } },
    },
  };
  const texto = periodos.filter((p) => !p.futuro && p[totalCampo]).map((p) => `${p.largo}: ${p[totalCampo]} (${cobs.filter((c) => p[campo][c.id]).map((c) => `${c.label} ${p[campo][c.id]}`).join(", ")})`).join("; ");
  return (
    <div className={e.grafico} role="img" aria-label={`${unidad} por período y cobertura. ${texto || "Sin datos."}`}>
      {vacio && <div className={e.graficoVacio}>Sin {unidad} en este período</div>}
      <Bar data={datos} options={opciones} plugins={[totalesArriba]} />
    </div>
  );
}

/**
 * Ranking legible: nombre, barra de proporción y los dos números escritos
 * ("N pacientes · M días ocupados"). Sin gráfico: se lee de un vistazo en PC y celular.
 */
function Ranking({ items, sinDias = false, ordenFijo = false }) {
  if (!items.length || items.every((i) => !i.pacientes)) return <div className={s.muted}>Sin datos en el período.</div>;
  const campo = sinDias || ordenFijo ? "pacientes" : items.some((i) => i.dias) ? "dias" : "pacientes";
  const max = Math.max(1, ...items.map((i) => i[campo] || 0));
  return (
    <ol className={e.ranking}>
      {items.map((i) => (
        <li key={i.label} className={e.rankFila}>
          <div className={e.rankTexto}>
            <span className={e.rankNombre}>{i.label}</span>
            <span className={e.rankValores}>
              <b>{num(i.pacientes)}</b> {i.pacientes === 1 ? "paciente" : "pacientes"}
              {!sinDias && <> · <b>{num(i.dias)}</b> {i.dias === 1 ? "día" : "días"}</>}
            </span>
          </div>
          <span className={e.rankPista} aria-hidden>
            <span className={e.rankFill} style={{ width: `${((i[campo] || 0) / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ol>
  );
}
