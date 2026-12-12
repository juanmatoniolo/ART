"use client";
// Importación masiva de historias clínicas desde Excel (solo ROOT y SUPERROOT; lo decide quien lo monta).
//
// Formato esperado (el mismo de las planillas que usa la clínica):
//   columna con el nombre ("Apellido y nombre"; en las planillas viejas el encabezado es el total),
//   "Nº Documento" y "Historia Clínica Nº 1". El encabezado se busca en las primeras 15 filas.
//
// Cada fila se clasifica antes de escribir nada:
//   nueva       -> se importa
//   repetida    -> la HC ya existe para ese paciente (mismo DNI o mismo nombre), o está dos veces en el archivo
//   conflicto   -> el N° de HC ya es de otro paciente, o el DNI ya tiene otra HC (no se toca: revisarlo a mano)
//   inválida    -> sin N° de HC o sin nombre
// Solo se importan las nuevas. El numerador (counters/...) sube al N° más alto importado.
import { useState } from "react";
import { ref, push, update, runTransaction } from "firebase/database";
import { db } from "@/lib/firebase";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { dniCanon, onlyDigits } from "@/lib/dni";
import st from "./hcImportador.module.css";

const CFG = {
  general: { label: "Piso", path: "historias-clinicas", counter: "counters/historias-clinicas/lastNumber", archivo: "piso" },
  uti: { label: "UTI", path: "historias-clinica-uti", counter: "counters/historias-clinica-uti/lastNumber", archivo: "uti" },
};
const ENCABEZADOS = ["Apellido y nombre", "Nº Documento", "Historia Clínica Nº 1"];
const LOTE = 500;
const MUESTRA = 200;
const ahora = () => Date.now();

const normNombre = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
const hcDe = (v) => {
  if (typeof v === "number") return String(Math.trunc(v));
  const d = onlyDigits(v);
  return d ? String(Number(d)) : "";
};

/** Busca la fila de encabezados y las columnas de nombre, documento y HC. */
function detectarColumnas(filas) {
  for (let i = 0; i < Math.min(filas.length, 15); i++) {
    const celdas = (filas[i] || []).map((c) => normNombre(c));
    const iDoc = celdas.findIndex((c) => /DOCUMENTO|\bDNI\b|CUIL/.test(c));
    const iHc = celdas.findIndex((c) => /HISTORIA|^H ?C\b|^HC/.test(c));
    if (iDoc === -1 || iHc === -1) continue;
    let iNom = celdas.findIndex((c) => /NOMBRE|APELLIDO|PACIENTE/.test(c));
    if (iNom === -1) iNom = [0, 1, 2, 3].find((k) => k !== iDoc && k !== iHc) ?? 0;
    return { fila: i, iNom, iDoc, iHc };
  }
  return null;
}

function clasificar(filas, cols, existentes) {
  const porHc = new Map();
  const porDni = new Map();
  for (const e of existentes) {
    const hc = hcDe(e.historia_clinica);
    if (hc) porHc.set(hc, e);
    const d = dniCanon(e.dni);
    if (d.length >= 6 && !porDni.has(d)) porDni.set(d, e);
  }
  const vistosHc = new Map(); // hc -> fila del archivo
  const vistosDni = new Map(); // dni -> fila del archivo
  const out = { nueva: [], repetida: [], conflicto: [], invalida: [] };

  for (let i = cols.fila + 1; i < filas.length; i++) {
    const f = filas[i] || [];
    const nombre = String(f[cols.iNom] ?? "").trim().toUpperCase();
    const docRaw = f[cols.iDoc];
    const dni = dniCanon(typeof docRaw === "number" ? String(Math.trunc(docRaw)) : docRaw);
    const hc = hcDe(f[cols.iHc]);
    if (!nombre && !dni && !hc) continue; // fila vacía
    const fila = { n: i + 1, nombre, dni, hc };

    if (!hc || !nombre) { out.invalida.push({ ...fila, motivo: !hc ? "Sin N° de HC" : "Sin nombre" }); continue; }
    const previa = vistosHc.get(hc) || (dni.length >= 6 ? vistosDni.get(dni) : null);
    if (previa) {
      const mismo = previa.hc === hc && ((dni.length >= 6 && previa.dni === dni) || normNombre(previa.nombre) === normNombre(nombre));
      if (mismo) out.repetida.push({ ...fila, motivo: `Repetida dentro del archivo (fila ${previa.n})` });
      else out.conflicto.push({ ...fila, motivo: `Choca con la fila ${previa.n} del archivo (${previa.nombre}, HC ${previa.hc})` });
      continue;
    }
    vistosHc.set(hc, fila);
    if (dni.length >= 6) vistosDni.set(dni, fila);

    const conHc = porHc.get(hc);
    if (conHc) {
      const mismo = (dni.length >= 6 && dniCanon(conHc.dni) === dni) || normNombre(conHc.nombre_apellido) === normNombre(nombre);
      if (mismo) out.repetida.push({ ...fila, motivo: "Ya está cargada" });
      else out.conflicto.push({ ...fila, motivo: `La HC ${hc} ya es de ${conHc.nombre_apellido || "otro paciente"} (DNI ${conHc.dni || "-"})` });
      continue;
    }
    const conDni = dni.length >= 6 ? porDni.get(dni) : null;
    if (conDni) {
      out.conflicto.push({ ...fila, motivo: `El DNI ya tiene la HC ${conDni.historia_clinica || "-"} (${conDni.nombre_apellido || ""})` });
      continue;
    }
    out.nueva.push(fila);
  }
  return out;
}

