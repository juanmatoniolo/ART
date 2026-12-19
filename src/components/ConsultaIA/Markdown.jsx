// Muestra el Markdown de la respuesta con elementos de React (nunca HTML directo:
// el texto viene de un modelo). Cubre lo que usa Consulta IA: títulos, listas, tablas,
// negrita, cursiva, código y enlaces http(s).
import { Fragment } from "react";

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)<>]+|\*[^*\s][^*]*\*)/g;

function Enlace({ href, children }) {
  let ok = false;
  try { ok = /^https?:$/.test(new URL(href).protocol); } catch { /* no es una dirección */ }
  return ok ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>;
}

function enLinea(texto) {
  return String(texto).split(INLINE).map((t, i) => {
    if (!t) return null;
    if (t.startsWith("**") && t.endsWith("**") && t.length > 4) return <strong key={i}>{enLinea(t.slice(2, -2))}</strong>;
    if (t.startsWith("`") && t.endsWith("`") && t.length > 2) return <code key={i}>{t.slice(1, -1)}</code>;
    const link = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) return <Enlace key={i} href={link[2]}>{link[1]}</Enlace>;
    if (/^https?:\/\//.test(t)) return <Enlace key={i} href={t}>{t}</Enlace>;
    if (t.startsWith("*") && t.endsWith("*") && t.length > 2) return <em key={i}>{enLinea(t.slice(1, -1))}</em>;
    return <Fragment key={i}>{t}</Fragment>;
  });
}

const celdas = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const esTabla = (l) => l.trim().startsWith("|");
const ITEM = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;

function Tabla({ lineas }) {
  const separador = /^\|?[\s:|-]+\|?$/;
  const [cabeza, ...filas] = lineas.filter((l) => !separador.test(l.trim())).map(celdas);
  return (
    <div className="rt-wrap">
      <table className="rt-stack">
        <thead><tr>{cabeza.map((c, i) => <th key={i}>{enLinea(c)}</th>)}</tr></thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i}>{cabeza.map((c, j) => <td key={j} data-label={c.replace(/[*`]/g, "")}><span>{enLinea(f[j] ?? "")}</span></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Markdown({ texto }) {
  const lineas = String(texto || "").replace(/\r/g, "").split("\n");
  const bloques = [];
  for (let i = 0; i < lineas.length; ) {
    const l = lineas[i];
    if (!l.trim()) { i += 1; continue; }
    if (esTabla(l)) {
      const t = [];
      while (i < lineas.length && esTabla(lineas[i])) t.push(lineas[i++]);
      bloques.push(<Tabla key={i} lineas={t} />);
      continue;
    }
    const titulo = l.match(/^#{1,6}\s+(.*)$/);
    if (titulo) { bloques.push(<h4 key={`t${i}`}>{enLinea(titulo[1])}</h4>); i += 1; continue; }
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { bloques.push(<hr key={`h${i}`} />); i += 1; continue; }
    if (ITEM.test(l)) {
      const items = [];
      const numerada = Boolean(l.match(ITEM)[2]);
      const inicio = Number(l.match(ITEM)[2]) || 1;
      while (i < lineas.length && ITEM.test(lineas[i])) {
        const [, sangria, , t] = lineas[i].match(ITEM);
        items.push(<li key={i} style={sangria.length >= 2 ? { marginLeft: "1.2em" } : undefined}>{enLinea(t)}</li>);
        i += 1;
      }
      bloques.push(numerada ? <ol key={`l${i}`} start={inicio}>{items}</ol> : <ul key={`l${i}`}>{items}</ul>);
      continue;
    }
    const p = [];
    while (i < lineas.length && lineas[i].trim() && !esTabla(lineas[i]) && !ITEM.test(lineas[i]) && !/^#{1,6}\s/.test(lineas[i])) p.push(lineas[i++]);
    if (!p.length) { p.push(l); i += 1; }
    bloques.push(<p key={`p${i}`}>{p.map((t, k) => <Fragment key={k}>{k > 0 && <br />}{enLinea(t.trim())}</Fragment>)}</p>);
  }
  return <>{bloques}</>;
}
