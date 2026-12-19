// Conversación con Gemini (Google) con herramientas, para Consulta IA. Solo servidor.
// La clave va en GEMINI_API_KEY (.env.local y Vercel): nunca en el código ni en el navegador.
import "server-only";
import { HttpError } from "@/lib/serverAuth";
import { PROMPT_CONSULTA } from "./prompt";
import { buscarNomenclador, reglasGeneralesPami } from "./nomencladores";

const API = "https://generativelanguage.googleapis.com/v1beta/models";
// GEMINI_MODEL (opcional) pone otro modelo primero; tiene que ser Gemini 3 o posterior (thinkingLevel).
// Se prueban en orden: si uno está saturado o sin cuota, sigue el otro.
const MODELOS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"];
const MAX_VUELTAS = 10;
const LIMITE_MS = 55_000;

const texto = (description) => ({ type: "STRING", description });
const HERRAMIENTAS = [
  {
    name: "buscar_nomenclador",
    description: "Busca por código o por palabras en un nomenclador de la clínica. Podés pedir varias búsquedas a la vez.",
    parameters: {
      type: "OBJECT",
      properties: {
        nomenclador: { type: "STRING", enum: ["pami", "nn", "aoter", "nbu", "cie10"] },
        consulta: texto("Código (con o sin puntos) o pocas palabras clave, ej. 'tendon flexor'"),
      },
      required: ["nomenclador", "consulta"],
    },
  },
  { name: "reglas_generales_pami", description: "Inclusiones y exclusiones generales de PAMI." },
  {
    name: "buscar_web",
    description: "Búsqueda web de normativa y reglas de facturación. Devuelve un resumen con enlaces, o avisa si no está disponible.",
    parameters: { type: "OBJECT", properties: { consulta: texto("Qué buscar") }, required: ["consulta"] },
  },
  {
    name: "leer_pagina",
    description: "Lee una página o PDF oficial (gob.ar, pami.org.ar, aoter, OMS/OPS) o un enlace que pasó el usuario.",
    parameters: {
      type: "OBJECT",
      properties: { url: texto("Dirección completa https://"), pregunta: texto("Qué dato buscar en la página") },
      required: ["url", "pregunta"],
    },
  },
];

class ModeloNoDisponible extends Error {}

