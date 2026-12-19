"use client";
// Solapa CIE-10 de Nomencladores: buscar por código o palabras y copiar.
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Copy, Search } from "lucide-react";
import { notify } from "@/lib/notify";
import { buscarCie10, cargarCie10, textoCie10 } from "@/lib/cie10";
import st from "./cie10.module.css";

const POR_PAGINA = 50;

export default function Cie10Panel() {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useState("");
  const [limite, setLimite] = useState(POR_PAGINA);
  const consulta = useDeferredValue(q.trim());

  useEffect(() => {
    let vivo = true;
    cargarCie10().then((l) => vivo && setLista(l)).catch(() => vivo && setError(true));
    return () => { vivo = false; };
  }, []);

  const { total, filas } = useMemo(() => {
    if (!lista) return { total: 0, filas: [] };
    return consulta ? buscarCie10(lista, consulta, limite) : { total: lista.length, filas: lista.slice(0, limite) };
  }, [lista, consulta, limite]);

  const copiar = async (x) => {
    try {
      await navigator.clipboard.writeText(textoCie10(x));
      notify.success(`Copiado: ${x.codigo}`);
    } catch {
      notify.error("No se pudo copiar. Seleccioná el texto y copialo a mano.");
    }
  };

  return (
    <section className={st.panel} aria-label="CIE-10">
      <label className={st.buscar}>
        <Search size={18} aria-hidden />
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimite(POR_PAGINA); }}
          placeholder="Buscar diagnóstico o código. Ej: gonartrosis, hernia inguinal, M17.0" aria-label="Buscar en CIE-10" />
      </label>
      {error ? <p className={st.estado}>No se pudo cargar la lista. Revisá la conexión y volvé a abrir la solapa.</p>
        : !lista ? <p className={st.estado}>Cargando…</p>
        : !total ? <p className={st.estado}>Sin resultados. Probá con menos palabras o con otro nombre del diagnóstico.</p>
        : (
          <>
            <p className={st.estado}>{total.toLocaleString("es-AR")} {total === 1 ? "diagnóstico" : "diagnósticos"}</p>
            <ul className={st.filas}>
              {filas.map((x) => (
                <li key={x.codigo}>
                  <b>{x.codigo}</b>
                  <span>{x.descripcion}</span>
                  <button type="button" onClick={() => copiar(x)} aria-label={`Copiar ${x.codigo}`} data-allow-repeat><Copy size={16} aria-hidden /> Copiar</button>
                </li>
              ))}
            </ul>
            {total > limite && <button type="button" className={st.mas} onClick={() => setLimite((l) => l + POR_PAGINA)}>Mostrar más (quedan {(total - limite).toLocaleString("es-AR")})</button>}
          </>
        )}
      <p className={st.nota}>Lista en español compilada de icdcode.info y DEIS (Chile). No es la publicación oficial de PAMI: ante la duda, verificá el código.</p>
    </section>
  );
}
