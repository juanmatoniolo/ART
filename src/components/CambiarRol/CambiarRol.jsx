"use client";

// Botón "Cambiar de rol" para usuarios con más de un panel (ej. Farmacia + Recepción + Mesa de entrada).
// Muestra el panel actual y abre una lista con los demás. No aparece si el usuario tiene un solo panel.
// - En los paneles con AppShell va en la cabecera (variante normal).
// - En los paneles con cabecera propia (Farmacia, HC, UTI, Médicos) va flotante: <CambiarRol flotante />.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Repeat, ChevronDown, Check } from "lucide-react";
import { useSession } from "@/context/SessionContext";
import { ROLES, panelsFor, roleLabel } from "@/lib/roles";
import styles from "./CambiarRol.module.css";

const primerTramo = (href) => "/" + String(href || "").split("/").filter(Boolean)[0];

/** Paneles del usuario con los roles que llevan a cada uno ("Admisión": Recepción, Mesa de entrada). */
export function panelesConRoles(roleIds = []) {
  return panelsFor(roleIds).map((p) => {
    const tramo = primerTramo(p.href);
    const roles = ROLES.filter((r) => roleIds.includes(r.id) && primerTramo(r.home) === tramo).map((r) => roleLabel(r.id));
    return { ...p, tramo, roles };
  });
}

export default function CambiarRol({ flotante = false }) {
  const { usuario } = useSession();
  const pathname = usePathname() || "";
  const [abierto, setAbierto] = useState(false);
  const caja = useRef(null);

  // Cerrar al tocar afuera, con Escape o al cambiar de pantalla
  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (e) => caja.current && !caja.current.contains(e.target) && setAbierto(false);
    const tecla = (e) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      document.removeEventListener("keydown", tecla);
    };
  }, [abierto]);

  const paneles = panelesConRoles(usuario?.roles || []);
  if (paneles.length < 2) return null;

  const tramoActual = primerTramo(pathname);
  const actual = paneles.find((p) => p.tramo === tramoActual);

  return (
    <div ref={caja} className={`${styles.caja} ${flotante ? styles.flotante : ""}`}>
      <button
        type="button"
        className={styles.boton}
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-haspopup="menu"
        title="Cambiar de rol"
        data-allow-repeat
      >
        <Repeat size={16} aria-hidden />
        <span className={styles.textos}>
          <span className={styles.etiqueta}>Cambiar de rol</span>
          <span className={styles.actual}>{actual ? actual.label : "Elegí un panel"}</span>
        </span>
        <ChevronDown size={16} aria-hidden className={abierto ? styles.girado : ""} />
      </button>

      {abierto && (
        <div className={styles.menu} role="menu">
          <span className={styles.titulo}>Entrar como</span>
          {paneles.map((p) => {
            const esActual = p === actual;
            return (
              <Link
                key={p.href}
                href={p.href}
                role="menuitem"
                className={`${styles.opcion} ${esActual ? styles.opcionActual : ""}`}
                aria-current={esActual ? "page" : undefined}
                onClick={() => setAbierto(false)}
              >
                <span className={styles.opcionTextos}>
                  <strong>{p.label}</strong>
                  {p.roles.length > 0 && <small>{p.roles.join(" · ")}</small>}
                </span>
                {esActual && <Check size={16} aria-label="Panel actual" />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
