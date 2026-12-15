// Correo de "Olvidé mi contraseña" en español, con la marca de la clínica y un enlace a la página
// propia /login/accion (en vez de la página genérica de firebaseapp.com).
//
//   node scripts/email-templates.mjs                 -> muestra la configuración actual (no cambia nada)
//   node scripts/email-templates.mjs --apply         -> aplica plantilla + URL de acción
//   node scripts/email-templates.mjs --url=https://otro-dominio   (por defecto https://art-xi-six.vercel.app)
//
// Usa la API de administración de Identity Platform / Firebase Auth (identitytoolkit admin v2)
// con la cuenta de servicio de .env.local. Guarda un backup de la configuración en .migracion/.
import fs from "node:fs";
import { cert } from "firebase-admin/app";
import { env } from "./_admin.mjs";

const APPLY = process.argv.includes("--apply");
const argUrl = process.argv.find((a) => a.startsWith("--url="))?.slice(6);
const BASE = (argUrl || "https://art-xi-six.vercel.app").replace(/\/+$/, "");
if (!BASE.startsWith("https://")) {
  console.error("Falta la URL pública (https://...). Pasala con --url=https://dominio");
  process.exit(1);
}
const ACTION_URL = `${BASE}/login/accion`;
const PROJECT = env.FIREBASE_PROJECT_ID;
const API = `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config`;

const credential = cert({
  projectId: env.FIREBASE_PROJECT_ID,
  clientEmail: env.FIREBASE_CLIENT_EMAIL,
  privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
});
const { access_token: token } = await credential.getAccessToken();
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

// Texto del correo. Firebase reemplaza %LINK%, %EMAIL% y %APP_NAME%.
const VERDE = "#2f6f4e";
const BODY = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1f2937;line-height:1.5">
  <div style="background:${VERDE};color:#fff;padding:18px 22px;border-radius:10px 10px 0 0">
    <div style="font-size:18px;font-weight:bold">Clínica de la Unión</div>
    <div style="font-size:13px;opacity:.85">Sistema interno</div>
  </div>
  <div style="border:1px solid #e5e7eb;border-top:none;padding:22px;border-radius:0 0 10px 10px">
    <p style="margin:0 0 12px">Hola:</p>
    <p style="margin:0 0 12px">Recibimos un pedido para cambiar la contraseña de tu cuenta <b>%EMAIL%</b>.</p>
    <p style="margin:0 0 20px">Tocá el botón para elegir una contraseña nueva:</p>
    <p style="text-align:center;margin:0 0 22px">
      <a href="%LINK%" style="background:${VERDE};color:#fff;text-decoration:none;padding:12px 26px;border-radius:8px;font-weight:bold;display:inline-block">Cambiar mi contraseña</a>
    </p>
    <p style="margin:0 0 12px;font-size:13px;color:#6b7280">El enlace vence en 1 hora y sirve una sola vez. Si no funciona el botón, copiá y pegá este enlace en el navegador:<br><a href="%LINK%" style="color:${VERDE};word-break:break-all">%LINK%</a></p>
    <p style="margin:0;font-size:13px;color:#6b7280">Si no pediste este cambio, ignorá este correo: tu contraseña sigue igual.</p>
  </div>
  <p style="font-size:12px;color:#9ca3af;text-align:center;margin:14px 0 0">Clínica de la Unión S.A. · Chajarí, Entre Ríos</p>
</div>`;

const TEMPLATE = {
  senderDisplayName: "Clínica de la Unión",
  subject: "Cambiá tu contraseña · Clínica de la Unión",
  body: BODY,
  bodyFormat: "HTML",
};

const res = await fetch(API, { headers });
const cfg = await res.json();
if (!res.ok) {
  console.error("No se pudo leer la configuración:", res.status, JSON.stringify(cfg).slice(0, 500));
  process.exit(1);
}
const send = cfg.notification?.sendEmail || {};
console.log("Proyecto:", PROJECT);
console.log("Dominios autorizados:", (cfg.authorizedDomains || []).join(", ") || "—");
console.log("URL de acción actual:", send.callbackUri || "(la de Firebase: firebaseapp.com/__/auth/action)");
console.log("Remitente actual:", send.resetPasswordTemplate?.senderDisplayName || "(por defecto)");
console.log("Asunto actual:", send.resetPasswordTemplate?.subject || "(por defecto)");
console.log("Idioma por defecto:", cfg.notification?.defaultLocale || "—");
console.log("\nCambios propuestos:");
console.log("  URL de acción ->", ACTION_URL);
console.log("  Remitente     ->", TEMPLATE.senderDisplayName);
console.log("  Asunto        ->", TEMPLATE.subject);
console.log("  Cuerpo        -> HTML en español con botón \"Cambiar mi contraseña\"");

const dominio = new URL(BASE).hostname;
if (!(cfg.authorizedDomains || []).includes(dominio)) {
  console.log(`\nAVISO: ${dominio} no está en los dominios autorizados; se agrega al aplicar.`);
}

if (!APPLY) {
  console.log("\nSimulación: no se cambió nada. Corré con --apply para aplicar.");
  process.exit(0);
}

fs.mkdirSync(new URL("../.migracion/", import.meta.url), { recursive: true });
const backup = new URL(`../.migracion/auth-config-backup-${Date.now()}.json`, import.meta.url);
fs.writeFileSync(backup, JSON.stringify(cfg, null, 2));

const patch = {
  notification: {
    defaultLocale: "es",
    sendEmail: { callbackUri: ACTION_URL, resetPasswordTemplate: TEMPLATE },
  },
  authorizedDomains: [...new Set([...(cfg.authorizedDomains || []), dominio])],
};
const mask = [
  "notification.defaultLocale",
  "notification.sendEmail.callbackUri",
  "notification.sendEmail.resetPasswordTemplate.senderDisplayName",
  "notification.sendEmail.resetPasswordTemplate.subject",
  "notification.sendEmail.resetPasswordTemplate.body",
  "notification.sendEmail.resetPasswordTemplate.bodyFormat",
  "authorizedDomains",
].join(",");
const up = await fetch(`${API}?updateMask=${encodeURIComponent(mask)}`, { method: "PATCH", headers, body: JSON.stringify(patch) });
const out = await up.json();
if (!up.ok) {
  console.error("\nNo se pudo aplicar:", up.status, JSON.stringify(out).slice(0, 800));
  console.error("Backup de la configuración anterior:", backup.pathname.split("/").pop());
  process.exit(1);
}
console.log("\nAplicado. Backup de la configuración anterior en .migracion/", backup.pathname.split("/").pop());
console.log("URL de acción:", out.notification?.sendEmail?.callbackUri);
console.log("Asunto:", out.notification?.sendEmail?.resetPasswordTemplate?.subject);
