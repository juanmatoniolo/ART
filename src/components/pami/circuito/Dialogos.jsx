"use client";
// Ventanas cortas de la ficha PAMI: activar OP, internación, nota, cerrar circuito.
import { useState } from "react";
import { notify } from "@/lib/notify";
import { singleFlight } from "@/lib/singleFlight";
import { fechaTexto, normalizarFecha, partesFecha } from "@/lib/fechas";
import FechaInput from "@/components/FechaInput/FechaInput";
import DiagnosticoInput from "@/components/Cie10/DiagnosticoInput";
import HcLookupPanel from "@/components/HcBuscador/HcLookupPanel";
import { cambiarEstadoOP, editarOP } from "@/lib/pami/op";
import { guardarInternacionPami } from "@/lib/pami/internaciones";
import { cambiarFechaCirugiaPami } from "@/lib/pami/cirugias";
import { agregarNota, cerrarCircuito, MOTIVOS_CIERRE } from "@/lib/pami/ficha";
import { codigosOP, diasOP, diasTexto, estadoOP, ESTADO_OP_VISIBLE, fechaActivacion, fechaOP, hoyISO, opsDe, textoOP } from "@/lib/pami/circuito";
import { imprimirIngreso } from "@/lib/pami/imprimir";
import Dialogo, { Campo } from "./Dialogo";
import s from "./circuito.module.css";

export const Guardar = ({ ocupado, children = "Guardar" }) => <button type="submit" className={`${s.btn} ${s.btnPrimario}`} disabled={ocupado}>{ocupado ? "Guardando…" : children}</button>;

/** Ejecuta la escritura con botón bloqueado y aviso de error; cierra la ventana si salió bien. */
export function useGuardar(clave, onCerrar) {
  const [ocupado, setOcupado] = useState(false);
  const correr = (fn, ok) => singleFlight(clave, async () => {
    setOcupado(true);
    try {
      await fn();
      if (ok) notify.success(ok);
      onCerrar();
    } catch (e) {
      console.error(e);
      notify.error("No se pudo guardar: " + e.message);
      setOcupado(false);
    }
  })();
  return [ocupado, correr];
}

export function ActivarDialogo({ dni, op, usuario, onCerrar }) {
  const corrige = estadoOP(op) === "activada";
  const [fecha, setFecha] = useState(fechaActivacion(op) || hoyISO());
  const [nro, setNro] = useState(op.nroOP || "");
  const [ocupado, correr] = useGuardar("pami-activar", onCerrar);
  const guardar = () => {
    if (!fecha || fecha > hoyISO()) return notify.warning("Revisá la fecha de activación.");
    if (fechaOP(op) && fecha < fechaOP(op)) return notify.warning(`No puede ser anterior al día de la OP (${fechaTexto(fechaOP(op))}).`);
    return correr(async () => {
      if (nro.trim() !== (op.nroOP || "")) {
        await editarOP(dni, op, { nroOP: nro, descripcion: op.descripcion, diagnostico: op.diagnostico, medicoSolicitante: op.medicoSolicitante, fechaSolicitud: op.fechaSolicitud, codigosSolicitados: codigosOP(op) }, { usuario });
      }
      await cambiarEstadoOP(dni, op.id, "aceptado", { usuario, fecha, nota: corrige ? "Fecha de activación corregida" : "Marcada activada" });
    }, corrige ? "Fecha de activación cambiada." : "OP activada.");
  };
  return (
    <Dialogo titulo={corrige ? "Cambiar fecha de activación" : "Marcar OP activada"} onCerrar={onCerrar} onSubmit={guardar} acciones={<Guardar ocupado={ocupado}>{corrige ? "Guardar" : "Marcar activada"}</Guardar>}>
      <p className={s.texto}>{textoOP(op)}. Generada el {fechaTexto(fechaOP(op))}{diasOP(op) > 0 && ` (hace ${diasTexto(diasOP(op))})`}.</p>
      <div className={s.grilla}>
        <Campo label="N° de OP"><input className={s.input} data-foco value={nro} onChange={(e) => setNro(e.target.value)} autoComplete="off" /></Campo>
        <Campo label="Día en que se activó" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} aria-label="Día en que se activó" /></Campo>
      </div>
    </Dialogo>
  );
}

