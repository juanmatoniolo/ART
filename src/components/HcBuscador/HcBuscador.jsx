"use client";
// Buscador de historias clínicas compartido (/historia-clinica, Admisión > HC, /admin y /administrador).
//
// Texto -> "Exacta" (cada palabra es una palabra del nombre) o "Contiene" (cada palabra está dentro).
//          Los "Parecidos" (Fuse, tolera errores de tipeo) solo aparecen si no hay ninguna de las anteriores.
// Números -> DNI por valor canónico (lib/dni.js: acepta CUIL con o sin guiones y DNI con o sin 0 adelante),
//            exacto o que lo contenga (3+ dígitos); HC exacta o que empiece igual. Nunca parecidos.
import Fuse from "fuse.js";
import { dniCanon, onlyDigits } from "@/lib/dni";
import st from "./hcBuscador.module.css";

const lower = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const RANK = { exacta: 0, contiene: 1, parecido: 2 };
export const MATCH_TXT = { exacta: "Exacta", contiene: "Contiene", parecido: "Parecido" };

function matchItem(item, { words, qDni, qDigits, soloNumero, campos }) {
  const res = {};
  if (campos.nombre && !soloNumero) {
    const nameWords = lower(item.nombre_apellido).split(/[\s,.]+/).filter(Boolean);
    const name = nameWords.join(" ");
    if (words.every((w) => nameWords.includes(w))) res.nombre = "exacta";
    else if (words.every((w) => name.includes(w))) res.nombre = "contiene";
  }
  if (soloNumero) {
    if (campos.dni) {
      const dni = dniCanon(item.dni);
      if (dni && qDni && dni === qDni) res.dni = "exacta";
      else if (dni && qDni.length >= 3 && dni.includes(qDni)) res.dni = "contiene";
    }
    if (campos.historia) {
      const hc = onlyDigits(item.historia_clinica);
      if (hc && qDigits) {
        if (hc === qDigits || Number(hc) === Number(qDigits)) res.hc = "exacta";
        else if (hc.startsWith(qDigits)) res.hc = "contiene";
      }
    }
  }
  const niveles = Object.values(res);
  if (!niveles.length) return null;
  return { ...item, _match: niveles.includes("exacta") ? "exacta" : "contiene", _campos: res };
}

/**
 * Filtra y ordena. items: [{ nombre_apellido, dni, historia_clinica, alertas }].
 * searchField: "all" | "nombre" | "dni" | "historia". Devuelve { results, resumen }.
 */
export function filtrarHC({ items, searchTerm, searchField = "all", showOnlyAlerts = false }) {
  let results = items;
  let resumen = null;
  const q = lower(searchTerm);

  if (q) {
    const campos = {
      nombre: searchField === "all" || searchField === "nombre",
      dni: searchField === "all" || searchField === "dni",
      historia: searchField === "all" || searchField === "historia",
    };
    const soloNumero = /^[\d.\s/-]+$/.test(q);
    const ctx = { words: q.split(/\s+/).filter(Boolean), qDni: dniCanon(q), qDigits: onlyDigits(q), soloNumero, campos };

    results = items.map((it) => matchItem(it, ctx)).filter(Boolean).sort((a, b) => RANK[a._match] - RANK[b._match]);

    if (!results.length && !soloNumero && campos.nombre) {
      const fuse = new Fuse(items, { keys: ["nombre_apellido"], threshold: 0.3, ignoreLocation: true });
      results = fuse.search(q).slice(0, 50).map((r) => ({ ...r.item, _match: "parecido", _campos: { nombre: "parecido" } }));
    }

    resumen = {
      exacta: results.filter((r) => r._match === "exacta").length,
      contiene: results.filter((r) => r._match === "contiene").length,
      parecido: results.filter((r) => r._match === "parecido").length,
      words: ctx.words,
      dni: soloNumero ? ctx.qDni : "",
      digits: soloNumero ? ctx.qDigits : "",
    };
  }

  if (showOnlyAlerts) results = results.filter((item) => item.alertas && item.alertas.length > 0);
  return { results, resumen };
}

