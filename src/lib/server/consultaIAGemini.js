// Consulta IA con Gemini (Google AI Studio). Se usa cuando está configurada GEMINI_API_KEY.
// Las búsquedas web van en una llamada aparte con Google Search, y el modelo principal
// las pide como una herramienta más (buscar_web).
import "server-only";
import { GoogleGenAI, ApiError } from "@google/genai";
import { HttpError } from "@/lib/serverAuth";
import { NOMENCLADORES, buscarEnNomenclador, reglasGeneralesPami } from "@/lib/server/nomencladoresIA";

const MODELO = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const MAX_VUELTAS = 10;
const MAX_BUSQUEDAS_WEB = 5;

const DECLARACIONES = [
  {
    name: "buscar_nomenclador",
    description:
      "Busca prácticas o diagnósticos en los nomencladores cargados en la clínica, por código o por palabras " +
      "(sin importar tildes). pami = Nomenclador PAMI 2026 (incluye módulos con 'incluye'/'excluye'); " +
      "nn = Nomenclador Nacional (gastos sanatoriales ART: unidades_gasto; honorarios: galenos_honorarios); " +
      "aoter = Nomenclador AOTER de ortopedia y traumatología (honorarios ART); nbu = Nomenclador Bioquímico Único; " +
      "cie10 = lista abreviada de diagnósticos CIE-10. Probá sinónimos o palabras sueltas si no hay resultados.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        nomenclador: { type: "string", enum: NOMENCLADORES },
        consulta: { type: "string", description: "Código o palabras clave, por ejemplo 'sutura herida mano' o '020305'." },
        max: { type: "integer", description: "Cantidad máxima de resultados (1 a 30, por defecto 15)." },
      },
      required: ["nomenclador", "consulta"],
    },
  },
  {
    name: "reglas_generales_pami",
    description:
      "Devuelve las inclusiones y exclusiones generales de internación y módulos quirúrgicos del Nomenclador PAMI.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "buscar_web",
    description:
      "Busca en Google normativa y reglas de facturación (PAMI, SRT, Superintendencia, AOTER) o diagnósticos CIE-10 " +
      "que no estén en la lista. Devuelve un resumen con las fuentes.",
    parametersJsonSchema: {
      type: "object",
      properties: { consulta: { type: "string", description: "Qué buscar, en español." } },
      required: ["consulta"],
    },
  },
];

let cliente = null;
function getCliente() {
  if (!cliente) cliente = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return cliente;
}

async function llamarGemini(params) {
  try {
    return await getCliente().models.generateContent(params);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 429) {
        throw new HttpError(429, "Se alcanzó el límite gratuito de Gemini. Esperá un rato y probá de nuevo.");
      }
      if (err.status === 400 || err.status === 401 || err.status === 403) {
        console.error("[consulta-ia gemini]", err.status, err.message);
        throw new HttpError(500, "La clave de Gemini (GEMINI_API_KEY) o el modelo configurado no son válidos.");
      }
      console.error("[consulta-ia gemini]", err.status, err.message);
      throw new HttpError(502, "Gemini no respondió. Probá de nuevo en unos minutos.");
    }
    throw err;
  }
}

async function buscarWeb(consulta, fuentes) {
  const r = await llamarGemini({
    model: MODELO,
    contents: `Buscá y resumí en pocas líneas, citando el documento o la norma: ${consulta}`,
    config: { tools: [{ googleSearch: {} }] },
  });
  const chunks = r.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const enlaces = chunks
    .map((c) => c.web)
    .filter((w) => w?.uri)
    .map((w) => ({ url: w.uri, titulo: w.title || w.uri }));
  for (const e of enlaces) if (!fuentes.has(e.url)) fuentes.set(e.url, e.titulo);
  return { resumen: r.text || "", fuentes: enlaces };
}

async function ejecutar(llamada, fuentes, contador) {
  const args = llamada.args || {};
  try {
    let output;
    if (llamada.name === "buscar_nomenclador") {
      output = await buscarEnNomenclador(args.nomenclador, args.consulta, args.max);
    } else if (llamada.name === "reglas_generales_pami") {
      output = await reglasGeneralesPami();
    } else if (llamada.name === "buscar_web") {
      if (++contador.web > MAX_BUSQUEDAS_WEB) throw new Error("Se alcanzó el máximo de búsquedas web en esta consulta.");
      output = await buscarWeb(String(args.consulta || ""), fuentes);
    } else {
      throw new Error(`Herramienta desconocida: ${llamada.name}`);
    }
    return { functionResponse: { id: llamada.id, name: llamada.name, response: { output } } };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return { functionResponse: { id: llamada.id, name: llamada.name, response: { error: String(err?.message || err) } } };
  }
}

/** mensajes: [{ role: "user"|"assistant", content: string }] */
export async function consultarGemini({ system, mensajes }) {
  if (!process.env.GEMINI_API_KEY) throw new HttpError(500, "Falta configurar GEMINI_API_KEY en el servidor.");

  const contents = mensajes.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const fuentes = new Map();
  const contador = { web: 0 };

  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const r = await llamarGemini({
      model: MODELO,
      contents,
      config: { systemInstruction: system, tools: [{ functionDeclarations: DECLARACIONES }] },
    });

    const llamadas = r.functionCalls || [];
    if (!llamadas.length) {
      const texto = (r.text || "").trim();
      if (!texto) throw new HttpError(422, "Gemini no pudo responder esta consulta. Reformulala, por favor.");
      return { texto, fuentes: [...fuentes].map(([url, titulo]) => ({ url, titulo })) };
    }

    // Se devuelve el turno del modelo completo (con sus firmas de pensamiento) y después los resultados.
    contents.push(r.candidates[0].content);
    const partes = await Promise.all(llamadas.map((l) => ejecutar(l, fuentes, contador)));
    contents.push({ role: "user", parts: partes });
  }
  throw new HttpError(504, "La consulta tardó demasiado. Probá hacerla más concreta.");
}
