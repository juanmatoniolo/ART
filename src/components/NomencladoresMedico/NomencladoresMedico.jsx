"use client";
// Nomencladores para el panel Médicos: solo código, descripción y las unidades del nomenclador
// (galenos / gastos, U.B., nivel). Sin convenios ni importes en pesos. Incluye PAMI.
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import styles from "./nomencladoresMedico.module.css";

const POR_PAGINA = 100;

const num = (v) =>
  v === null || v === undefined || v === ""
    ? "-"
    : Number.isFinite(Number(v))
      ? Number(v).toLocaleString("es-AR", { maximumFractionDigits: 2 })
      : String(v);

const conPuntos = (c) => {
  const s = String(c || "");
  return /^\d{6}$/.test(s) ? `${s.slice(0, 2)}.${s.slice(2, 4)}.${s.slice(4)}` : s;
};

const normalizar = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const soloDigitos = (s) => String(s || "").replace(/\D/g, "");

// Cada nomenclador: archivo, cómo aplanarlo y qué columnas de unidades muestra.
const NOMENCLADORES = [
  {
    key: "nacional",
    label: "Nacional",
    archivo: "/archivos/NomecladorNacional.json",
    nota: "Honorario en galenos y gasto en unidades de gasto, sin convertir a pesos.",
    columnas: [
      { key: "hon", label: "Honorario (gal.)" },
      { key: "gto", label: "Gasto (gto.)" },
    ],
    aplanar: (d) =>
      (Array.isArray(d) ? d : []).flatMap((cap) =>
        (cap.practicas || []).map((p) => ({
          codigo: conPuntos(p.codigo),
          descripcion: p.descripcion,
          grupo: [p.capitulo_descripcion || cap.descripcion, p.subcapitulo_descripcion]
            .filter(Boolean)
            .join(" · "),
          hon: num(p.q_gal),
          gto: num(p.gto),
        }))
      ),
  },
  {
    key: "pami",
    label: "PAMI",
    archivo: "/archivos/pami-nomenclador.json",
    nota: "Nomenclador de prácticas PAMI (INSSJP). PAMI no publica unidades en este listado.",
    columnas: [],
    aplanar: (d) =>
      (d?.items || []).map((p) => ({
        codigo: String(p.codigo || ""),
        descripcion: p.descripcion,
        grupo: [p.seccion, p.subseccion, p.subsubseccion].filter(Boolean).join(" · "),
        // detalle es un objeto { practicas, incluye, excluye... }: se muestran las prácticas del módulo
        detalle: (p.detalle?.practicas || []).join(" · "),
      })),
  },
  {
    key: "bioq",
    label: "Bioquímica",
    archivo: "/archivos/NomecladorBioquimica.json",
    nota: "Unidades bioquímicas (U.B.) del N.B.U., sin convertir a pesos.",
    columnas: [{ key: "ub", label: "U.B." }],
    aplanar: (d) =>
      (d?.practicas || []).map((p) => ({
        codigo: String(p.codigo || ""),
        descripcion: p.practica_bioquimica,
        grupo: p.urgencia ? "Urgencia" : "",
        ub: num(p.unidad_bioquimica),
      })),
  },
  {
    key: "aoter",
    label: "AOTER",
    archivo: "/archivos/Nomeclador_AOTER.json",
    nota: "Nomenclador de Ortopedia y Traumatología: nivel de complejidad.",
    columnas: [{ key: "nivel", label: "Complejidad" }],
    aplanar: (d) =>
      (d?.practicas || []).flatMap((r) =>
        (r.practicas || []).map((p) => ({
          codigo: String(p.codigo || ""),
          descripcion: p.descripcion,
          grupo: r.region_nombre || "",
          nivel: num(r.complejidad),
        }))
      ),
  },
  {
    key: "cie10",
    label: "CIE-10",
    archivo: "/archivos/cie10.json",
    nota: "Diagnósticos CIE-10 en español. Lista compilada, no es la publicación oficial de PAMI.",
    columnas: [],
    aplanar: (d) => (d?.codigos || []).map(([codigo, descripcion]) => ({ codigo, descripcion, grupo: "" })),
  },
  {
    key: "unimedical",
    label: "Unimedical",
    archivo: "/archivos/NomecladorUnimedical.json",
    nota: "Nivel de la práctica y cantidad de ayudantes.",
    columnas: [
      { key: "nivel", label: "Nivel" },
      { key: "ayud", label: "Ayudantes" },
    ],
    aplanar: (d) =>
      (d?.nomencladores || []).flatMap((n) =>
        (n.secciones || []).flatMap((s) =>
          (s.practicas || []).map((p) => ({
            codigo: String(p.codigo || ""),
            descripcion: p.descripcion,
            grupo: [n.nombre, s.nombre].filter(Boolean).join(" · "),
            detalle: p.nota || "",
            nivel: num(p.nivel),
            ayud: num(p.ayudantes),
          }))
        )
      ),
  },
];

const cache = {};

