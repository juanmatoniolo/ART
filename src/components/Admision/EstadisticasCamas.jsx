"use client";
// Estadísticas de internación (Habitaciones > Estadísticas). Solo Admisión, ROOT y SUPERROOT.
// Fuente: `habitaciones/historial` (estadías ya terminadas por egreso o traslado) + las camas
// ocupadas ahora. Una internación = las estadías seguidas de un mismo paciente (los traslados
// se unen: el egreso de una cama y el ingreso a la otra quedan a menos de 10 minutos).
// Días cobrables = regla de corte a las 10:00 (mínimo 1). Días de piso y de UTI = días corridos de cada
// tramo (lib/diasInternacion: diasPorTipo), así se ve cuánto de una internación fue en cada lugar.
// Cobertura: ART / Obra social / PAMI / Particular y, dentro de ART y OS, cuál (texto de paciente.cobertura).
import { useMemo, useState } from "react";
import { siglaCobertura } from "@/lib/ingresoUnico";
import { diasInternacion, diasPorTipo, textoDias, clavePaciente, UNION_MS } from "@/lib/diasInternacion";
import s from "./admision.module.css";
import e from "./estadisticas.module.css";

const lista = (obj) => Object.entries(obj || {}).map(([id, v]) => ({ id, ...v }));
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const DIAS_SEMANA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const COBERTURAS = { ART: "ART", PAMI: "PAMI", OS: "Obra social", P: "Particular", "": "Sin dato" };
const fechaCorta = (ts) => (ts ? new Date(ts).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-");
/** Nombre de la ART u obra social (sin el prefijo "ART"). */
const entidad = (p, cob) => {
  const t = String(p?.cobertura || "").trim().toUpperCase();
  if (cob === "ART") return t.replace(/^ART\b\s*/, "") || "ART sin especificar";
  return t && t !== "OS" && t !== "OBRA SOCIAL" ? t : "Obra social sin especificar";
};
const num = (n) => Number(n || 0).toLocaleString("es-AR");
const claveMes = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export default function EstadisticasCamas({ data, camas, tipoCama, ubicacionDe, habNombreDe, ahora }) {
  const [periodo, setPeriodo] = useState("12m");
  const [tipo, setTipo] = useState("TODOS");

  // Estadías: historial + ocupación actual
  const estadias = useMemo(() => {
    const out = [];
    const camaPorId = Object.fromEntries(camas.map((c) => [c.id, c]));
    for (const [camaId, regs] of Object.entries(data?.historial || {})) {
      const c = camaPorId[camaId];
      for (const h of lista(regs)) {
        if (!h.desde || !h.hasta) continue;
        out.push({ camaId, habId: c?.habId, tipo: c ? tipoCama(c) : "PISO", paciente: h.paciente || {}, desde: h.desde, hasta: h.hasta, motivo: h.motivo || "egreso", enCurso: false });
      }
    }
    for (const c of camas) {
      if (c.estado !== "ocupada" || !c.paciente?.desde) continue;
      out.push({ camaId: c.id, habId: c.habId, tipo: tipoCama(c), paciente: c.paciente, desde: c.paciente.desde, hasta: ahora, motivo: null, enCurso: true });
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
      i.dias = diasInternacion(i.desde, i.hasta);
      i.split = diasPorTipo(i.estadias);
      i.traslados = i.estadias.length - 1;
      i.tipos = new Set(i.estadias.map((x) => x.tipo));
      i.cob = siglaCobertura(i.paciente);
    }
    return out;
  }, [estadias]);

  // Años con datos, para el selector
  const anios = useMemo(() => {
    const set = new Set(internaciones.map((i) => new Date(i.desde).getFullYear()));
    set.add(new Date(ahora).getFullYear());
    return [...set].sort((a, b) => b - a);
  }, [internaciones, ahora]);

  // Rango del período elegido y meses que muestra el gráfico
  const rango = useMemo(() => {
    const hoy = new Date(ahora);
    if (periodo === "12m") {
      const ini = new Date(hoy.getFullYear(), hoy.getMonth() - 11, 1).getTime();
      const meses = Array.from({ length: 12 }, (_, k) => new Date(hoy.getFullYear(), hoy.getMonth() - 11 + k, 1));
      return { ini, fin: ahora, meses };
    }
    const y = Number(periodo);
    const ini = new Date(y, 0, 1).getTime();
    const fin = Math.min(new Date(y + 1, 0, 1).getTime(), ahora);
    return { ini, fin, meses: Array.from({ length: 12 }, (_, k) => new Date(y, k, 1)) };
  }, [periodo, ahora]);

  const st = useMemo(() => {
    const deTipo = (t) => tipo === "TODOS" || t === tipo;
    const ints = internaciones.filter((i) => i.desde >= rango.ini && i.desde < rango.fin && [...i.tipos].some(deTipo));
    const ests = estadias.filter((x) => deTipo(x.tipo) && x.hasta > rango.ini && x.desde < rango.fin);
    const camasTipo = camas.filter((c) => deTipo(tipoCama(c)));

    // Por mes (según el mes de ingreso)
    const porMes = Object.fromEntries(rango.meses.map((m) => [claveMes(m.getTime()), { internaciones: 0, dias: 0 }]));
    for (const i of ints) {
      const m = porMes[claveMes(i.desde)];
      if (m) { m.internaciones++; m.dias += i.dias; }
    }

    // Habitaciones y camas: estadías y días ocupados dentro del período
    const habs = {};
    const cms = {};
    let msOcupados = 0;
    for (const x of ests) {
      const ms = Math.min(x.hasta, rango.fin) - Math.max(x.desde, rango.ini);
      msOcupados += Math.max(0, ms);
      const dias = diasInternacion(x.desde, x.hasta);
      const h = (habs[x.habId || "?"] ||= { label: habNombreDe(x.habId) || "Habitación eliminada", valor: 0, dias: 0 });
      h.valor++; h.dias += dias;
      const c = (cms[x.camaId] ||= { label: ubicacionDe(x.camaId) || "Cama eliminada", valor: 0, dias: 0 });
      c.valor++; c.dias += dias;
    }
    const ranking = (o) => Object.values(o).sort((a, b) => b.valor - a.valor || b.dias - a.dias).slice(0, 10)
      .map((r) => ({ ...r, detalle: `${textoDias(r.dias)} ocupada` }));

    // Cobertura y, dentro de ART y OS, la entidad
    const cob = {};
    const arts = {};
    const oss = {};
    for (const i of ints) {
      const r = (cob[i.cob] ||= { label: COBERTURAS[i.cob] || i.cob, valor: 0, dias: 0 });
      r.valor++; r.dias += i.dias;
      if (i.cob === "ART" || i.cob === "OS") {
        const grupo = i.cob === "ART" ? arts : oss;
        const n = entidad(i.paciente, i.cob);
        const g = (grupo[n] ||= { label: n, valor: 0, dias: 0 });
        g.valor++; g.dias += i.dias;
      }
    }
    const top = (o) => Object.values(o).sort((a, b) => b.valor - a.valor || b.dias - a.dias).slice(0, 12).map((r) => ({ ...r, detalle: `${textoDias(r.dias)} cobrables` }));

    // Duración
    const tramos = [
      { label: "1 día", min: 1, max: 1 }, { label: "2 a 3 días", min: 2, max: 3 }, { label: "4 a 7 días", min: 4, max: 7 },
      { label: "8 a 14 días", min: 8, max: 14 }, { label: "15 días o más", min: 15, max: Infinity },
    ].map((t) => ({ label: t.label, valor: ints.filter((i) => i.dias >= t.min && i.dias <= t.max).length }));

    // Día de la semana y franja horaria de ingreso
    const semana = DIAS_SEMANA.map((label) => ({ label, valor: 0 }));
    const franjas = [
      { label: "Madrugada (0 a 6)", valor: 0 }, { label: "Mañana (6 a 12)", valor: 0 },
      { label: "Tarde (12 a 18)", valor: 0 }, { label: "Noche (18 a 24)", valor: 0 },
    ];
    for (const i of ints) {
      const d = new Date(i.desde);
      semana[d.getDay()].valor++;
      franjas[Math.floor(d.getHours() / 6)].valor++;
    }

    const diasTotal = ints.reduce((a, i) => a + i.dias, 0);
    const horasPeriodo = Math.max(0, rango.fin - rango.ini);
    return {
      ints,
      total: ints.length,
      diasTotal,
      diasPiso: ints.reduce((a, i) => a + i.split.piso, 0),
      diasUti: ints.reduce((a, i) => a + i.split.uti, 0),
      arts: top(arts),
      oss: top(oss),
      promedio: ints.length ? diasTotal / ints.length : 0,
      traslados: ints.reduce((a, i) => a + i.traslados, 0),
      internadosHoy: camasTipo.filter((c) => c.estado === "ocupada").length,
      camasTotal: camasTipo.length,
      ocupacion: camasTipo.length && horasPeriodo ? (msOcupados / (camasTipo.length * horasPeriodo)) * 100 : 0,
      porMes: rango.meses.map((m) => ({ fecha: m, ...porMes[claveMes(m.getTime())] })),
      habs: ranking(habs),
      camas: ranking(cms),
      cob: Object.values(cob).sort((a, b) => b.valor - a.valor).map((r) => ({ ...r, detalle: `${textoDias(r.dias)} cobrables` })),
      tramos,
      semana: [...semana.slice(1), semana[0]],
      franjas,
      topPacientes: [...ints].sort((a, b) => b.dias - a.dias).slice(0, 10),
    };
  }, [internaciones, estadias, camas, tipoCama, rango, tipo, habNombreDe, ubicacionDe]);

  const sinDatos = internaciones.length === 0;

  return (
    <div className={e.wrap}>
      <div className={e.filtros}>
        <div className={s.seg} role="group" aria-label="Período">
          <button type="button" aria-pressed={periodo === "12m"} onClick={() => setPeriodo("12m")}>Últimos 12 meses</button>
          {anios.map((y) => (
            <button key={y} type="button" aria-pressed={periodo === String(y)} onClick={() => setPeriodo(String(y))}>{y}</button>
          ))}
        </div>
        <div className={s.seg} role="group" aria-label="Tipo de cama">
          {[["TODOS", "Todas"], ["PISO", "Piso"], ["UTI", "UTI"]].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tipo === id} onClick={() => setTipo(id)}>{label}</button>
          ))}
        </div>
      </div>

      {sinDatos && (
        <div className={`${s.card} ${s.empty}`}>
          Todavía no hay internaciones registradas en el croquis. Las estadísticas se arman con los ingresos, traslados y egresos que se hagan desde Habitaciones.
        </div>
      )}

      <div className={e.kpis}>
        <Kpi label="Internaciones" valor={num(st.total)} nota={`${num(st.traslados)} traslados entre camas`} />
        <Kpi label="Días cobrables" valor={num(st.diasTotal)} nota="corte a las 10:00, mínimo 1 día" />
        <Kpi label="Días piso / UTI" valor={`${num(st.diasPiso)} / ${num(st.diasUti)}`} nota="días corridos en cada lugar" />
        <Kpi label="Estadía promedio" valor={st.promedio.toLocaleString("es-AR", { maximumFractionDigits: 1 })} nota="días por internación" />
        <Kpi label="Ocupación del período" valor={`${Math.round(st.ocupacion)}%`} nota={`de ${num(st.camasTotal)} camas`} />
        <Kpi label="Internados ahora" valor={`${num(st.internadosHoy)} / ${num(st.camasTotal)}`} nota="camas ocupadas" />
      </div>

      <Panel titulo="Internaciones por mes" nota="Según el mes de ingreso. Pasá el mouse por una barra para ver los días.">
        <Columnas meses={st.porMes} />
        <details className={e.tablaDet}>
          <summary>Ver tabla</summary>
          <table className={e.tabla}>
            <thead><tr><th>Mes</th><th>Internaciones</th><th>Días cobrables</th></tr></thead>
            <tbody>
              {st.porMes.map((m) => (
                <tr key={m.fecha.getTime()}><td>{MESES[m.fecha.getMonth()]} {m.fecha.getFullYear()}</td><td>{num(m.internaciones)}</td><td>{num(m.dias)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      </Panel>

      <div className={e.grid2}>
        <Panel titulo="Habitaciones más usadas" nota="Estadías en el período (ingresos y traslados a la habitación).">
          <Barras items={st.habs} unidad="estadías" />
        </Panel>
        <Panel titulo="Camas más usadas" nota="Las 10 con más estadías en el período.">
          <Barras items={st.camas} unidad="estadías" />
        </Panel>
      </div>

      <Panel titulo="Pacientes con más días" nota="Internación completa con traslados: días corridos en piso y en UTI, y días cobrables (corte 10:00).">
        {st.topPacientes.length === 0 ? <div className={s.muted}>Sin internaciones en el período.</div> : (
          <div className="rt-wrap">
            <table className={`${e.tabla} rt-stack`}>
              <thead><tr><th>Paciente</th><th>Cobertura</th><th>Ingreso</th><th>Egreso</th><th>Camas</th><th>Piso</th><th>UTI</th><th>Cobrables</th></tr></thead>
              <tbody>
                {st.topPacientes.map((i, k) => (
                  <tr key={`${i.desde}-${k}`}>
                    <td className="rt-title"><b>{i.paciente?.nombre || "Sin nombre"}</b>{i.paciente?.dni ? <span className={s.muted}> · DNI {i.paciente.dni}</span> : null}</td>
                    <td data-label="Cobertura">{i.paciente?.cobertura || COBERTURAS[i.cob] || "-"}</td>
                    <td data-label="Ingreso">{fechaCorta(i.desde)}</td>
                    <td data-label="Egreso">{i.enCurso ? <span className={e.enCurso}>Internado</span> : fechaCorta(i.hasta)}</td>
                    <td data-label="Camas">{i.estadias.map((x) => ubicacionDe(x.camaId) || "?").filter((v, j, a) => a.indexOf(v) === j).join(" → ")}</td>
                    <td data-label="Días piso" className={e.num}>{num(i.split.piso)}</td>
                    <td data-label="Días UTI" className={e.num}>{num(i.split.uti)}</td>
                    <td data-label="Días cobrables" className={e.num}>{num(i.dias)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className={e.grid3}>
        <Panel titulo="Por cobertura">
          <Barras items={st.cob} unidad="internaciones" />
        </Panel>
        <Panel titulo="ART que más internan">
          <Barras items={st.arts} unidad="internaciones" />
        </Panel>
        <Panel titulo="Obras sociales que más internan">
          <Barras items={st.oss} unidad="internaciones" />
        </Panel>
        <Panel titulo="Duración de la internación">
          <Barras items={st.tramos} unidad="internaciones" />
        </Panel>
        <Panel titulo="Ingresos por día de la semana">
          <Barras items={st.semana} unidad="ingresos" />
        </Panel>
        <Panel titulo="Ingresos por horario">
          <Barras items={st.franjas} unidad="ingresos" />
        </Panel>
      </div>

      <p className={s.muted}>
        Se cuentan las internaciones registradas en el croquis (ingreso a cama, traslados y egresos). Los pacientes cargados &quot;sin cama&quot; no entran.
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

/** Barras horizontales: una sola serie, valor escrito al lado de cada barra. */
function Barras({ items, unidad }) {
  const filas = items;
  const max = Math.max(1, ...filas.map((i) => i.valor));
  if (!filas.length || filas.every((i) => !i.valor)) return <div className={s.muted}>Sin datos en el período.</div>;
  return (
    <ul className={e.barras}>
      {filas.map((i) => (
        <li key={i.label} className={e.barra} title={`${i.label}: ${num(i.valor)} ${unidad}${i.detalle ? ` · ${i.detalle}` : ""}`}>
          <span className={e.barraLabel}>{i.label}</span>
          <span className={e.barraPista}><span className={e.barraFill} style={{ width: `${(i.valor / max) * 100}%` }} /></span>
          <span className={e.barraValor}>{num(i.valor)}{i.detalle && <span className={e.barraDet}> · {i.detalle}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Columnas por mes (internaciones). */
function Columnas({ meses }) {
  const max = Math.max(1, ...meses.map((m) => m.internaciones));
  return (
    <div className={e.cols} role="img" aria-label={`Internaciones por mes: ${meses.map((m) => `${MESES[m.fecha.getMonth()]} ${m.internaciones}`).join(", ")}`}>
      {meses.map((m) => (
        <div key={m.fecha.getTime()} className={e.col} title={`${MESES[m.fecha.getMonth()]} ${m.fecha.getFullYear()}: ${num(m.internaciones)} internaciones · ${textoDias(m.dias)} cobrables`}>
          <span className={e.colValor}>{m.internaciones || ""}</span>
          <span className={e.colPista}><span className={e.colFill} style={{ height: `${(m.internaciones / max) * 100}%` }} /></span>
          <span className={e.colMes}>{MESES[m.fecha.getMonth()]}</span>
        </div>
      ))}
    </div>
  );
}
