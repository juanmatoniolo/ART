// Consulta IA: asistente de facturación (PAMI / ART) con Claude.
// Busca códigos en los nomencladores locales (herramientas propias) y reglas en la web.
import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import path from "node:path";
import { requireUser, handle, limitBody, HttpError } from "@/lib/serverAuth";
import { NOMENCLADORES, buscarEnNomenclador, reglasGeneralesPami } from "@/lib/server/nomencladoresIA";
import { consultarGemini } from "@/lib/server/consultaIAGemini";

export const runtime = "nodejs";
export const maxDuration = 300; // búsquedas web + varias vueltas de herramientas

const MODELO = "claude-opus-5-5";
const MAX_VUELTAS = 10;
const MAX_MENSAJES = 30;
const MAX_CARACTERES = 8000;

const HERRAMIENTAS = [
  {
    name: "buscar_nomenclador",
    description:
      "Busca prácticas o diagnósticos en los nomencladores cargados en la clínica, por código o por palabras " +
      "(sin importar tildes). pami = Nomenclador PAMI 2026 (incluye módulos con 'incluye'/'excluye'); " +
      "nn = Nomenclador Nacional (gastos sanatoriales ART: unidades_gasto; honorarios: galenos_honorarios); " +
      "aoter = Nomenclador AOTER de ortopedia y traumatología (honorarios ART); nbu = Nomenclador Bioquímico Único; " +
      "cie10 = lista abreviada de diagnósticos CIE-10. Probá sinónimos o palabras sueltas si no hay resultados.",
    input_schema: {
      type: "object",
      properties: {
        nomenclador: { type: "string", enum: NOMENCLADORES },
        consulta: { type: "string", description: "Código o palabras clave, por ejemplo 'sutura herida mano' o '020305'." },
        max: { type: "integer", description: "Cantidad máxima de resultados (1 a 30, por defecto 15)." },
      },
      required: ["nomenclador", "consulta"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "reglas_generales_pami",
    description:
      "Devuelve las inclusiones y exclusiones generales de internación y módulos quirúrgicos del Nomenclador PAMI " +
      "(qué está incluido y no se factura aparte, y qué se factura o provee por separado).",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    strict: true,
  },
  { type: "web_search_20260318", name: "web_search", max_uses: 5 },
];

const NOTA_HERRAMIENTAS = `

[HERRAMIENTAS EN ESTA APLICACIÓN]
En esta aplicación no tenés los archivos adjuntos: los consultás con herramientas que leen esos mismos archivos.
- buscar_nomenclador: para todo código de práctica (pami, nn, aoter, nbu) y para diagnósticos (cie10). Nunca des un código que no hayas visto en un resultado de esta herramienta o en una fuente web citada.
- reglas_generales_pami: inclusiones y exclusiones generales de PAMI.
- Búsqueda web (web_search o buscar_web): reglas de facturación de ART y normativa, y diagnósticos CIE-10 que no estén en la lista.
Respondé en español rioplatense y en formato Markdown.`;

let systemPrompt = null;
async function cargarSystemPrompt() {
  if (!systemPrompt) {
    const base = await fs.readFile(path.join(process.cwd(), "asistente", "instrucciones-asistente.md"), "utf8");
    systemPrompt = base + NOTA_HERRAMIENTAS;
  }
  return systemPrompt;
}

let cliente = null;
function getCliente() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new HttpError(500, "Falta configurar la clave de la IA en el servidor: cargá GEMINI_API_KEY (o ANTHROPIC_API_KEY) en Vercel y volvé a publicar.");
  }
  if (!cliente) cliente = new Anthropic();
  return cliente;
}

/** Acepta solo [{ role: "user"|"assistant", text }] y arma el historial en texto plano. */
function validarMensajes(body) {
  const lista = Array.isArray(body?.mensajes) ? body.mensajes : null;
  if (!lista?.length) throw new HttpError(400, "Escribí una consulta.");
  if (lista.length > MAX_MENSAJES) throw new HttpError(400, "La conversación es muy larga. Empezá una nueva.");

  const mensajes = lista.map((m) => {
    const role = m?.role === "assistant" ? "assistant" : m?.role === "user" ? "user" : null;
    const text = typeof m?.text === "string" ? m.text.trim() : "";
    if (!role || !text) throw new HttpError(400, "Mensaje inválido.");
    if (text.length > MAX_CARACTERES) throw new HttpError(400, "La consulta es demasiado larga.");
    return { role, content: text };
  });
  if (mensajes[0].role !== "user" || mensajes.at(-1).role !== "user") {
    throw new HttpError(400, "La conversación debe empezar y terminar con una consulta.");
  }
  return mensajes;
}