export function FechaCirugiaDialogo({ dni, cirugia, usuario, onCerrar }) {
  const inicial = normalizarFecha(cirugia.fechaCirugia);
  const [fecha, setFecha] = useState(inicial);
  const [ocupado, correr] = useGuardar("pami-fecha-cx", onCerrar);
  const guardar = () => {
    if (!fecha) return notify.warning("Completá la fecha de la cirugía.");
    if (fecha === inicial) return onCerrar();
    return correr(() => cambiarFechaCirugiaPami(dni, cirugia, fecha, usuario), "Fecha de la cirugía cambiada.");
  };
  return (
    <Dialogo titulo="Cambiar fecha de la cirugía" onCerrar={onCerrar} onSubmit={guardar} sucio={fecha !== inicial} acciones={<Guardar ocupado={ocupado} />}>
      <p className={s.texto}>{cirugia.procedimiento || cirugia.diagnostico || "Cirugía"}. El formulario impreso también sale con la fecha nueva.</p>
      <Campo label="Día de la cirugía" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} aria-label="Día de la cirugía" /></Campo>
    </Dialogo>
  );
}

export function NotaDialogo({ dni, usuario, onCerrar }) {
  const [texto, setTexto] = useState("");
  const [fecha, setFecha] = useState(hoyISO());
  const [ocupado, correr] = useGuardar("pami-nota", onCerrar);
  const guardar = () => {
    if (!texto.trim() || !fecha) return notify.warning("Escribí la nota y la fecha.");
    return correr(() => agregarNota(dni, { texto: texto.trim(), fecha }, usuario), "Nota guardada.");
  };
  return (
    <Dialogo titulo="Nueva nota" onCerrar={onCerrar} onSubmit={guardar} sucio={!!texto.trim()} acciones={<Guardar ocupado={ocupado} />}>
      <div className={s.grilla}>
        <Campo label="Nota *" ancho><textarea className={s.input} rows={3} data-foco value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej: se reclamó la OP por teléfono" /></Campo>
        <Campo label="Fecha" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={fecha} onChange={setFecha} /></Campo>
      </div>
    </Dialogo>
  );
}

export function CerrarDialogo({ dni, pendientes, materiales = 0, internado, usuario, onCerrar }) {
  const [estado, setEstado] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, correr] = useGuardar("pami-cerrar", onCerrar);
  return (
    <Dialogo titulo="Cerrar circuito del paciente" onCerrar={onCerrar} onSubmit={() => { if (!estado) return notify.warning("Elegí el motivo del cierre."); correr(() => cerrarCircuito(dni, { estado, nota: nota.trim() }, usuario), "Circuito cerrado: el paciente pasó al Banco de datos."); }}
      acciones={<Guardar ocupado={ocupado}>Cerrar circuito</Guardar>}>
      {(pendientes > 0 || materiales > 0 || internado) && (
        <p className={`${s.cartel} ${s.espera}`}>
          {pendientes > 0 && `Tiene ${pendientes} OP sin activar: al cerrar deja de figurar en pendientes y en el Excel. `}
          {materiales > 0 && `Tiene ${materiales} ${materiales === 1 ? "pedido de material que no llegó completo" : "pedidos de material que no llegaron completos"}. `}
          {internado && "Tiene una internación activa: cerrar el circuito no le da el egreso."}
        </p>
      )}
      <fieldset className={s.motivos}>
        <legend>¿Por qué se cierra?</legend>
        {MOTIVOS_CIERRE.map((m, i) => (
          <label key={m.id} className={s.motivo}>
            <input type="radio" name="motivo-cierre" value={m.id} checked={estado === m.id} onChange={() => setEstado(m.id)} data-foco={i === 0 ? "" : undefined} />
            <span><b>{m.label}</b><small>{m.ayuda}</small></span>
          </label>
        ))}
      </fieldset>
      <Campo label="Comentario (opcional)"><input className={s.input} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={estado === "derivado" ? "Ej.: derivado a Hospital de Concordia" : ""} /></Campo>
      <p className={`${s.texto} ${s.separado}`}>El paciente sale de Activos y pasa al Banco de datos. No se borra nada: se sigue encontrando con el buscador y se puede reabrir.</p>
    </Dialogo>
  );
}

