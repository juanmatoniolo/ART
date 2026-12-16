// Última actividad del usuario (cierre de sesión por inactividad, ver components/InactividadGuard).
// En localStorage para que todas las pestañas compartan el mismo reloj.
export const ULTIMA_ACTIVIDAD = "cu_ultima_actividad";

export function marcarActividad(ms = Date.now()) {
  try {
    localStorage.setItem(ULTIMA_ACTIVIDAD, String(ms));
  } catch {
    // modo privado o almacenamiento lleno: el cierre por inactividad queda solo en memoria
  }
}