async function ejecutarHerramienta(bloque) {
  try {
    const input = bloque.input || {};
    let resultado;
    if (bloque.name === "buscar_nomenclador") {
      resultado = await buscarEnNomenclador(input.nomenclador, input.consulta, input.max);
    } else if (bloque.name === "reglas_generales_pami") {
      resultado = await reglasGeneralesPami();
    } else {
      throw new Error(`Herramienta desconocida: ${bloque.name}`);
    }
    return { type: "tool_result", tool_use_id: bloque.id, content: JSON.stringify(resultado) };
  } catch (err) {
    return { type: "tool_result", tool_use_id: bloque.id, content: String(err?.message || err), is_error: true };
  }
}

/** Texto final y enlaces citados por la búsqueda web. */
function armarRespuesta(content) {
  const fuentes = new Map();
  let texto = "";
  for (const b of content) {
    if (b.type !== "text") continue;
    texto += b.text;
    for (const c of b.citations || []) {
      if (c.url && !fuentes.has(c.url)) fuentes.set(c.url, c.title || c.url);
    }
  }
  return { texto: texto.trim(), fuentes: [...fuentes].map(([url, titulo]) => ({ url, titulo })) };
}

async function llamarClaude(client, params) {
  try {
    return await client.beta.messages.create(params);
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      throw new HttpError(429, "Hay muchas consultas en curso. Esperá un minuto y probá de nuevo.");
    }
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new HttpError(500, "La clave de la IA (ANTHROPIC_API_KEY) no es válida o no tiene permisos.");
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[consulta-ia]", err.status, err.message);
      throw new HttpError(502, "El servicio de IA no respondió. Probá de nuevo en unos minutos.");
    }
    throw err;
  }
}

export const POST = handle(async (request) => {
  await requireUser(request, ["ADM"]);
  limitBody(request, 200 * 1024);

  const mensajes = validarMensajes(await request.json().catch(() => null));
  const system = await cargarSystemPrompt();

  // Proveedor: IA_PROVEEDOR=gemini|claude; si no se indica, Gemini cuando hay GEMINI_API_KEY.
  const proveedor = process.env.IA_PROVEEDOR || (process.env.GEMINI_API_KEY ? "gemini" : "claude");
  if (proveedor === "gemini") return Response.json(await consultarGemini({ system, mensajes }));

  const client = getCliente();

  let container;
  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const response = await llamarClaude(client, {
      model: MODELO,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      cache_control: { type: "ephemeral" },
      system,
      tools: HERRAMIENTAS,
      messages: mensajes,
      ...(container ? { container } : {}),
    });
    if (response.container?.id) container = response.container.id;

    switch (response.stop_reason) {
      case "end_turn":
      case "stop_sequence":
      case "max_tokens": {
        const r = armarRespuesta(response.content);
        if (response.stop_reason === "max_tokens") r.texto += "\n\n_(Respuesta cortada por longitud.)_";
        return Response.json(r);
      }
      case "refusal":
        throw new HttpError(422, "La IA no pudo responder esta consulta. Reformulala, por favor.");
      case "pause_turn":
        mensajes.push({ role: "assistant", content: response.content });
        continue;
      case "tool_use": {
        mensajes.push({ role: "assistant", content: response.content });
        const pedidos = response.content.filter((b) => b.type === "tool_use");
        const resultados = await Promise.all(pedidos.map(ejecutarHerramienta));
        mensajes.push({ role: "user", content: resultados });
        continue;
      }
      default:
        throw new HttpError(502, `Respuesta inesperada de la IA (${response.stop_reason}).`);
    }
  }
  throw new HttpError(504, "La consulta tardó demasiado. Probá hacerla más concreta.");
});
