"use client";
import { formatCurrency } from "@/app/farmacia/utils/farmacia";
import OncoplanBadge from "./OncoplanBadge";
import styles from "./presupuesto.module.css";
import c from "./BorradoresList.module.css";

const LOGO_PAMI = "/img-art/PAMI.png";

const miles = (v) => {
    const d = String(v || "").replace(/\D/g, "");
    return d.length <= 8 ? d.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : d;
};

const fmtFechaHora = (ms) => {
    if (!ms) return "—";
    const d = new Date(ms);
    return `${d.toLocaleDateString("es-AR")} ${d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}`;
};

// OP / Internación / Cirugía a la que está atado el presupuesto
function contextoDe(b) {
    const parts = [];
    if (b.opId) parts.push("OP");
    if (b.internacionId) parts.push("Internación");
    if (b.cirugiaId) parts.push("Cirugía");
    return parts.join(" · ");
}

export default function BorradoresList({
    borradores,
    onAbrir,
    onEliminar,
    showPaciente = true,
    emptyText = "Todavía no hay borradores guardados.",
    seleccion = null, // Set de claves (`${dni}-${id}`); si viene, cada fila tiene una tilde
    onToggle,
}) {
    if (!borradores.length) {
        return <div className={styles.empty}>{emptyText}</div>;
    }
    // Mismo diseño que las tarjetas de borradores de Facturación ART (2026-12-26)
    return (
        <ul className={c.grid}>
            {borradores.map((b) => {
                const clave = `${b.pacienteDni || "paciente"}-${b.id}`;
                const idCheck = `presu-sel-${clave}`;
                const Nombre = seleccion ? "label" : "div";
                const nombre = showPaciente ? (b.pacienteNombre || `DNI ${b.pacienteDni}`) : `Borrador ${b.id.slice(-6)}`;
                const contexto = contextoDe(b);
                return (
                    <li key={clave}>
                        <article className={c.card}>
                            <div className={c.cardTop}>
                                {seleccion && (
                                    <input
                                        id={idCheck}
                                        type="checkbox"
                                        className={c.check}
                                        checked={seleccion.has(`${b.pacienteDni}-${b.id}`)}
                                        onChange={() => onToggle?.(b)}
                                        aria-label={`Seleccionar el presupuesto de ${nombre}`}
                                    />
                                )}
                                <span className={c.badge}>📝 BORRADOR</span>
                                <span className={c.date}>📅 {fmtFechaHora(b.fechaMs)}</span>
                                <span className={c.total}>{formatCurrency(b.total || 0)}</span>
                            </div>

                            <div className={c.nameRow}>
                                <Nombre className={c.name} {...(seleccion ? { htmlFor: idCheck } : {})}>{nombre}</Nombre>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={LOGO_PAMI} alt="PAMI" className={c.logo} />
                            </div>

                            <div className={c.pills}>
                                {showPaciente && <span className={c.pill}>DNI: {miles(b.pacienteDni) || "—"}</span>}
                                {showPaciente && <span className={c.pill}>Afiliado: {b.pacienteAfiliado || "—"}</span>}
                                <span className={c.pill}>{b.itemsCount || 0} {b.itemsCount === 1 ? "ítem" : "ítems"}</span>
                                {b.codigosCount > 0 && (
                                    <span className={c.pill}>{b.codigosCount} {b.codigosCount === 1 ? "código" : "códigos"}</span>
                                )}
                                {contexto && <span className={`${c.pill} ${c.pillContexto}`}>{contexto}</span>}
                                {b.oncoplan && <OncoplanBadge small />}
                            </div>

                            <div className={c.cardMain}>
                                <button
                                    type="button"
                                    className={c.btnPrimary}
                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAbrir(b); }}
                                >
                                    ▶ Abrir
                                </button>
                            </div>

                            {onEliminar && (
                            <div className={c.cardSec}>
                                <button
                                    type="button"
                                    className={`${c.btnSec} ${c.btnSecDanger}`}
                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEliminar(b); }}
                                    aria-label={`Eliminar el presupuesto de ${b.pacienteNombre || b.pacienteDni}`}
                                >
                                    🗑️ Eliminar
                                </button>
                            </div>
                            )}
                        </article>
                    </li>
                );
            })}
        </ul>
    );
}
