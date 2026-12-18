"use client";

// Partes del modal de una cama ocupada (Habitaciones): HC, traslado y egreso.
// Pedido del usuario (2026-12-18): que cambiar la HC no sea un clic, que el traslado sea más claro
// y que el egreso quede abajo de todo, separado, para evitar errores.
import { useState } from "react";
import { ArrowRight, FileText, LogOut, ShieldAlert } from "lucide-react";
import { verificarHC } from "@/lib/hcValida";
import s from "./admision.module.css";

/* ---------------- Historia clínica ---------------- */

const AVISOS = {
  ok: { tono: "ok", texto: "La HC está a nombre de este paciente." },
  sinDni: { tono: "aviso", texto: "La HC existe pero no tiene DNI cargado: no se puede confirmar que sea de este paciente." },
  noExiste: { tono: "aviso", texto: "Ese número no está en el registro de historias clínicas. Usalo solo si es una HC vieja en papel." },
  error: { tono: "aviso", texto: "No se pudo verificar el número (sin conexión o sin permiso)." },
};

/**
 * Muestra la HC como dato fijo. Cambiarla exige abrir "Corregir", escribir el número,
 * verificarlo contra el registro de HC, indicar el motivo y confirmar.
 * Una HC de otro paciente no se puede asignar.
 */
