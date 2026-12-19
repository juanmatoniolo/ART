"use client";
// Consulta IA (solo SUPERROOT, pestaña de /admin/root): chat con el facturista médico.
// Responde /api/consulta-ia (Gemini) buscando en los nomencladores de la clínica.
// La conversación queda solo en esta pestaña del navegador (sessionStorage), no en la base.
import { useEffect, useRef, useState } from "react";
import { Copy, Check, RotateCcw, Send, SquarePen, TriangleAlert } from "lucide-react";
import { authFetch } from "@/lib/apiClient";
import { notify } from "@/lib/notify";
import Markdown from "./Markdown";
import st from "./consultaIA.module.css";

const CLAVE = "consulta-ia-v1";
const MAX_TEXTO = 6000;
const EJEMPLOS = [
  { titulo: "Codificar para PAMI", texto: "PAMI: gonartrosis bilateral, reemplazo total de rodilla derecha. ¿Qué código va, qué incluye y qué se factura aparte?" },
  { titulo: "Codificar para ART", texto: "ART: tenorrafia de flexor en dedo índice y mayor, más sutura de herida de mano. Codificá honorarios y gastos." },
  { titulo: "Revisar códigos", texto: "ART: revisá si están bien estos códigos: AOTER MS.04.01 y NN 12.15.02 para una fractura de falange con osteosíntesis." },
  { titulo: "Mensaje a un paciente", texto: "Redactá un mensaje para un paciente: la cirugía del lunes pasa al jueves a las 8 y tiene que venir en ayunas. Firma: Dr. " },
];
const HERRAMIENTAS = {
  buscar_nomenclador: "Nomenclador",
  reglas_generales_pami: "Reglas generales de PAMI",
  buscar_web: "Búsqueda web",
  leer_pagina: "Página",
};

