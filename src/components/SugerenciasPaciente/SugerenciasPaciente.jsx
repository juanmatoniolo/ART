"use client";

// Mientras se escribe apellido y nombre, muestra los pacientes que ya existen con ese nombre
// (padrón general + historias clínicas de piso y UTI) con su DNI y su HC, para usar el que ya está
// en lugar de cargar otro y duplicar la HC (pedido del usuario, 2026-12-15).
// Usa lib/buscadorGeneral.js: hace falta sesión con permiso de lectura en personas y HC.
//
// Props: apellido, nombre (lo escrito), dni (el del formulario: si coincide con uno, no molesta),
//        onElegir(ficha) (ficha de buscarGeneral: apellido, nombre, dni, hcPiso[], hcUti[], persona),
//        activo (false = no busca, ej. sin sesión o editando un registro existente).
import { useEffect, useState } from "react";
import { buscarGeneral } from "@/lib/buscadorGeneral";
import { dniCanon } from "@/lib/dni";
import { formatoHC } from "@/lib/formularioPaginas";
import st from "./sugerencias.module.css";

const MIN_LETRAS = 3;
const MAX = 6;

const formatoDni = (d) => (d ? String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "");

export default function SugerenciasPaciente({ apellido = "", nombre = "", dni = "", onElegir, activo = true, texto }) {
  const q = `${apellido} ${nombre}`.replace(/\s+/g, " ").trim();
  const buscar = activo && q.replace(/[^a-zA-ZñÑáéíóúÁÉÍÓÚüÜ]/g, "").length >= MIN_LETRAS;
  const [res, setRes] = useState({ q: "", lista: [] });

  useEffect(() => {
    if (!buscar) return undefined;
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const lista = await buscarGeneral(q, MAX);
        if (vivo) setRes({ q, lista });
      } catch {
        if (vivo) setRes({ q, lista: [] });
      }
    }, 350);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [q, buscar]);

  if (!buscar || res.q !== q || res.lista.length === 0) return null;
  const miDni = dniCanon(dni);
  // Si el DNI escrito ya es de uno de la lista, el paciente está identificado
  if (miDni && res.lista.some((g) => g.dni === miDni)) return null;

  return (
    <div className={st.box} role="status">
      <div className={st.titulo}>
        {texto || "Ya hay pacientes cargados con ese nombre. Si es uno de estos, tocá \"Es este\" para usar su DNI y su HC (así no se duplica):"}
      </div>
      <ul className={st.lista}>
        {res.lista.map((g) => (
          <li key={g.id} className={st.item}>
            <div className={st.datos}>
              <b>{`${g.apellido} ${g.nombre}`.trim() || "Sin nombre"}</b>
              <span>{g.dni ? `DNI ${formatoDni(g.dni)}` : "Sin DNI"}</span>
              <span className={g.hcPiso.length ? st.hc : st.sinHc}>
                {g.hcPiso.length ? `HC piso N° ${g.hcPiso.map(formatoHC).join(" / ")}` : "Sin HC de piso"}
              </span>
              {g.hcUti.length > 0 && <span className={st.hc}>HC UTI N° {g.hcUti.map(formatoHC).join(" / ")}</span>}
            </div>
            {onElegir && (
              <button type="button" className={st.btn} onClick={() => onElegir(g)}>
                Es este
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
