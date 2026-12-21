// Texto seguro para las fuentes estándar de pdf-lib (Helvetica, codificación WinAnsi).
// Cualquier carácter fuera de WinAnsi (→, ≥, μ, tabulación, \r, emojis...) hace fallar todo el PDF
// con "WinAnsi cannot encode". Se reemplazan los símbolos comunes y se quita lo que no se puede escribir.

const REEMPLAZOS = {
  "\t": " ", "\r": "", "\u00a0": " ", "\u2007": " ", "\u202f": " ", "\u200b": "", "\u200c": "", "\u200d": "", "\ufeff": "",
  "→": "->", "←": "<-", "↑": "^", "↓": "v", "⇒": "=>", "↔": "<->",
  "≥": ">=", "≤": "<=", "≠": "!=", "≈": "~", "∼": "~", "−": "-", "‐": "-", "‑": "-", "‒": "-", "―": "-",
  "μ": "u", "Μ": "U", "α": "alfa", "β": "beta", "γ": "gamma", "δ": "delta", "Δ": "delta", "∅": "diam.",
  "✓": "si", "✔": "si", "✗": "x", "✘": "x", "●": "•", "○": "o", "▪": "•", "■": "•", "□": "-", "◦": "o", "": "•", "": "-",
  "′": "'", "″": "\"", "⁰": "0", "¹": "1", "²": "2", "³": "3",
};

// Caracteres de WinAnsi (CP1252) fuera de Latin-1
const EXTRA_WINANSI = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

const esWinAnsi = (ch) => {
  const c = ch.codePointAt(0);
  if (c === 10) return true; // salto de línea: lo maneja quien dibuja
  if (c >= 0x20 && c <= 0x7e) return true;
  if (c >= 0xa0 && c <= 0xff) return true;
  return EXTRA_WINANSI.has(ch);
};

/** Devuelve el texto sin caracteres que rompan el PDF. multilinea=false cambia los saltos por espacios. */
export function textoPdf(valor, { multilinea = true } = {}) {
  if (valor == null) return "";
  let s = String(valor).normalize("NFC");
  let out = "";
  for (const ch of s) {
    const r = REEMPLAZOS[ch];
    const v = r !== undefined ? r : ch;
    for (const c of v) if (esWinAnsi(c)) out += c;
  }
  if (!multilinea) out = out.replace(/\n+/g, " ");
  return out;
}
