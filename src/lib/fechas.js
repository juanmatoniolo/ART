// Fechas de la app: un solo formato para cargar (DD / MM / AAAA), uno para guardar (AAAA-MM-DD)
// y uno para mostrar (DD/MM/AAAA). Lee cualquier formato que haya en la base:
//   "1950-03-15", "15/03/1950", "15-03-50", "15.3.1950", { dia, mes, anio }, Date o milisegundos.
// Lo usan FechaInput (components/FechaInput) y todos los cálculos de edad.

const pad2 = (n) => String(n).padStart(2, "0");

/** Año de 2 dígitos -> 4: si queda en el futuro es del siglo pasado (50 -> 1950, 05 -> 2005). */
export function anioCompleto(a, hoy = new Date()) {
  const s = String(a ?? "").replace(/\D/g, "");
  if (s.length === 4) return Number(s);
  if (s.length !== 2) return NaN;
  const yy = Number(s);
  const actual = hoy.getFullYear() % 100;
  return yy > actual ? 1900 + yy : 2000 + yy;
}

/** ¿Existe ese día? (31/02 no). */
export function fechaValida(dia, mes, anio) {
  const d = Number(dia), m = Number(mes), a = Number(anio);
  if (!d || !m || !a || m < 1 || m > 12 || d < 1 || d > 31 || a < 1900 || a > 2100) return false;
  const f = new Date(a, m - 1, d);
  return f.getFullYear() === a && f.getMonth() === m - 1 && f.getDate() === d;
}

/** AAAA-MM-DD a partir de día, mes y año (año de 2 o 4 dígitos). "" si no es una fecha válida. */
export function isoDesdePartes(dia, mes, anio) {
  const a = anioCompleto(anio);
  if (!fechaValida(dia, mes, a)) return "";
  return `${a}-${pad2(Number(mes))}-${pad2(Number(dia))}`;
}

/** Cualquier formato -> "AAAA-MM-DD" (o "" si no se reconoce). */
export function normalizarFecha(v) {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof Date || typeof v === "number") {
    const f = new Date(v);
    return Number.isNaN(f.getTime()) ? "" : `${f.getFullYear()}-${pad2(f.getMonth() + 1)}-${pad2(f.getDate())}`;
  }
  if (typeof v === "object") return isoDesdePartes(v.dia ?? v.d, v.mes ?? v.m, v.anio ?? v.año ?? v.a);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); // AAAA-MM-DD (también con hora detrás)
  if (m) return isoDesdePartes(m[3], m[2], m[1]);
  m = s.match(/^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{2}|\d{4})$/); // DD/MM/AAAA o DD/MM/AA
  if (m) return isoDesdePartes(m[1], m[2], m[3]);
  m = s.match(/^(\d{2})(\d{2})(\d{4})$/); // DDMMAAAA
  if (m) return isoDesdePartes(m[1], m[2], m[3]);
  return "";
}

/** { dia, mes, anio } (texto, con ceros) desde cualquier formato. Vacíos si no se reconoce. */
export function partesFecha(v) {
  const iso = normalizarFecha(v);
  if (!iso) return { dia: "", mes: "", anio: "" };
  const [anio, mes, dia] = iso.split("-");
  return { dia, mes, anio };
}

/** "DD/MM/AAAA" para mostrar. Si no se reconoce, devuelve el texto como vino. */
export function fechaTexto(v) {
  const iso = normalizarFecha(v);
  if (!iso) return v ? String(v) : "";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

/** Edad en años cumplidos (texto, como la usan los formularios) o "" si no se puede calcular. */
export function calcularEdad(nacimiento, hoy = new Date()) {
  const iso = normalizarFecha(nacimiento);
  if (!iso) return "";
  const [a, m, d] = iso.split("-").map(Number);
  let edad = hoy.getFullYear() - a;
  if (hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) edad--;
  return edad >= 0 && edad < 130 ? String(edad) : "";
}

/** "74 años" / "1 año" / "" */
export function edadTexto(nacimiento) {
  const e = calcularEdad(nacimiento);
  if (e === "") return "";
  return `${e} ${e === "1" ? "año" : "años"}`;
}
