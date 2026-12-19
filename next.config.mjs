import { fileURLToPath } from "node:url";

// Historial de cambios: todas las pantallas importan "firebase/database"; se reemplaza por una
// versión que registra cada escritura (src/lib/firebaseDatabaseAuditada.js, ver lib/auditoria.js).
const DB_AUDITADA = fileURLToPath(new URL("./src/lib/firebaseDatabaseAuditada.js", import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Las firmas viven fuera de public/ (datos sensibles): se incluyen solo en la
  // función de la API que las entrega con sesión y rol (src/app/api/firmas).
  outputFileTracingIncludes: {
    "/api/firmas/[archivo]": ["./src/private/firmas/**/*"],
    // Formulario único de internación (frente) y su dorso: ver lib/server/formularioInternacion.js
    "/api/ingresos": ["./src/templates/INT-UIT-FOJA.pdf", "./src/templates/DORSO-CX.pdf"],
    "/api/cx": ["./src/templates/INT-UIT-FOJA.pdf", "./src/templates/DORSO-CX.pdf"],
    // Consulta IA: nomencladores, lista CIE-10 e instrucciones del asistente (src/lib/server/nomencladoresIA.js)
    "/api/consulta-ia": [
      "./public/archivos/pami-nomenclador.json",
      "./public/archivos/NomecladorNacional.json",
      "./public/archivos/Nomeclador_AOTER.json",
      "./public/archivos/NomecladorBioquimica.json",
      "./asistente/**/*",
    ],
  },
  webpack(config) {
    config.resolve.alias = { ...(config.resolve.alias || {}), "firebase/database$": DB_AUDITADA };
    return config;
  },
};

export default nextConfig;
