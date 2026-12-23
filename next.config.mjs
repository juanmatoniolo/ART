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
    "/api/fojaqx/pdf": ["./src/templates/FOJAQX.pdf"],
    // Nomencladores y CIE-10 que lee Consulta IA (lib/server/consultaIA/nomencladores.js)
    // y los procedimientos del sector PAMI (lib/server/consultaIA/procedimientos-pami.md) y las normas de facturación (normas-facturacion.md)
    "/api/consulta-ia": ["./public/archivos/*.json", "./src/lib/server/consultaIA/procedimientos-pami.md", "./src/lib/server/consultaIA/normas-facturacion.md"],
  },
  webpack(config) {
    config.resolve.alias = { ...(config.resolve.alias || {}), "firebase/database$": DB_AUDITADA };
    return config;
  },
};

export default nextConfig;