function leerGuardado() {
  try {
    const v = JSON.parse(sessionStorage.getItem(CLAVE) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export default function ConsultaIA() {
  // El componente se carga solo en el navegador (dynamic con ssr: false).
  const [mensajes, setMensajes] = useState(leerGuardado);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [error, setError] = useState("");
  const campo = useRef(null);
  const ultimo = useRef(null);
  const turno = useRef(0); // descarta la respuesta si se empezó otra consulta

  useEffect(() => {
    try { sessionStorage.setItem(CLAVE, JSON.stringify(mensajes)); } catch { /* sin espacio: no se guarda */ }
  }, [mensajes]);

  useEffect(() => {
    if (mensajes.length) ultimo.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [mensajes.length]);

  const consultar = async (lista) => {
    const id = ++turno.current;
    setError("");
    setPensando(true);
    try {
      const r = await authFetch("/api/consulta-ia", {
        method: "POST",
        body: { mensajes: lista.map(({ rol, texto: t }) => ({ rol, texto: t })) },
      });
      if (id !== turno.current) return;
      const { respuesta, ...datos } = r;
      setMensajes([...lista, { rol: "ia", texto: respuesta, ...datos }]);
    } catch (err) {
      if (id === turno.current) setError(err.message || "No se pudo consultar.");
    } finally {
      if (id === turno.current) setPensando(false);
    }
  };

  const enviar = (e) => {
    e?.preventDefault();
    const t = texto.trim();
    if (!t || pensando) return;
    // Si la anterior falló y quedó sin respuesta, la nueva la reemplaza.
    const base = mensajes.at(-1)?.rol === "usuario" ? mensajes.slice(0, -1) : mensajes;
    const lista = [...base, { rol: "usuario", texto: t }];
    setMensajes(lista);
    setTexto("");
    consultar(lista);
  };

  const nueva = () => {
    turno.current += 1;
    setMensajes([]);
    setError("");
    setPensando(false);
    campo.current?.focus();
  };

  const usarEjemplo = (t) => {
    setTexto(t);
    campo.current?.focus();
  };

  return (
    <section className={st.panel} aria-label="Consulta IA">
      <header className={st.cabeza}>
        <div>
          <h2>Consulta IA</h2>
          <p>Códigos y reglas de facturación PAMI y ART, y mensajes a pacientes.</p>
        </div>
        {mensajes.length > 0 && (
          <button type="button" className={st.boton} onClick={nueva}><SquarePen size={16} aria-hidden /> Nueva consulta</button>
        )}
      </header>

      <p className={st.aviso}>
        <TriangleAlert size={16} aria-hidden />
        <span>No escribas nombre, DNI ni datos del paciente: el texto se envía a Google. Revisá siempre los códigos antes de facturar.</span>
      </p>

      {mensajes.length === 0 && (
        <div className={st.ejemplos}>
          {EJEMPLOS.map((x) => (
            <button key={x.titulo} type="button" onClick={() => usarEjemplo(x.texto)}>
              <strong>{x.titulo}</strong>
              <span>{x.texto}</span>
            </button>
          ))}
        </div>
      )}

      <div className={st.charla} aria-live="polite">
        {mensajes.map((m, i) => (
          <div key={i} ref={i === mensajes.length - 1 ? ultimo : null} className={m.rol === "ia" ? st.ia : st.usuario}>
            {m.rol === "ia" ? <Respuesta m={m} /> : <p>{m.texto}</p>}
          </div>
        ))}
        {pensando && <Pensando />}
        {error && (
          <div className={st.error} role="alert">
            <span>{error}</span>
            <button type="button" className={st.boton} onClick={() => consultar(mensajes)}><RotateCcw size={16} aria-hidden /> Reintentar</button>
          </div>
        )}
      </div>

      <form className={st.form} onSubmit={enviar}>
        <textarea
          ref={campo}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) enviar(e);
          }}
          rows={3}
          maxLength={MAX_TEXTO}
          placeholder="Ej.: ART, osteosíntesis de radio distal. ¿Qué códigos van?"
          aria-label="Tu consulta"
        />
        <div className={st.pie}>
          <small>Enter envía, Shift + Enter baja de renglón.</small>
          <button type="submit" className={st.enviar} disabled={!texto.trim() || pensando} data-allow-repeat>
            <Send size={16} aria-hidden /> {pensando ? "Consultando…" : "Consultar"}
          </button>
        </div>
      </form>
    </section>
  );
}

function Pensando() {
  const [seg, setSeg] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeg((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <p className={st.pensando}>
      <span className={st.punto} aria-hidden /> Buscando en los nomencladores…
      <span aria-hidden> {seg > 2 ? `${seg} s` : ""}</span>
    </p>
  );
}

function Respuesta({ m }) {
  const cuerpo = useRef(null);
  const [copiado, setCopiado] = useState(false);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(cuerpo.current.innerText.trim());
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch {
      notify.error("No se pudo copiar. Seleccioná el texto y copialo a mano.");
    }
  };

  const alertas = [
    m.inexistentes?.length > 0 &&
      `No existen en el nomenclador, no los uses: ${m.inexistentes.map((c) => `${c.codigo} (${c.nomenclador})`).join(", ")}.`,
    m.porcentajes?.length > 0 && `Porcentajes sin fuente, verificalos: ${m.porcentajes.join(", ")}.`,
    m.cortada && "La respuesta quedó cortada por ser muy larga. Pedí menos prácticas por vez.",
    m.ocultos > 0 && "Se ocultó un número que parecía DNI, CUIL o afiliado antes de enviar la consulta.",
  ].filter(Boolean);

  return (
    <>
      {alertas.length > 0 && (
        <ul className={st.alertas}>{alertas.map((a) => <li key={a}>{a}</li>)}</ul>
      )}
      <div ref={cuerpo} className={st.texto}><Markdown texto={m.texto} /></div>
      <footer className={st.acciones}>
        {m.busquedas?.length > 0 ? (
          <details>
            <summary>Qué consultó ({m.busquedas.length})</summary>
            <ul>
              {m.busquedas.map((b, i) => (
                <li key={i}>
                  {HERRAMIENTAS[b.herramienta] || b.herramienta}{b.detalle ? ` · ${b.detalle}` : ""}
                  <em>{b.fallo ? " (no disponible)" : b.resultados != null ? ` (${b.resultados})` : ""}</em>
                </li>
              ))}
            </ul>
          </details>
        ) : <span />}
        <button type="button" className={st.boton} onClick={copiar} data-allow-repeat>
          {copiado ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copiado ? "Copiado" : "Copiar"}
        </button>
      </footer>
    </>
  );
}
