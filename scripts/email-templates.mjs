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

// Firebase Auth (sin Identity Platform) NO permite cambiar el texto del correo de contraseña
// (EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED, para evitar spam): solo remitente, asunto, idioma y enlace.
// El texto sale en español por defaultLocale "es". BODY queda por si el proyecto pasa a
// Identity Platform o SMTP propio: correr con --con-cuerpo.
const CON_CUERPO = process.argv.includes("--con-cuerpo");
const TEMPLATE = {
  senderDisplayName: "Clínica de la Unión",
  subject: "Cambiá tu contraseña · Clínica de la Unión",
  ...(CON_CUERPO ? { body: BODY, bodyFormat: "HTML" } : {}),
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
console.log("  Cuerpo        ->", CON_CUERPO ? "HTML propio en español" : "el de Firebase, en español (idioma por defecto: es)");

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

// Se aplica campo por campo: en un proyecto sin Identity Platform la API rechaza la plantilla y la
// URL de acción (EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED); esas se cambian a mano en la consola.
const campos = [
  ["authorizedDomains", { authorizedDomains: [...new Set([...(cfg.authorizedDomains || []), dominio])] }],
  ["notification.defaultLocale", { notification: { defaultLocale: "es" } }],
  ["notification.sendEmail.callbackUri", { notification: { sendEmail: { callbackUri: ACTION_URL } } }],
  [
    ["senderDisplayName", "subject", ...(CON_CUERPO ? ["body", "bodyFormat"] : [])].map((k) => `notification.sendEmail.resetPasswordTemplate.${k}`).join(","),
    { notification: { sendEmail: { resetPasswordTemplate: TEMPLATE } } },
  ],
];
const manual = [];
for (const [mask, body] of campos) {
  const r = await fetch(`${API}?updateMask=${encodeURIComponent(mask)}`, { method: "PATCH", headers, body: JSON.stringify(body) });
  const j = await r.json();
  const nombre = mask.includes("resetPasswordTemplate") ? "plantilla (remitente y asunto)" : mask;
  if (r.ok) console.log("  OK     ", nombre);
  else {
    console.log("  NO     ", nombre, "-", j.error?.message || r.status);
    manual.push(mask);
  }
}
console.log("\nBackup de la configuración anterior en .migracion/", backup.pathname.split("/").pop());
if (manual.length) {
  console.log("\nHacer a mano en la consola de Firebase (Authentication > Templates > Password reset > lápiz):");
  if (manual.some((m) => m.includes("callbackUri"))) console.log("  - Customize action URL =", ACTION_URL);
  if (manual.some((m) => m.includes("resetPasswordTemplate"))) console.log(`  - Sender name = "${TEMPLATE.senderDisplayName}"  /  Subject = "${TEMPLATE.subject}"`);
  console.log("  - Y en Project settings > General > Public-facing name = \"Clínica de la Unión\" (reemplaza \"clinica-datos\").");
}
