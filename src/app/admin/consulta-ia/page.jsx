"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Send, Copy, Check, RotateCcw, Sparkles } from "lucide-react";
import { authFetch } from "@/lib/apiClient";
import styles from "./page.module.css";

const EJEMPLOS = [
  "ART: sutura de herida en mano con exploración tendinosa. ¿Qué códigos van?",
  "PAMI: colecistectomía laparoscópica. Código, diagnóstico y qué incluye el módulo.",
  "Redactá un mensaje del Dr. Pérez avisando al paciente que se aprobó su cirugía.",
];

const LinkExterno = ({ href, children }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

function Respuesta({ texto, fuentes }) {
  return (
    <>
      <div className={styles.markdown}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: LinkExterno }}>
          {texto}
        </ReactMarkdown>
      </div>
      {fuentes?.length > 0 && (
        <details className={styles.fuentes}>
          <summary>Fuentes web ({fuentes.length})</summary>
          <ul>
            {fuentes.map((f) => (
              <li key={f.url}>
                <LinkExterno href={f.url}>{f.titulo}</LinkExterno>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function BotonCopiar({ texto }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1500);
    } catch {
      /* el navegador no permitió copiar */
    }
  };
  return (
    <button type="button" className={styles.copiar} onClick={copiar} aria-label="Copiar respuesta">
      {copiado ? <Check size={16} /> : <Copy size={16} />}
      {copiado ? "Copiado" : "Copiar"}
    </button>
  );
}

export default function ConsultaIAPage() {
  const [mensajes, setMensajes] = useState([]); // [{ role, text, fuentes? }]
  const [entrada, setEntrada] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const finRef = useRef(null);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensajes, cargando]);

  const enviar = async (texto) => {
    const consulta = (texto ?? entrada).trim();
    if (!consulta || cargando) return;
    const historial = [...mensajes, { role: "user", text: consulta }];
    setMensajes(historial);
    setEntrada("");
    setError("");
    setCargando(true);
    try {
      const data = await authFetch("/api/consulta-ia", {
        method: "POST",
        body: { mensajes: historial.map(({ role, text }) => ({ role, text })) },
      });
      setMensajes((prev) => [...prev, { role: "assistant", text: data.texto || "(Sin respuesta)", fuentes: data.fuentes }]);
    } catch (err) {
      setError(err.message || "No se pudo completar la consulta.");
      setMensajes(mensajes); // se quita la consulta fallida para poder reintentarla
      setEntrada(consulta);
    } finally {
      setCargando(false);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enviar();
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.titulo}>
            <Sparkles size={20} aria-hidden="true" /> Consulta IA
          </h1>
          <p className={styles.subtitulo}>
            Códigos PAMI, NN y AOTER, diagnósticos CIE-10, reglas de facturación y mensajes a pacientes.
          </p>
        </div>
        {mensajes.length > 0 && (
          <button
            type="button"
            className={styles.nueva}
            onClick={() => {
              setMensajes([]);
              setError("");
            }}
            disabled={cargando}
          >
            <RotateCcw size={16} /> Nueva consulta
          </button>
        )}
      </header>

      <section className={styles.chat} aria-live="polite">
        {mensajes.length === 0 && (
          <div className={styles.vacio}>
            <p>Probá con alguna de estas consultas:</p>
            <div className={styles.ejemplos}>
              {EJEMPLOS.map((e) => (
                <button key={e} type="button" className={styles.ejemplo} onClick={() => enviar(e)}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}

        {mensajes.map((m, i) => (
          <article key={i} className={m.role === "user" ? styles.usuario : styles.asistente}>
            {m.role === "user" ? (
              <p className={styles.textoUsuario}>{m.text}</p>
            ) : (
              <>
                <Respuesta texto={m.text} fuentes={m.fuentes} />
                <BotonCopiar texto={m.text} />
              </>
            )}
          </article>
        ))}

        {cargando && (
          <div className={styles.cargando} role="status">
            Buscando en los nomencladores y en la web… puede tardar hasta un minuto.
          </div>
        )}
        <div ref={finRef} />
      </section>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          enviar();
        }}
      >
        <label htmlFor="consulta-ia" className={styles.srOnly}>
          Consulta
        </label>
        <textarea
          id="consulta-ia"
          className={styles.textarea}
          value={entrada}
          onChange={(e) => setEntrada(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Describí la práctica, el financiador (PAMI o ART) y el diagnóstico si lo tenés…"
          rows={3}
          maxLength={8000}
          disabled={cargando}
        />
        <button type="submit" className={styles.enviar} disabled={cargando || !entrada.trim()}>
          <Send size={18} /> Consultar
        </button>
      </form>
      <p className={styles.aviso}>
        La IA puede equivocarse: verificá los códigos antes de facturar. Evitá cargar DNI u otros datos personales del
        paciente.
      </p>
    </div>
  );
}
