// lib/pami/pacientes.js
// Estado del paciente + Oncoplan. Podés mergearlo con `lib/pami.js` o importarlo aparte.
import { db } from "@/lib/firebase";
import { ref, update } from "firebase/database";
import { dniCanon } from "@/lib/dni";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";

const PATH = "PAMI/pacientes";

// Misma clave que lib/pami.js (DNI canónico, ver lib/dni.js)
const dniKeyLocal = (raw) => dniCanon(raw);

export const ESTADOS_PACIENTE = [
	{
		id: "activo",
		label: "Activo",
		color: "#2f6f4e",
		bg: "rgba(47,111,78,.14)",
		icon: "●",
	},
	{
		id: "alta",
		label: "Egreso",
		color: "#2563eb",
		bg: "rgba(37,99,235,.14)",
		icon: "▲",
	},
	{
		id: "cerrado",
		label: "Circuito cerrado",
		color: "#6b7280",
		bg: "rgba(107,114,128,.14)",
		icon: "■",
	},
	{
		id: "derivado",
		label: "Derivación",
		color: "#6b7280",
		bg: "rgba(107,114,128,.14)",
		icon: "➜",
	},
	{
		id: "fallecido",
		label: "Óbito",
		color: "#6b7280",
		bg: "rgba(107,114,128,.14)",
		icon: "✕",
	},
];

export const estadoDef = (id) =>
	ESTADOS_PACIENTE.find((e) => e.id === id) || ESTADOS_PACIENTE[0];

export async function cambiarEstadoPaciente(
	dni,
	nuevoEstado,
	{ usuario = "sistema", nota = "" } = {},
) {
	const key = dniKeyLocal(dni);
	await update(ref(db, `${PATH}/${key}`), {
		estado: nuevoEstado,
		estadoCambiado: {
			estado: nuevoEstado,
			fecha: Date.now(),
			por: usuario,
			nota,
		},
		updatedAt: Date.now(),
		modifiedBy: usuario,
	});
	sincronizarPacienteCoberturaSilencioso("PAMI", key);
}

export async function setOncoplanPaciente(
	dni,
	oncoplan,
	{ usuario = "sistema" } = {},
) {
	const key = dniKeyLocal(dni);
	await update(ref(db, `${PATH}/${key}`), {
		oncoplan: !!oncoplan,
		oncoplanConfirmado: oncoplan
			? { por: usuario, fecha: Date.now() }
			: null,
		updatedAt: Date.now(),
		modifiedBy: usuario,
	});
	sincronizarPacienteCoberturaSilencioso("PAMI", key);
}

/** PAMI respondió que el paciente quedó habilitado en ONCOPLAN. */
export async function habilitarOncoplan(dni, { usuario = "sistema" } = {}) {
	const key = dniKeyLocal(dni);
	await update(ref(db, `${PATH}/${key}`), {
		oncoplanEstado: "habilitado",
		updatedAt: Date.now(),
		modifiedBy: usuario,
	});
	sincronizarPacienteCoberturaSilencioso("PAMI", key);
}

export function puedeGenerarEventos(paciente) {
	return paciente?.estado !== "fallecido";
}
