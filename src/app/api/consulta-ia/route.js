// Consulta IA (solo SUPERROOT): facturista médico con los nomencladores de la clínica.
// No lee ni escribe la base. Los números que parecen DNI, CUIL o afiliado se ocultan
// antes de enviar el texto a Google.
import { handle, HttpError, limitBody, requireUser } from "@/lib/serverAuth";
import { consultarIA } from "@/lib/server/consultaIA/gemini";
import { codigosInexistentes, esCodigoPami, porcentajesSinFuente } from "@/lib/server/consultaIA/nomencladores";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_MENSAJES = 12;
const MAX_TEXTO = 6000;

function ocultarDatos(texto) {
  let ocultos = 0;
  const limpio = texto.replace(/https?:\/\/\S+|\b\d{2}-?\d{7,8}-?\d\b|\b\d{1,2}\.\d{3}\.\d{3}\b|\b\d{7,}\b/g, (n) => {
    if (n.startsWith("http") || esCodigoPami(n)) return n;
    ocultos += 1;
    return "[dato oculto]";
  });
  return { limpio, ocultos };
}

async function postHandler(request) {
  limitBody(request, 200 * 1024);
  const body = await request.json().catch(() => null);
  const recibidos = Array.isArray(body?.mensajes) ? body.mensajes.slice(-MAX_MENSAJES) : [];
  // Gemini exige que la conversación empiece y termine con el usuario.
  while (recibidos.length && recibidos[0]?.rol !== "usuario") recibidos.shift();
  if (!recibidos.length || recibidos.at(-1)?.rol !== "usuario") throw new HttpError(400, "Escribí una consulta.");

  let ocultos = 0;
  const mensajes = recibidos.map((m, i) => {
    const texto = String(m?.texto ?? "").trim();
    if (!texto) throw new HttpError(400, "Hay un mensaje vacío.");
    const esUltimo = i === recibidos.length - 1;
    if (esUltimo && texto.length > MAX_TEXTO) throw new HttpError(400, `La consulta es muy larga (máximo ${MAX_TEXTO} caracteres).`);
    const r = ocultarDatos(texto.slice(0, MAX_TEXTO * 2));
    if (esUltimo) ocultos = r.ocultos;
    return { rol: m.rol === "ia" ? "ia" : "usuario", texto: r.limpio };
  });

  const { consultado, ...r } = await consultarIA(mensajes);
  return Response.json({
    ...r,
    ocultos,
    inexistentes: codigosInexistentes(r.respuesta),
    porcentajes: porcentajesSinFuente(r.respuesta, consultado),
  });
}

export const POST = handle(async (request) => {
  await requireUser(request, ["ROOT"]);
  return postHandler(request);
});
