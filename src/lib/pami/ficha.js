// Escrituras de la ficha PAMI: notas, cierre y reapertura del circuito, y vínculos OP <-> cirugía / internación.
import { db } from "@/lib/firebase";
import { ref, push, update, get } from "firebase/database";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";
import { circuitoCerrado, motivoCierre, MOTIVOS_CIERRE } from "./circuito";

const PATH = "PAMI/pacientes";
const sincronizar = (key) => sincronizarPacienteCoberturaSilencioso("PAMI", key);

export async function agregarNota(key, { texto, fecha }, usuario = "sistema") {
  const id = push(ref(db, `${PATH}/${key}/notas`)).key;
  await update(ref(db, `${PATH}/${key}`), { [`notas/${id}`]: { texto, fecha, at: Date.now(), por: usuario }, updatedAt: Date.now() });
  sincronizar(key);
}

async function cambiarCircuito(key, estado, registro, usuario) {
  const id = push(ref(db, `${PATH}/${key}/circuito`)).key;
  const at = Date.now();
  await update(ref(db, `${PATH}/${key}`), {
    estado,
    estadoCambiado: { estado, fecha: at, por: usuario, nota: registro.nota || "" },
    [`circuito/${id}`]: { ...registro, at, por: usuario },
    updatedAt: at,
    modifiedBy: usuario,
  });
  sincronizar(key);
}

export { MOTIVOS_CIERRE };

export const cerrarCircuito = (key, { estado = "alta", nota = "" }, usuario = "sistema") => {
  if (!MOTIVOS_CIERRE.some((m) => m.id === estado)) throw new Error("Elegí el motivo del cierre.");
  return cambiarCircuito(key, estado, { tipo: "cierre", motivo: motivoCierre({ estado }), nota }, usuario);
};

export const reabrirCircuito = (key, { nota = "" } = {}, usuario = "sistema") =>
  cambiarCircuito(key, "activo", { tipo: "reapertura", nota }, usuario);

/** Si se carga algo nuevo a un paciente con el circuito cerrado, vuelve a estar activo. */
export async function reabrirSiCerrado(key, motivo, usuario = "sistema") {
  const snap = await get(ref(db, `${PATH}/${key}/estado`));
  if (circuitoCerrado({ estado: snap.val() })) await reabrirCircuito(key, { nota: motivo }, usuario);
}

// Qué campo de la OP apunta a cada cosa, y dónde se guarda el opId del otro lado
const VINCULO = {
  cx: { campo: "cirugiaId", ruta: (key, id) => `${PATH}/${key}/cirugias/${id}/opId` },
  int: { campo: "internacionId", ruta: (key, id) => `${PATH}/${key}/internaciones/${id}/opId` },
  ing: { campo: "ingresosId", ruta: (key, id) => `ingresos-pacientes/${id}/opId` },
};

/** Vincula una OP con un evento de la línea de tiempo ("cx:ID", "int:ID" o "ing:ID"). */
export async function vincularOP(key, opId, evento, usuario = "sistema") {
  const [tipo, id] = String(evento || "").split(":");
  const v = VINCULO[tipo];
  if (!v || !id) return;
  const base = `${PATH}/${key}/ops/${opId}`;
  await update(ref(db), {
    [`${base}/${v.campo}`]: id,
    [`${base}/updatedAt`]: Date.now(),
    [`${base}/updatedBy`]: usuario,
    [v.ruta(key, id)]: opId,
  });
  sincronizar(key);
}