// Resalta en el texto las partes que coinciden con las palabras (sin distinguir tildes ni mayúsculas).
function resaltar(texto, words) {
  const original = String(texto || "");
  if (!original || !words?.length) return original || "-";
  const chars = [...original];
  const norm = chars.map((c) => lower(c) || c);
  if (norm.some((c) => c.length !== 1)) return original;
  const hay = norm.join("");
  const marcado = new Array(chars.length).fill(false);
  for (const w of words) {
    let i = hay.indexOf(w);
    while (w && i !== -1) {
      for (let k = i; k < i + w.length; k++) marcado[k] = true;
      i = hay.indexOf(w, i + w.length);
    }
  }
  const out = [];
  let buf = "";
  let estado = marcado[0];
  chars.forEach((c, i) => {
    if (marcado[i] !== estado) {
      out.push(estado ? <mark key={i} className={st.mark}>{buf}</mark> : buf);
      buf = "";
      estado = marcado[i];
    }
    buf += c;
  });
  out.push(estado ? <mark key="fin" className={st.mark}>{buf}</mark> : buf);
  return out;
}

// Resalta solo los dígitos buscados dentro de un número ya formateado (ej. "39.256.220").
function resaltarDigitos(formateado, digits) {
  const chars = [...String(formateado)];
  const soloDig = chars.filter((c) => /\d/.test(c)).join("");
  const desde = digits ? soloDig.indexOf(digits) : -1;
  if (desde === -1) return formateado;
  const hasta = desde + digits.length;
  const out = [];
  let n = 0;
  let buf = "";
  let enMarca = false;
  const flush = (k) => {
    if (buf) out.push(enMarca ? <mark key={k} className={st.mark}>{buf}</mark> : buf);
    buf = "";
  };
  chars.forEach((c, i) => {
    const esDig = /\d/.test(c);
    const dentro = esDig ? n >= desde && n < hasta : enMarca && n < hasta;
    if (dentro !== enMarca) {
      flush(i);
      enMarca = dentro;
    }
    buf += c;
    if (esDig) n++;
  });
  flush("fin");
  return out;
}

/** Resumen arriba de la tabla. */
export function ResumenBusqueda({ resumen }) {
  if (!resumen) return null;
  return (
    <p className={st.summary} role="status">
      {resumen.exacta + resumen.contiene > 0 ? (
        <>
          {resumen.exacta > 0 && <span className={`${st.badge} ${st.exacta}`}>{resumen.exacta} exacta(s)</span>}
          {resumen.contiene > 0 && <span className={`${st.badge} ${st.contiene}`}>{resumen.contiene} contienen lo buscado</span>}
          {resumen.digits && " Con números se busca el DNI (también si está cargado como CUIL o con 0 adelante) y la HC exacta o que empiece igual."}
        </>
      ) : resumen.parecido > 0 ? (
        <>
          <span className={`${st.badge} ${st.parecido}`}>Sin coincidencias exactas</span>
          {` Se muestran ${resumen.parecido} nombre(s) parecido(s): revisá que sea el paciente correcto.`}
        </>
      ) : (
        "Sin coincidencias."
      )}
    </p>
  );
}

/** Nombre con resaltado + insignia del tipo de coincidencia. */
export function NombreHC({ item, resumen }) {
  return (
    <>
      {item._campos?.nombre && item._campos.nombre !== "parecido" ? resaltar(item.nombre_apellido, resumen?.words) : item.nombre_apellido || "-"}
      {item._match && <span className={`${st.badge} ${st[item._match]}`}>{MATCH_TXT[item._match]}</span>}
    </>
  );
}

/** DNI formateado con resaltado (exacto: todo; contiene: solo los dígitos). */
export function DniHC({ item, resumen, format }) {
  const txt = format(item.dni);
  if (item._campos?.dni === "exacta") return <mark className={st.mark}>{txt}</mark>;
  if (item._campos?.dni) return resaltarDigitos(txt, resumen?.dni);
  return txt;
}

/** Número de HC con resaltado. */
export function NumeroHC({ item, resumen, format }) {
  const txt = format(item.historia_clinica);
  if (item._campos?.hc === "exacta") return <mark className={st.mark}>{txt}</mark>;
  if (item._campos?.hc) return resaltarDigitos(txt, resumen?.digits);
  return txt;
}