async function descargarXlsx(nombreArchivo, filas, hoja = "HC") {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet(filas);
  ws["!cols"] = [{ wch: 40 }, { wch: 16 }, { wch: 18 }, { wch: 60 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, hoja);
  XLSX.writeFile(wb, nombreArchivo);
}

/**
 * @param {"general"|"uti"} tipo  solapa actual (Piso o UTI)
 * @param {Array} existentes      HC ya cargadas de ese tipo ({ nombre_apellido, dni, historia_clinica })
 * @param {string} usuario        quien importa (auditoría)
 */
export default function HcImportador({ tipo, existentes = [], usuario = "sistema" }) {
  const cfg = CFG[tipo] || CFG.general;
  const [archivo, setArchivo] = useState("");
  const [res, setRes] = useState(null); // resultado de clasificar
  const [progreso, setProgreso] = useState(null); // { hechos, total }
  const [leyendo, setLeyendo] = useState(false);

  const plantilla = () =>
    descargarXlsx(`plantilla_hc_${cfg.archivo}.xlsx`, [
      ENCABEZADOS,
      ["PEREZ JUAN CARLOS", 12345678, 1001],
      ["GOMEZ MARIA (con CUIL)", "27-23456789-4", 1002],
    ]);

  const exportar = () => {
    const filas = [...existentes]
      .sort((a, b) => Number(hcDe(a.historia_clinica) || 0) - Number(hcDe(b.historia_clinica) || 0))
      .map((e) => [e.nombre_apellido || "", Number(onlyDigits(e.dni)) || e.dni || "", Number(hcDe(e.historia_clinica)) || ""]);
    descargarXlsx(`hc_${cfg.archivo}_${new Date().toISOString().slice(0, 10)}.xlsx`, [ENCABEZADOS, ...filas]);
  };

  const leer = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setArchivo(file.name);
    setRes(null);
    setLeyendo(true);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const filas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
      const cols = detectarColumnas(filas);
      if (!cols) {
        notify.error('No encontré las columnas. La planilla necesita "Nº Documento" e "Historia Clínica" en el encabezado (descargá la plantilla de ejemplo).');
        return;
      }
      setRes(clasificar(filas, cols, existentes));
    } catch (err) {
      notify.error("No se pudo leer el archivo: " + (err.message || err));
    } finally {
      setLeyendo(false);
    }
  };

  const importar = singleFlight("hc-importar", async () => {
    const nuevas = res?.nueva || [];
    if (!nuevas.length) return;
    if (!window.confirm(`¿Importar ${nuevas.length} historias clínicas nuevas de ${cfg.label}? Las repetidas y los conflictos no se cargan.`)) return;
    const now = ahora();
    const comun = { alertas: [], importado: true, createdBy: usuario, createdAt: now, modifiedBy: usuario, modifiedAt: now };
    setProgreso({ hechos: 0, total: nuevas.length });
    try {
      for (let i = 0; i < nuevas.length; i += LOTE) {
        const cambios = {};
        for (const r of nuevas.slice(i, i + LOTE)) {
          const key = push(ref(db, cfg.path)).key;
          cambios[key] = tipo === "uti"
            ? { nombre: r.nombre, documento: r.dni, historia_clinica_1: r.hc, ...comun }
            : { nombre_apellido: r.nombre, dni: r.dni, historia_clinica: r.hc, ...comun };
        }
        await update(ref(db, cfg.path), cambios);
        setProgreso({ hechos: Math.min(i + LOTE, nuevas.length), total: nuevas.length });
      }
      const max = Math.max(...nuevas.map((r) => Number(r.hc) || 0));
      await runTransaction(ref(db, cfg.counter), (cur) => Math.max(Number(cur || 0), max));
      notify.success(`${nuevas.length} historias clínicas importadas.`);
      setRes((p) => (p ? { ...p, nueva: [] } : p));
    } catch (err) {
      notify.error("La importación se cortó: " + (err.message || err) + ". Volvé a cargar el archivo: las ya importadas van a aparecer como repetidas.");
    } finally {
      setProgreso(null);
    }
  });

  const informe = () =>
    descargarXlsx(`hc_${cfg.archivo}_no_importadas.xlsx`, [
      [...ENCABEZADOS, "Motivo", "Fila del archivo"],
      ...[...res.conflicto, ...res.repetida, ...res.invalida].map((r) => [r.nombre, r.dni, r.hc, r.motivo, r.n]),
    ], "No importadas");

  const lista = (clave, titulo, clase) => {
    const items = res[clave];
    if (!items.length) return null;
    return (
      <details className={st.det}>
        <summary><span className={`${st.badge} ${clase}`}>{items.length}</span> {titulo}</summary>
        <ul className={st.lista}>
          {items.slice(0, MUESTRA).map((r) => (
            <li key={`${clave}-${r.n}`}>
              Fila {r.n}: <b>{r.nombre || "(sin nombre)"}</b> · DNI {r.dni || "-"} · HC {r.hc || "-"}
              {r.motivo && <span className={st.muted}> · {r.motivo}</span>}
            </li>
          ))}
        </ul>
        {items.length > MUESTRA && <div className={st.muted}>Se muestran {MUESTRA} de {items.length}. Descargá el informe para ver todas.</div>}
      </details>
    );
  };

  return (
    <details className={st.wrap}>
      <summary className={st.sum}>Importar / exportar Excel · HC {cfg.label} <span className={st.muted}>(solo ROOT)</span></summary>
      <div className={st.body}>
        <p className={st.muted}>
          Columnas: <b>Apellido y nombre</b>, <b>Nº Documento</b> (DNI o CUIL) y <b>Historia Clínica Nº 1</b>. Sirve la planilla que ya usan.
          Se importa en la solapa elegida ({cfg.label}). Las repetidas se ignoran y los conflictos se informan sin tocar nada.
        </p>
        <div className={st.row}>
          <button type="button" className={st.btn} onClick={plantilla}>Descargar plantilla de ejemplo</button>
          <button type="button" className={st.btn} onClick={exportar}>Descargar HC {cfg.label} actuales ({existentes.length})</button>
          <label className={`${st.btn} ${st.btnPrimary}`}>
            {leyendo ? "Leyendo..." : "Elegir Excel para importar"}
            <input type="file" accept=".xlsx,.xls,.csv" onChange={leer} hidden />
          </label>
        </div>

        {res && (
          <div className={st.res}>
            <div><b>{archivo}</b></div>
            <div className={st.row}>
              <span className={`${st.badge} ${st.nueva}`}>{res.nueva.length} nuevas</span>
              <span className={`${st.badge} ${st.repetida}`}>{res.repetida.length} repetidas</span>
              <span className={`${st.badge} ${st.conflicto}`}>{res.conflicto.length} conflictos</span>
              <span className={`${st.badge} ${st.invalida}`}>{res.invalida.length} inválidas</span>
            </div>
            {lista("nueva", "Nuevas (se van a importar)", st.nueva)}
            {lista("conflicto", "Conflictos (no se importan: revisalos a mano)", st.conflicto)}
            {lista("repetida", "Repetidas (se ignoran)", st.repetida)}
            {lista("invalida", "Inválidas (se ignoran)", st.invalida)}
            <div className={st.row}>
              <button type="button" className={`${st.btn} ${st.btnPrimary}`} onClick={importar} disabled={!res.nueva.length || Boolean(progreso)}>
                {progreso ? `Importando ${progreso.hechos} de ${progreso.total}...` : `Importar ${res.nueva.length} nuevas`}
              </button>
              {res.conflicto.length + res.repetida.length + res.invalida.length > 0 && (
                <button type="button" className={st.btn} onClick={informe}>Descargar informe de no importadas</button>
              )}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
