// Presupuesto PAMI compacto: ocupa media hoja A4 (se imprimen 2 por hoja).
// Datos que no pueden faltar: apellido y nombre, DNI, N° de afiliado, prácticas con quienes
// participan y el total de medicación y descartables.
import { formatCurrency } from "@/app/farmacia/utils/farmacia";
import s from "./PresupuestoCompacto.module.css";

const miles = (v) => {
    const d = String(v || "").replace(/\D/g, "");
    return d.length <= 8 ? d.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : d;
};

const lista = (v) => (Array.isArray(v) ? v : Object.values(v || {}));
const num = (v) => Number(v) || 0;

const fechaTexto = (ms) =>
    new Date(ms || Date.now()).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" });

/** Quienes participan de una práctica, solo los que están cargados. */
function participantes(c) {
    if (c.esCX) {
        return [
            ["Cirujano", c.cirujano],
            ["1er ayudante", c.ayudante1],
            ["2do ayudante", c.ayudante2],
            ["Anestesista", c.anestesista],
        ].filter(([, v]) => String(v || "").trim());
    }
    return c.medico ? [["Médico", c.medico]] : [];
}

/**
 * presupuesto: { nombre, dni, afiliado, codigos, items, total, oncoplan, fechaMs }
 */
export function PresupuestoCompacto({ presupuesto }) {
    const { nombre, dni, afiliado, oncoplan, fechaMs } = presupuesto;
    const codigos = lista(presupuesto.codigos);
    const items = lista(presupuesto.items);

    const totalMed = items.reduce((a, it) => a + num(it.precio) * num(it.cantidad), 0);
    const unidades = items.reduce((a, it) => a + num(it.cantidad), 0);
    const totalCod = codigos.reduce((a, c) => a + num(c.monto) * (num(c.cantidad) || 1), 0);
    const total = presupuesto.total != null && num(presupuesto.total) > 0 ? num(presupuesto.total) : totalMed + totalCod;

    return (
        <article className={s.presupuesto}>
            <header className={s.cabecera}>
                <div className={s.clinica}>
                    <strong>Clínica de la Unión S.A.</strong>
                    <span>Presupuesto PAMI</span>
                </div>
                <div className={s.cabeceraDerecha}>
                    {oncoplan && <span className={s.onco}>ONCOPLAN</span>}
                    <span>Fecha: {fechaTexto(fechaMs)}</span>
                </div>
            </header>

            <div className={s.paciente}>
                <div className={s.dato + " " + s.datoNombre}>
                    <span>Apellido y nombre</span>
                    <strong>{nombre || "—"}</strong>
                </div>
                <div className={s.dato}>
                    <span>DNI</span>
                    <strong>{miles(dni) || "—"}</strong>
                </div>
                <div className={s.dato}>
                    <span>N° de afiliado</span>
                    <strong>{afiliado || "—"}</strong>
                </div>
            </div>

            {codigos.length > 0 && (
                <section className={s.seccion}>
                    <h3>Prácticas realizadas</h3>
                    <ul className={s.practicas}>
                        {codigos.map((c, i) => {
                            const cant = num(c.cantidad) || 1;
                            const subtotal = num(c.monto) * cant;
                            const quienes = participantes(c);
                            return (
                                <li key={c.id ?? `c-${i}`} className={s.practica}>
                                    <div className={s.practicaFila}>
                                        <span className={s.codigo}>{c.codigo || "—"}</span>
                                        <span className={s.descripcion}>
                                            {cant > 1 && <b>{cant} x </b>}
                                            {c.descripcion || "Sin descripción"}
                                        </span>
                                        <span className={s.importe}>{subtotal > 0 ? formatCurrency(subtotal) : "—"}</span>
                                    </div>
                                    {quienes.length > 0 && (
                                        <div className={s.equipo}>
                                            {quienes.map(([rol, quien]) => (
                                                <span key={rol}><em>{rol}:</em> {quien}</span>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}

            {items.length > 0 && (
                <section className={s.seccion}>
                    <div className={s.medicacion}>
                        <div>
                            <strong>Medicación y descartables</strong>
                            <span>
                                {items.length} {items.length === 1 ? "producto" : "productos"}, {unidades}{" "}
                                {unidades === 1 ? "unidad" : "unidades"}
                            </span>
                        </div>
                        <span className={s.importe}>{formatCurrency(totalMed)}</span>
                    </div>
                </section>
            )}

            <footer className={s.total}>
                <span>TOTAL DEL PRESUPUESTO</span>
                <strong>{formatCurrency(total)}</strong>
            </footer>
        </article>
    );
}

/** Varios presupuestos compactos, 2 por hoja A4. */
export default function PresupuestosCompactos({ ref, presupuestos = [] }) {
    const hojas = [];
    for (let i = 0; i < presupuestos.length; i += 2) hojas.push(presupuestos.slice(i, i + 2));
    return (
        <div ref={ref} className={s.documento}>
            {hojas.map((par, i) => (
                <div key={i} className={s.hoja}>
                    {par.map((p, j) => (
                        <div key={p.key || j} className={s.mitad}>
                            <PresupuestoCompacto presupuesto={p} />
                        </div>
                    ))}
                </div>
            ))}
        </div>
    );
}

/** Página para useReactToPrint: A4 con márgenes chicos. */
export const PAGE_STYLE_COMPACTO =
    "@page { size: A4 portrait; margin: 8mm; } @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }";
