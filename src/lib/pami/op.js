// lib/pami/op.js
import { db } from "@/lib/firebase";
import { ref, get, push, set, update } from "firebase/database";
import { sincronizarPacienteCoberturaSilencioso } from "@/lib/personas";
import { normalizarFecha } from "@/lib/fechas";
import { reabrirSiCerrado } from "./ficha";

const PATH = "PAMI/pacientes";

export const ESTADOS_OP = [
	{ id: "solicitado", label: "Pendiente (falta N°)", color: "#f59e0b" },
	{ id: "cargado", label: "Pendiente de activación", color: "#f59e0b" },
	// "Adjuntar FOJA" en PAMI: se puede operar (30 días) y se activa con la foja subida (2026-12-23)
	{ id: "preactivado", label: "Preactivada", color: "#2563eb" },
	{ id: "aceptado", label: "Activada", color: "#2f6f4e" },
	{ id: "rechazado", label: "Rechazada", color: "#c0392b" },
	{ id: "pasado", label: "Pasado", color: "#2563eb" },
	{ id: "culminado", label: "Culminado", color: "#111827" },
];

export const TIPOS_EVENTO = [
	{ id: "internacion", label: "Internación" },
	{ id: "cirugia", label: "Cirugía" },
];

export async function crearOP(
	pacienteKey,
	{ dni, oncoplanPaciente },
	opData,
	{ usuario = "sistema" } = {},
) {
	const now = Date.now();
	const nroOP = String(opData.nroOP || "").trim();

	const op = {
		nroOP: nroOP,
		nroSolicitudMaterial: String(opData.nroSolicitudMaterial || "").trim(),
		tipo: opData.tipo || "practica",
		// Qué se pidió en esta OP (desde 2026-12-17; las viejas solo tienen diagnóstico)
		descripcion: String(opData.descripcion || "").trim(),
		diagnostico: String(opData.diagnostico || "").trim(),
		cie10: String(opData.cie10 || "").trim(),
		fechaSolicitud:
			normalizarFecha(opData.fechaSolicitud) || normalizarFecha(new Date()),
		fechaAutorizacion: opData.fechaAutorizacion || null,
		medicoSolicitante: opData.medicoSolicitante || null,
		oncoplan: !!oncoplanPaciente,
		codigosSolicitados: opData.codigosSolicitados || [], // Guardamos los códigos
		// Si no hay número de OP, queda en estado "solicitado"
		estado: nroOP ? "cargado" : "solicitado",
		historial: [
			{
				estado: nroOP ? "cargado" : "solicitado",
				fecha: now,
				usuario,
				nota: nroOP
					? "Pedido cargado con número de OP"
					: "Solicitud creada (esperando N° de PAMI)",
			},
		],
		adjuntos: [],
		createdBy: usuario,
		createdAt: now,
		updatedBy: usuario,
		updatedAt: now,
	};

	const node = push(ref(db, `${PATH}/${pacienteKey}/ops`));
	await set(node, op);
	await reabrirSiCerrado(pacienteKey, "Se cargó una OP nueva", usuario);
	sincronizarPacienteCoberturaSilencioso("PAMI", pacienteKey);
	return { id: node.key, ...op };
}

export async function cambiarEstadoOP(
	pacienteKey,
	opId,
	nuevoEstado,
	{ usuario = "sistema", nota = "", fecha = "" } = {},
) {
	const refOp = ref(db, `${PATH}/${pacienteKey}/ops/${opId}`);
	const snap = await get(refOp);
	if (!snap.exists()) throw new Error("OP no encontrada");
	const op = snap.val();
	const historial = Object.values(op.historial || {});
	historial.push({ estado: nuevoEstado, fecha: Date.now(), usuario, nota });
	const patch = {
		estado: nuevoEstado,
		historial,
		updatedAt: Date.now(),
		updatedBy: usuario,
	};
	if (nuevoEstado === "aceptado") {
		patch.fechaAutorizacion =
			normalizarFecha(fecha) || op.fechaAutorizacion || normalizarFecha(new Date());
	} else if (nuevoEstado === "preactivado") {
		patch.fechaPreactivacion =
			normalizarFecha(fecha) || op.fechaPreactivacion || normalizarFecha(new Date());
		patch.fechaAutorizacion = null; // si venía de activada, vuelve a esperar la foja
	} else if (["cargado", "solicitado", "rechazado"].includes(nuevoEstado)) {
		patch.fechaAutorizacion = null; // se deshizo la activación
		patch.fechaPreactivacion = null;
	}
	await update(refOp, patch);
	sincronizarPacienteCoberturaSilencioso("PAMI", pacienteKey);
}

/**
 * Corrige los datos de una OP (número, fecha, descripción, códigos). No cambia si está activada:
 * para eso está cambiarEstadoOP. Si le faltaba el número y ahora lo tiene, deja de figurar "sin N°".
 */
export async function editarOP(pacienteKey, op, datos, { usuario = "sistema" } = {}) {
	const nroOP = String(datos.nroOP || "").trim();
	const now = Date.now();
	const historial = Object.values(op.historial || {});
	const cambioNro = nroOP !== String(op.nroOP || "");
	historial.push({
		estado: op.estado || "cargado",
		fecha: now,
		usuario,
		nota: cambioNro ? `N° de OP: ${nroOP || "sin número"}` : "Datos corregidos",
	});
	const patch = {
		nroOP,
		descripcion: String(datos.descripcion || "").trim(),
		diagnostico: String(datos.diagnostico || "").trim(),
		medicoSolicitante: String(datos.medicoSolicitante || "").trim() || null,
		fechaSolicitud: normalizarFecha(datos.fechaSolicitud) || op.fechaSolicitud || null,
		codigosSolicitados: datos.codigosSolicitados || [],
		historial,
		updatedBy: usuario,
		updatedAt: now,
	};
	if (nroOP && op.estado === "solicitado") patch.estado = "cargado";
	await update(ref(db, `${PATH}/${pacienteKey}/ops/${op.id}`), patch);
	sincronizarPacienteCoberturaSilencioso("PAMI", pacienteKey);
}

export async function listarOPsPaciente(pacienteKey) {
	const snap = await get(ref(db, `${PATH}/${pacienteKey}/ops`));
	if (!snap.exists()) return [];
	return Object.entries(snap.val())
		.map(([id, v]) => ({ id, ...v }))
		.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/** Aplana todas las OPs de todos los pacientes (para listados globales) */
export const listarTodasLasOPs = (pacientesDb = []) => {
	const out = [];
	for (const pac of pacientesDb) {
		for (const [id, v] of Object.entries(pac.ops || {})) {
			out.push({
				id,
				pacienteDni: pac.dni,
				pacienteNombre: [pac.apellido, pac.nombre]
					.filter(Boolean)
					.join(" "),
				pacienteAfiliado: pac.afiliado || "",
				pacienteOncoplan: !!pac.oncoplan,
				pacienteEstado: pac.estado || "activo",
				...v,
				oncoplan: v.oncoplan ?? !!pac.oncoplan,
			});
		}
	}
	return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
};