async function pedir(modelo, cuerpo, limite) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new HttpError(503, "Falta configurar GEMINI_API_KEY en el servidor (Vercel > Settings > Environment Variables).");
  const ms = Math.min(30_000, limite - Date.now());
  if (ms < 1500) throw new HttpError(504, "La consulta tardó demasiado. Probá con menos prácticas por vez.");
  let res, data;
  try {
    res = await fetch(`${API}/${modelo}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(ms),
    });
    data = await res.json();
  } catch (err) {
    throw new ModeloNoDisponible(err?.name === "TimeoutError" ? "tardó demasiado" : "sin conexión");
  }
  if (res.ok) return data;
  const motivo = String(data?.error?.message || "").slice(0, 200);
  if (res.status === 401 || res.status === 403 || /api key/i.test(motivo)) {
    throw new HttpError(502, "Google rechazó la clave de Gemini. Revisá GEMINI_API_KEY.");
  }
  if ([404, 408, 429].includes(res.status) || res.status >= 500) {
    const e = new ModeloNoDisponible(res.status === 429 ? "sin cuota" : `error ${res.status}`);
    e.status = res.status;
    throw e;
  }
  console.error("[consulta-ia]", modelo, res.status, motivo);
  throw new HttpError(502, "Google no pudo procesar la consulta. Probá reformularla.");
}

const partes = (d) => d?.candidates?.[0]?.content?.parts || [];
const textoDe = (d) => partes(d).filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
const enlaces = (d) =>
  (d?.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
    .map((c) => c.web).filter((w) => w?.uri).slice(0, 8).map((w) => ({ titulo: w.title, enlace: w.uri }));

async function buscarWeb({ consulta }, { limite }) {
  const q = String(consulta || "").slice(0, 300);
  try {
    const d = await pedir(MODELOS[0], {
      contents: [{ role: "user", parts: [{ text: `Buscá en la web y resumí lo que dicen las fuentes, priorizando normativa oficial argentina. No completes con conocimiento propio.\n\n${q}` }] }],
      tools: [{ google_search: {} }],
    }, limite);
    const fuentes = enlaces(d);
    if (!fuentes.length) return { disponible: true, resultado: "Sin fuentes encontradas." };
    return { disponible: true, resumen: textoDe(d), fuentes };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return {
      disponible: false,
      mensaje: "La búsqueda web no está disponible ahora. No cites fuentes web ni las inventes: marcá VERIFICAR o 'Sin fuente encontrada – criterio habitual de auditoría'.",
    };
  }
}

const OFICIALES = [/(^|\.)gob\.ar$/, /(^|\.)pami\.org\.ar$/, /(^|\.)aoter\.org\.ar$/, /(^|\.)who\.int$/, /(^|\.)paho\.org$/];

async function leerPagina({ url, pregunta }, { limite, urlsUsuario }) {
  let u;
  try { u = new URL(String(url)); } catch { return { error: "Dirección inválida." }; }
  const permitida = /^https?:$/.test(u.protocol) && (OFICIALES.some((r) => r.test(u.hostname)) || urlsUsuario.includes(u.href));
  if (!permitida) return { error: "Solo se pueden leer sitios oficiales o enlaces que haya pasado el usuario." };
  try {
    const d = await pedir(MODELOS[0], {
      contents: [{ role: "user", parts: [{ text: `Leé ${u.href} y respondé solo con lo que dice la página, citando textual lo importante (artículo o punto). Si no lo dice, respondé "La página no lo dice".\n\nPregunta: ${String(pregunta || "").slice(0, 400)}` }] }],
      tools: [{ url_context: {} }],
    }, limite);
    const leidas = d?.candidates?.[0]?.urlContextMetadata?.urlMetadata || [];
    if (!leidas.some((x) => x.urlRetrievalStatus === "URL_RETRIEVAL_STATUS_SUCCESS")) {
      return { error: "No se pudo abrir la página. No la cites como fuente." };
    }
    return { enlace: u.href, contenido: textoDe(d) };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return { error: "No se pudo leer la página ahora. No la cites como fuente." };
  }
}

const EJECUTAR = {
  buscar_nomenclador: ({ nomenclador, consulta }) => buscarNomenclador(nomenclador, consulta),
  reglas_generales_pami: () => reglasGeneralesPami(),
  buscar_web: buscarWeb,
  leer_pagina: leerPagina,
};

async function conversar(modelo, mensajes, ctx) {
  const contents = mensajes.map((m) => ({ role: m.rol === "ia" ? "model" : "user", parts: [{ text: m.texto }] }));
  const busquedas = [];
  let consultado = mensajes.map((m) => m.texto).join("\n"); // para controlar los porcentajes
  for (let vuelta = 1; vuelta <= MAX_VUELTAS; vuelta += 1) {
    const ultima = vuelta === MAX_VUELTAS;
    const d = await pedir(modelo, {
      systemInstruction: { parts: [{ text: PROMPT_CONSULTA }] },
      contents,
      tools: [{ functionDeclarations: HERRAMIENTAS }],
      toolConfig: { functionCallingConfig: { mode: ultima ? "NONE" : "AUTO" } },
      generationConfig: { maxOutputTokens: 16384, thinkingConfig: { thinkingLevel: "medium" } },
    }, ctx.limite);

    const llamadas = partes(d).filter((p) => p.functionCall);
    if (!llamadas.length) {
      const respuesta = textoDe(d);
      if (!respuesta) throw new ModeloNoDisponible("respuesta vacía");
      return { respuesta, busquedas, consultado, cortada: d.candidates?.[0]?.finishReason === "MAX_TOKENS" };
    }
    // Las partes del modelo vuelven tal cual: traen firmas que Gemini exige (thoughtSignature).
    contents.push(d.candidates[0].content);
    const resultados = await Promise.all(llamadas.map(async ({ functionCall: f }, k) => {
      const fn = Object.hasOwn(EJECUTAR, f.name) ? EJECUTAR[f.name] : null;
      const response = k >= 20 || !fn ? { error: "Herramienta no disponible." } : await fn(f.args || {}, ctx);
      busquedas.push({
        herramienta: f.name,
        detalle: [f.args?.nomenclador, f.args?.consulta || f.args?.url].filter(Boolean).join(": ").slice(0, 160),
        resultados: response.resultados?.length ?? null,
        fallo: Boolean(response.error || response.disponible === false),
      });
      return { functionResponse: { ...(f.id ? { id: f.id } : {}), name: f.name, response } };
    }));
    consultado += JSON.stringify(resultados);
    contents.push({ role: "user", parts: resultados });
  }
  throw new ModeloNoDisponible("demasiadas vueltas");
}

/** @param {{rol: "usuario"|"ia", texto: string}[]} mensajes */
export async function consultarIA(mensajes) {
  const urlsUsuario = mensajes.filter((m) => m.rol === "usuario")
    .flatMap((m) => m.texto.match(/https?:\/\/[^\s)<>"]+/g) || [])
    .flatMap((u) => { try { return [new URL(u).href]; } catch { return []; } });
  const ctx = { limite: Date.now() + LIMITE_MS, urlsUsuario };
  const propios = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : [];
  const fallas = [];
  for (const modelo of [...new Set([...propios, ...MODELOS])]) {
    try {
      return { ...(await conversar(modelo, mensajes, ctx)), modelo };
    } catch (err) {
      if (!(err instanceof ModeloNoDisponible)) throw err;
      fallas.push(err);
      console.warn("[consulta-ia]", modelo, err.message);
    }
  }
  throw fallas.every((f) => f.status === 429)
    ? new HttpError(429, "Se terminó la cuota gratuita de Google por ahora. Esperá un minuto y probá de nuevo; si sigue igual, vuelve mañana.")
    : new HttpError(503, "Google está saturado en este momento. Probá de nuevo en un minuto.");
}