export function HcCama({ paciente: p, tipo, onGuardar }) {
  const actual = String(p?.hc || "").trim();
  const [abierto, setAbierto] = useState(false);
  const [numero, setNumero] = useState("");
  const [motivo, setMotivo] = useState("");
  const [chequeo, setChequeo] = useState(null); // { numero, estado, nombre }
  const [verificando, setVerificando] = useState(false);
  const [aceptoAviso, setAceptoAviso] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const limpio = numero.trim();
  const verificado = chequeo && chequeo.numero === limpio ? chequeo : null;
  const mismo = !!actual && limpio === actual;
  const bloqueado = verificado?.estado === "otro";
  const conAviso = verificado && !["ok", "otro"].includes(verificado.estado);
  const pideMotivo = !!actual;
  const listo = verificado && !bloqueado && !mismo && (!conAviso || aceptoAviso) && (!pideMotivo || motivo.trim().length >= 4);

  const cerrar = () => {
    setAbierto(false);
    setNumero("");
    setMotivo("");
    setChequeo(null);
    setAceptoAviso(false);
  };

  const verificar = async () => {
    if (!limpio || mismo) return;
    setVerificando(true);
    const r = await verificarHC(limpio, p?.dni || p?.documento, tipo);
    setChequeo({ numero: limpio, ...r });
    setAceptoAviso(false);
    setVerificando(false);
  };

  const guardar = async () => {
    if (!listo) return;
    const texto = actual
      ? `¿Cambiar la HC de ${p?.nombre || "el paciente"} de N° ${actual} a N° ${limpio}?\n\nMotivo: ${motivo.trim()}`
      : `¿Asignar la HC N° ${limpio} a ${p?.nombre || "el paciente"}?`;
    if (!window.confirm(texto)) return;
    setGuardando(true);
    const ok = await onGuardar({ hc: limpio, anterior: actual, motivo: motivo.trim() });
    setGuardando(false);
    if (ok) cerrar();
  };

  return (
    <div className={`${s.hcBox} ${abierto ? s.hcBoxAbierto : ""}`}>
      <div className={s.hcFila}>
        <FileText size={16} aria-hidden className={s.hcIcono} />
        <div className={s.hcDato}>
          <span className={s.hcEtiqueta}>HC {tipo === "UTI" ? "UTI" : "piso"}</span>
          <span className={actual ? s.hcNumero : s.hcFalta}>{actual ? `N° ${actual}` : "Sin HC asignada"}</span>
        </div>
        {!abierto && (
          <button type="button" className={`${s.btn} ${s.btnMini}`} onClick={() => setAbierto(true)} title={actual ? "Corregir la HC (pide verificar y motivo)" : undefined}>
            {actual ? "Corregir" : "Asignar"}
          </button>
        )}
      </div>

      {abierto && (
        <div className={s.hcPanel}>
          {actual && (
            <p className={s.hcAdvertencia}>
              <ShieldAlert size={16} aria-hidden /> La HC es fija del paciente. Cambiala solo si la cargada es un error: el cambio queda en Movimientos con tu nombre y el motivo.
            </p>
          )}
          <label className={s.campo}>
            <span>{actual ? "Número correcto de HC" : "Número de HC"}</span>
            <span className={s.campoFila}>
              <input className={s.input} inputMode="numeric" autoComplete="off" value={numero}
                onChange={(ev) => setNumero(ev.target.value)}
                onKeyDown={(ev) => ev.key === "Enter" && (ev.preventDefault(), verificar())}
                aria-invalid={bloqueado || mismo || undefined} />
              <button type="button" className={s.btn} onClick={verificar} disabled={!limpio || mismo || verificando}>
                {verificando ? "Verificando…" : "Verificar"}
              </button>
            </span>
          </label>
          {mismo && <p className={`${s.hcAviso} ${s.hcAvisoMal}`}>Es el mismo número que ya tiene.</p>}
          {bloqueado && (
            <p className={`${s.hcAviso} ${s.hcAvisoMal}`} role="alert">
              La HC N° {verificado.numero} es de otro paciente{verificado.nombre ? ` (${verificado.nombre})` : ""}. No se puede asignar.
            </p>
          )}
          {verificado && AVISOS[verificado.estado] && (
            <p className={`${s.hcAviso} ${AVISOS[verificado.estado].tono === "ok" ? s.hcAvisoOk : s.hcAvisoAtento}`} role="status">
              {AVISOS[verificado.estado].texto}
            </p>
          )}
          {conAviso && (
            <label className={s.check}>
              <input type="checkbox" checked={aceptoAviso} onChange={(ev) => setAceptoAviso(ev.target.checked)} />
              Revisé el número y es correcto
            </label>
          )}
          {pideMotivo && (
            <label className={s.campo}>
              <span>Motivo del cambio</span>
              <input className={s.input} value={motivo} placeholder="Ej.: se cargó la HC de UTI en lugar de la de piso" onChange={(ev) => setMotivo(ev.target.value)} />
            </label>
          )}
          <div className={s.accionesFin}>
            <button type="button" className={s.btn} onClick={cerrar}>Cancelar</button>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={guardar} disabled={!listo || guardando}>
              {guardando ? "Guardando…" : actual ? "Cambiar HC" : "Asignar HC"}
            </button>
          </div>
          {!verificado && limpio && !mismo && <p className={s.muted}>Tocá &quot;Verificar&quot; antes de guardar.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------------- Traslado ---------------- */

/**
 * Paso 1: tocar "Trasladar a otra cama". Paso 2: elegir la cama (botones agrupados por sector).
 * Paso 3: ver "desde -> hacia" y confirmar.
 */
export function TrasladoCama({ grupos, origen, onTrasladar }) {
  const [abierto, setAbierto] = useState(false);
  const [destino, setDestino] = useState("");
  const [enviando, setEnviando] = useState(false);
  const todas = grupos.flatMap((g) => g.camas);
  const elegida = todas.find((d) => d.id === destino);

  if (!todas.length) {
    return (
      <div className={s.section}>
        <h3 className={s.sectionTitle}>Traslado</h3>
        <p className={s.muted}>No hay camas libres o reservadas para trasladar.</p>
      </div>
    );
  }

  const confirmar = async () => {
    if (!elegida) return;
    setEnviando(true);
    await onTrasladar(elegida);
    setEnviando(false);
  };

  return (
    <div className={s.section}>
      <h3 className={s.sectionTitle}>Traslado</h3>
      {!abierto ? (
        <button type="button" className={`${s.btn} ${s.btnBloque}`} onClick={() => setAbierto(true)}>
          <ArrowRight size={16} aria-hidden /> Trasladar a otra cama
        </button>
      ) : (
        <div className={s.trasladoPanel}>
          <fieldset className={s.destinos}>
            <legend className={s.destinosTitulo}>1. Elegí la cama de destino</legend>
            {grupos.map((g) => (
              <div key={g.label} className={s.destinoGrupo}>
                <span className={s.destinoGrupoNombre}>{g.label}</span>
                <div className={s.destinoGrilla}>
                  {[...g.camas].sort((a, b) => a.corto.localeCompare(b.corto, "es", { numeric: true })).map((d) => (
                    <label key={d.id} className={`${s.destino} ${destino === d.id ? s.destinoOn : ""} ${g.tipo === "UTI" ? s.destinoUti : ""}`}>
                      <input type="radio" name="destino-traslado" value={d.id} checked={destino === d.id} onChange={() => setDestino(d.id)} />
                      {d.corto}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </fieldset>

          <div className={s.trasladoResumen} aria-live="polite">
            <span className={s.destinosTitulo}>2. Revisá y confirmá</span>
            <div className={s.trasladoRuta}>
              <span className={s.trasladoCama}>{origen}</span>
              <ArrowRight size={18} aria-hidden className={s.trasladoFlecha} />
              <span className={`${s.trasladoCama} ${elegida ? s.trasladoCamaOn : ""}`}>{elegida ? elegida.label.replace(" (reservada)", "") : "Sin elegir"}</span>
            </div>
            {elegida && <span className={s.muted}>La cama actual queda &quot;En limpieza&quot; y el ingreso pasa a la cama nueva.{elegida.label.includes("(reservada)") ? " La cama elegida estaba reservada." : ""}</span>}
          </div>

          <div className={s.accionesFin}>
            <button type="button" className={s.btn} onClick={() => { setAbierto(false); setDestino(""); }}>Cancelar</button>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={confirmar} disabled={!elegida || enviando}>
              {enviando ? "Trasladando…" : "Confirmar traslado"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Egreso ---------------- */

/** Zona aparte, al final del modal. */
export function EgresoCama({ nombre, onEgreso }) {
  return (
    <div className={s.zonaEgreso}>
      <div>
        <h3 className={s.sectionTitle}>Egreso</h3>
        <p className={s.muted}>Cierra el ingreso de {nombre || "el paciente"} y deja la cama &quot;En limpieza&quot;. Para pasarlo a otra cama usá Traslado.</p>
      </div>
      <button type="button" className={`${s.btn} ${s.btnDanger}`} onClick={onEgreso}>
        <LogOut size={16} aria-hidden /> Dar egreso
      </button>
    </div>
  );
}
