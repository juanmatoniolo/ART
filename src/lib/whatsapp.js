// Enlaces de WhatsApp para teléfonos argentinos cargados de cualquier forma
// ("345 4111111", "0345-15-4111111", "+54 9 345 4111111").

/** Número internacional para wa.me (54 9 + característica + número), o "" si no alcanza. */
export function numeroWhatsApp(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) d = d.slice(2);
  if (d.startsWith("9")) d = d.slice(1);
  d = d.replace(/^0+/, "");
  // "15" después de la característica (2 a 4 dígitos) en números de 12 dígitos: 345 15 4111111
  if (d.length === 12) {
    for (const n of [2, 3, 4]) {
      if (d.slice(n, n + 2) === "15") { d = d.slice(0, n) + d.slice(n + 2); break; }
    }
  }
  if (d.length < 10) return ""; // sin característica no se puede armar
  return `549${d}`;
}

/** Enlace que abre el chat (en el celular la app; en la PC WhatsApp Web o de escritorio). */
export function linkWhatsApp(raw, texto = "") {
  const n = numeroWhatsApp(raw);
  if (!n) return "";
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}
