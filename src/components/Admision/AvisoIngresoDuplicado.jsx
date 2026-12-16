"use client";

// Aviso al cargar un ingreso: si el DNI ya tiene ingresos en `ingresos-pacientes`, lo dice
// (abierto = probablemente duplicado; cerrados = solo informativo) y ofrece abrir el existente para
// corregirlo en lugar de cargar otro. No muestra la HC escrita en el ingreso (puede estar mal; la HC
// válida la muestra el panel de HC, que la busca por DNI en Historias clínicas).
// Lee el nodo una vez y lo guarda 1 minuto en memoria (dbCache), así no se baja en cada tecla.
// Solo se monta con sesión (sin login las pantallas de carga no leen la base).
import { useEffect, useState } from "react";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { cached } from "@/lib/dbCache";
import { dniCanon, dniBuscable } from "@/lib/dni";
import styles from "./AvisoIngresoDuplicado.module.css";

const NODO = "ingresos-pacientes";

async function ingresosPorDni() {
  return cached(`ingresos-por-dni`, 60_000, async () => {
    const snap = await get(ref(db, NODO));
    const mapa = new Map();
    Object.entries(snap.val() || {}).forEach(([id, p]) => {
      const c = dniCanon(p?.trabajador?.dni);
      if (!c) return;
      if (!mapa.has(c)) mapa.set(c, []);
      mapa.get(c).push({ id, ...p });
    });
    return mapa;
  });
}

const fechaIng = (fi = {}) => [fi.dia, fi.mes, fi.anio].filter(Boolean).map((x) => String(x).padStart(2, "0")).join("/");
const nombreDe = (p) => `${p?.trabajador?.apellido || ""} ${p?.trabajador?.nombre || ""}`.trim() || "Sin nombre";
const estaAbierto = (p) => (p?.estado || "abierto") !== "cerrado";

export default function AvisoIngresoDuplicado({ dni, excluirId = null, onAbrir }) {
  const [res, setRes] = useState({ canon: "", lista: [] });
  const canon = dniCanon(dni);
  const buscable = dniBuscable(dni);

  useEffect(() => {
    if (!buscable) return undefined;
    let vivo = true;
    ingresosPorDni()
      .then((mapa) => {
        if (vivo) setRes({ canon, lista: mapa.get(canon) || [] });
      })
      .catch(() => {
        /* sin permiso o sin conexión: no se avisa */
      });
    return () => {
      vivo = false;
    };
  }, [canon, buscable]);

  if (!buscable || res.canon !== canon) return null;
  const lista = res.lista
    .filter((p) => p.id !== excluirId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!lista.length) return null;

  const abiertos = lista.filter(estaAbierto);
  const principal = abiertos[0] || lista[0];
  const hayAbierto = abiertos.length > 0;

  return (
    <div className={`${styles.aviso} ${hayAbierto ? styles.alerta : styles.info}`} role="status">
      <div className={styles.texto}>
        <strong>
          {hayAbierto
            ? `⚠️ Este paciente ya está cargado con un ingreso abierto${abiertos.length > 1 ? ` (${abiertos.length})` : ""}`
            : `ℹ️ Este DNI ya tuvo ${lista.length === 1 ? "un ingreso" : `${lista.length} ingresos`} (cerrado${lista.length === 1 ? "" : "s"})`}
        </strong>
        <span>
          {nombreDe(principal)}
          {fechaIng(principal.fechaIngreso) ? ` · ingresó el ${fechaIng(principal.fechaIngreso)}` : ""}
          {principal.tipoIngreso ? ` · ${principal.tipoIngreso}` : ""}
        </span>
        {hayAbierto && <span className={styles.sub}>No cargues otro: si hay que corregir algo, abrí ese ingreso y modificalo.</span>}
      </div>
      {onAbrir && (
        <button
          type="button"
          className={styles.boton}
          title="Carga en el formulario el ingreso que ya existe para corregir sus datos (no crea uno nuevo)"
          onClick={() => {
            const ok = window.confirm(
              `Se va a abrir el ingreso ya cargado de ${nombreDe(principal)} para corregir sus datos.\n\n` +
                "Lo que escribiste en este formulario se reemplaza por los datos de ese ingreso y NO se crea uno nuevo.\n\n¿Continuar?",
            );
            if (ok) onAbrir(principal);
          }}
        >
          Ver y corregir ese ingreso
        </button>
      )}
    </div>
  );
}