function cargar(nom) {
  if (!cache[nom.key]) {
    cache[nom.key] = fetch(nom.archivo)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) =>
        nom.aplanar(d).map((f) => ({
          ...f,
          _txt: normalizar(`${f.codigo} ${f.codigo.replace(/\./g, "")} ${f.descripcion} ${f.grupo} ${f.detalle || ""}`),
          _cod: soloDigitos(f.codigo),
        }))
      )
      .catch((e) => {
        delete cache[nom.key];
        throw e;
      });
  }
  return cache[nom.key];
}

export default function NomencladoresMedico() {
  const [tab, setTab] = useState("nacional");
  const [datos, setDatos] = useState({});
  const [error, setError] = useState({});
  const [texto, setTexto] = useState("");
  const [limite, setLimite] = useState(POR_PAGINA);

  const nom = NOMENCLADORES.find((n) => n.key === tab);

  useEffect(() => {
    let vivo = true;
    cargar(nom)
      .then((filas) => vivo && setDatos((d) => ({ ...d, [nom.key]: filas })))
      .catch(() => vivo && setError((e) => ({ ...e, [nom.key]: true })));
    return () => {
      vivo = false;
    };
  }, [nom]);

  const filas = datos[tab];

  const resultado = useMemo(() => {
    if (!filas) return [];
    const q = normalizar(texto).trim();
    if (!q) return filas;
    const palabras = q.split(/\s+/);
    const dig = soloDigitos(q);
    const esCodigo = dig.length >= 2 && /^[\d.\s-]+$/.test(q);
    return filas.filter((f) =>
      esCodigo ? f._cod.includes(dig) : palabras.every((p) => f._txt.includes(p))
    );
  }, [filas, texto]);

  const visibles = resultado.slice(0, limite);

  const cambiarTab = (k) => {
    setTab(k);
    setLimite(POR_PAGINA);
    setError((e) => ({ ...e, [k]: false }));
  };

  return (
    <main className={styles.wrapper}>
      <section className={styles.card}>
        <header className={styles.head}>
          <h1 className={styles.title}>Nomencladores</h1>
          <p className={styles.sub}>Solo consulta: código, descripción y unidades. Sin valores en pesos.</p>
        </header>

        <div className={styles.tabs} role="tablist">
          {NOMENCLADORES.map((n) => (
            <button
              key={n.key}
              type="button"
              role="tab"
              aria-selected={tab === n.key}
              className={`${styles.tab} ${tab === n.key ? styles.tabActiva : ""}`}
              onClick={() => cambiarTab(n.key)}
            >
              {n.label}
            </button>
          ))}
        </div>

        <div className={styles.body}>
          <p className={styles.nota}>{nom.nota}</p>

          <label className={styles.buscar}>
            <Search size={16} aria-hidden />
            <input
              type="search"
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value);
                setLimite(POR_PAGINA);
              }}
              placeholder="Buscar por código o descripción…"
              aria-label="Buscar práctica"
            />
          </label>

          {error[tab] ? (
            <p className={styles.estado}>No se pudo cargar el nomenclador. Revisá la conexión y volvé a abrir la solapa.</p>
          ) : !filas ? (
            <p className={styles.estado}>Cargando…</p>
          ) : (
            <>
              <p className={styles.conteo}>
                {resultado.length.toLocaleString("es-AR")} {tab === "cie10" ? "código" : "práctica"}{resultado.length === 1 ? "" : "s"}
                {texto.trim() ? ` encontrad${tab === "cie10" ? "o" : "a"}${resultado.length === 1 ? "" : "s"}` : ""}
              </p>

              {resultado.length === 0 ? (
                <p className={styles.estado}>Sin resultados. Probá con otra palabra o con el código.</p>
              ) : (
                <div className={styles.tablaWrap}>
                  <table className={styles.tabla} data-no-stack>
                    <thead>
                      <tr>
                        <th className={styles.thCodigo}>Código</th>
                        <th>Descripción</th>
                        {nom.columnas.map((c) => (
                          <th key={c.key} className={styles.numCol}>
                            {c.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((f, i) => (
                        <tr key={`${f.codigo}-${i}`}>
                          <td className={styles.codigo}>
                            {f.codigo
                              ? f.codigo.split(/\s*\+\s*/).map((c, j) => (
                                  <span key={j} className={styles.codigoParte}>
                                    {j > 0 && "+ "}
                                    {c}
                                  </span>
                                ))
                              : "-"}
                          </td>
                          <td className={styles.descCol}>
                            <span className={styles.desc}>{f.descripcion}</span>
                            {f.grupo && <span className={styles.grupo}>{f.grupo}</span>}
                            {f.detalle && <span className={styles.grupo}>{f.detalle}</span>}
                          </td>
                          {nom.columnas.map((c) => (
                            <td key={c.key} className={styles.numCol}>
                              <span className={styles.numLabel}>{c.label}</span>
                              <span className={styles.numValor}>{f[c.key]}</span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {resultado.length > limite && (
                <button type="button" className={styles.mas} onClick={() => setLimite((l) => l + POR_PAGINA)}>
                  Mostrar {Math.min(POR_PAGINA, resultado.length - limite)} más (quedan{" "}
                  {(resultado.length - limite).toLocaleString("es-AR")})
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </main>
  );
}