/** hcs = { PISO, UTI }: resultados de useHcPorDni de la ficha. abierta: internación activa ya cargada (para no duplicar). */
export function InternacionDialogo({ dni, paciente: p, hcs, hc, abierta, opId = "", usuario, onCerrar }) {
  const [inicial] = useState(() => ({ tipo: "PISO", fecha: hoyISO(), hab: "", cama: "", medico: "", diagnostico: "", opId, hcPiso: "", hcUti: "" }));
  const [f, setF] = useState(inicial);
  const set = (cambio) => setF((x) => ({ ...x, ...cambio }));
  const [ocupado, correr] = useGuardar("pami-internacion", onCerrar);
  const campoHc = f.tipo === "UTI" ? "hcUti" : "hcPiso";
  // La búsqueda por DNI puede terminar con la ventana ya abierta: se usa siempre el valor actual
  const hcActual = f[campoHc] || (f.tipo === "UTI" ? hc.uti : hc.piso) || "";

  const guardar = () => {
    if (!f.diagnostico.trim() || !f.fecha) return notify.warning("Completá la fecha y el diagnóstico.");
    return correr(async () => {
      const fe = partesFecha(f.fecha);
      const { payload } = await guardarInternacionPami({
        pacienteDni: dni, pacienteData: p, opId: f.opId || null, oncoplan: !!p.oncoplan, usuario,
        form: {
          tipoIngreso: f.tipo, camaNumero: f.hab, camaLetra: f.cama, medicoSolicitante: f.medico.trim(), diagnostico: f.diagnostico.trim(),
          diaIngreso: fe.dia, mesIngreso: fe.mes, anioIngreso: fe.anio,
          trabajadorApellido: p.apellido, trabajadorNombre: p.nombre, trabajadorDni: dni, trabajadorNacimiento: normalizarFecha(p.fechaNacimiento), trabajadorSexo: p.sexo,
          trabajadorTelefono: p.telefono, trabajadorCalle: p.domicilio, trabajadorLocalidad: p.localidad, trabajadorProvincia: p.provincia,
          OS: "PAMI", afiliadoPaciente: p.afiliado, historiaClinica: hcActual,
          familiarNombre: p.familiar?.nombre, familiarParentezco: p.familiar?.parentezco, familiarTelefono: p.familiar?.telefono,
        },
      });
      // La internación ya está guardada: si falla la impresión no hay que volver a cargarla
      await imprimirIngreso(payload).catch(() => notify.warning("Se guardó, pero no se pudo imprimir. Probá desde la línea de tiempo."));
    }, "Internación guardada.");
  };

  return (
    <Dialogo titulo="Cargar internación" onCerrar={onCerrar} onSubmit={guardar} sucio={f !== inicial} acciones={<Guardar ocupado={ocupado}>Guardar e imprimir</Guardar>}>
      {abierta && <p className={`${s.cartel} ${s.espera}`}>Ya tiene cargada una internación activa del {fechaTexto(abierta.fecha)} ({abierta.titulo}). Si es la misma, no la cargues de nuevo.</p>}
      <div className={s.grilla}>
        <Campo label="¿Dónde se interna?"><select className={s.input} data-foco value={f.tipo} onChange={(e) => set({ tipo: e.target.value })}><option value="PISO">Piso</option><option value="UTI">Terapia intensiva (UTI)</option></select></Campo>
        <Campo label="Día de ingreso *" grupo><FechaInput mostrarEdad={false} inputClassName={s.input} value={f.fecha} onChange={(fecha) => set({ fecha })} aria-label="Día de ingreso" /></Campo>
        <Campo label="Diagnóstico *" ancho grupo><DiagnosticoInput className={s.input} value={f.diagnostico} onChange={(diagnostico) => set({ diagnostico })} /></Campo>
        <Campo label="Médico"><input className={s.input} value={f.medico} onChange={(e) => set({ medico: e.target.value })} /></Campo>
        <Campo label="Habitación y cama" grupo>
          <span className={s.par}>
            <input className={s.input} inputMode="numeric" aria-label="Habitación" placeholder="N°" value={f.hab} onChange={(e) => set({ hab: e.target.value })} />
            {f.tipo === "PISO" && <input className={s.input} aria-label="Cama" placeholder="A" maxLength={2} value={f.cama} onChange={(e) => set({ cama: e.target.value })} />}
          </span>
        </Campo>
        <Campo label="OP (podés pedirla después)" ancho>
          <select className={s.input} value={f.opId} onChange={(e) => set({ opId: e.target.value })}>
            <option value="">Sin OP todavía</option>
            {opsDe(p).map((o) => <option key={o.id} value={o.id}>OP {o.nroOP || "sin N°"} · {textoOP(o)} · {ESTADO_OP_VISIBLE[estadoOP(o)].label}</option>)}
          </select>
        </Campo>
        <div className={s.ancho}>
          <HcLookupPanel key={f.tipo} tipo={f.tipo} hcLookup={hcs[f.tipo].hcLookup} hcActual={hcActual} creatingHc={hcs[f.tipo].creando}
            onAplicarHC={(m) => set({ [campoHc]: m.historia_clinica })}
            onCrearHC={async () => {
              try {
                const n = await hcs[f.tipo].crear({ apellido: p.apellido, nombre: p.nombre, usuario });
                if (n) set({ [campoHc]: String(n) });
              } catch (e) { notify.error("No se pudo crear la HC: " + e.message); }
            }} />
        </div>
      </div>
    </Dialogo>
  );
}
