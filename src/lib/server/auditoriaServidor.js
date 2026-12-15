// Historial de cambios desde el servidor (API con Admin SDK): mismo formato que lib/auditoria.js.
// Se usa en las API de usuarios (alta, cambios de roles, corte de servicio, contraseña, baja).
// Las contraseñas nunca se guardan: solo queda "(cambiada)".
import { getAdminDb } from "@/lib/firebaseAdmin";

const MAX_TEXTO = 400;

const texto = (v) => {
  if (v === null || v === undefined) return null;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > MAX_TEXTO ? `${s.slice(0, MAX_TEXTO)}…` : s;
};

function aplanar(v, base, out) {
  if (v && typeof v === "object" && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) aplanar(x, base ? `${base}/${k}` : k, out);
  } else out[base] = v ?? null;
  return out;
}

export function diferenciasServidor(ruta, antes, despues) {
  const a = aplanar(antes ?? null, ruta, {});
  const d = aplanar(despues ?? null, ruta, {});
  const out = [];
  for (const r of new Set([...Object.keys(a), ...Object.keys(d)])) {
    const va = a[r] ?? null, vd = d[r] ?? null;
    if ((va === null && vd === null) || JSON.stringify(va) === JSON.stringify(vd)) continue;
    out.push({ ruta: r, antes: texto(va), despues: texto(vd) });
  }
  return out;
}

/**
 * actor: resultado de requireUser. extra: campos que no son de la base (ej. contraseña, email de Auth).
 * No corta la operación si falla.
 */
export async function registrarServidor(actor, { accion, ruta, antes, despues, extra = [], request }) {
  try {
    const cambios = [...diferenciasServidor(ruta, antes, despues), ...extra];
    if (!cambios.length) return;
    await getAdminDb().ref("auditoria_cambios").push({
      ts: { ".sv": "timestamp" },
      uid: actor.uid,
      usuario: actor.profile?.nombre || actor.email || actor.uid,
      email: actor.email && !String(actor.email).endsWith(".internal") ? actor.email : "",
      roles: actor.roles || [],
      accion,
      origen: "servidor",
      ruta,
      pantalla: (() => { try { return new URL(request?.headers?.get("referer") || "").pathname; } catch { return ""; } })(),
      totalCampos: cambios.length,
      cambios: cambios.slice(0, 150),
    });
  } catch (e) {
    console.warn("Historial de cambios (servidor):", e?.message || e);
  }
}
