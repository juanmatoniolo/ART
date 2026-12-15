import { requireUser, handle } from "@/lib/serverAuth";
import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { PDFDocument } from "pdf-lib";
import { PAGINAS_FORMULARIO } from "@/lib/formularioPaginas";
import { generarFrente, generarDorso } from "@/lib/server/formularioInternacion";
import { camposInternacion, textosInternacion } from "@/lib/server/camposInternacion";

export const runtime = "nodejs";

// Formulario único (2026-12-15): el frente sale de INT-UIT-FOJA.pdf (hojas de CX, mismo orden que
// tenía FRENTE-CX.pdf) y el dorso tiene la misma cantidad de hojas (ver lib/server/formularioInternacion.js).
const TEMPLATES = {
	Frente: "INT-UIT-FOJA.pdf",
	Dorso: "DORSO-CX.pdf",
};

function getTemplatePath(type) {
	const name = TEMPLATES[type] || TEMPLATES.Frente;
	return path.join(process.cwd(), "src", "templates", name);
}

/* ============================================================
   CAMPOS: mismos que /api/ingresos (lib/server/camposInternacion.js)
============================================================ */

function fechaCirugia(payload) {
	const fc = payload?.fechaCirugia;
	if (fc?.dia || fc?.mes) return { dia: fc.dia, mes: fc.mes, anio: fc.anio };
	const [anio, mes, dia] = String(payload?.fechaEstimada || "").split("-");
	return { dia: dia || "", mes: mes || "", anio: anio || "" };
}

// En la pantalla CX el campo "cx" es la cirugía a realizar; se usa como diagnóstico y procedimiento.
function datosCx(payload) {
	const pd = payload?.pacienteDatos || {};
	const formulario = payload?.formulario || {};
	const cirugia = formulario.cx || formulario.tipoCirugia || payload?.tipoCirugia || payload?.procedimiento;
	return {
		tipo: "CX",
		apellido: pd.apellido,
		nombre: pd.nombre,
		dni: pd.dni,
		sexo: pd.sexo,
		nacimiento: pd.fechaNacimiento,
		edad: pd.edad,
		lugarNacimiento:
			payload?.lugarNacimiento ||
			pd?.lugarNacimiento ||
			formulario?.["nacimiento-paciente"] ||
			formulario?.["nacmiento-paciente"] ||
			formulario?.["lugar-nacimiento"],
		domicilio: pd.domicilio,
		localidad: pd.localidad,
		provincia: pd.provincia,
		telefono: pd.telefono,
		cobertura: formulario.art || formulario.os,
		afiliado: pd.afiliadoPaciente || formulario["afiliado-paciente"],
		historiaClinica: pd.historiaClinica,
		habitacion: payload?.habitacionCama || pd?.habitacionCama,
		fechaIngreso: fechaCirugia(payload),
		diagnostico: cirugia || formulario.diagnostico || payload?.diagnostico,
		procedimiento: cirugia,
		medico: formulario["nombre-dr"] || formulario.nombreDr || formulario.medico || payload?.doctor || payload?.medico,
		familiar: payload?.familiar || pd?.familiar,
	};
}

/* ============================================================
   POST
============================================================ */

async function postHandler(req) {
	try {
		const { payload, type = "Frente", fileName } = await req.json();

		if (!payload) {
			return NextResponse.json(
				{ error: "Falta payload" },
				{ status: 400 },
			);
		}

		const datos = datosCx(payload);
		const fields = camposInternacion(datos);
		const paginas = PAGINAS_FORMULARIO.CX;
		// Sin aplanar, igual que /api/ingresos: misma tipografía y estilo en PISO, UTI y CX.
		const outBytes =
			type === "Dorso"
				? await generarDorso({ fields, paginas })
				: await generarFrente({ fields, paginas, textos: textosInternacion(datos) });

		const safeName = String(fileName || `CX_${type}.pdf`).replace(
			/[^a-zA-Z0-9._-]/g,
			"_",
		);

		return new NextResponse(outBytes, {
			status: 200,
			headers: {
				"Content-Type": "application/pdf",
				"Content-Disposition": `inline; filename="${safeName}"`,
				"Cache-Control": "no-store",
			},
		});
	} catch (e) {
		console.error("[CX-PDF] ERROR:", e);
		return NextResponse.json(
			{
				error: "No se pudo generar el PDF",
				detail: e?.message || String(e),
			},
			{ status: 500 },
		);
	}
}

async function getHandler(req) {
	try {
		const url = new URL(req.url);
		const debug = url.searchParams.get("debug") === "1";

		if (!debug) {
			return NextResponse.json({
				ok: true,
				templates: TEMPLATES,
				usage: "POST { payload, type, fileName } — GET ?debug=1&type=Frente|Dorso",
			});
		}

		const type = url.searchParams.get("type") || "Frente";
		const templatePath = getTemplatePath(type);
		const bytes = await fs.readFile(templatePath);
		const pdfDoc = await PDFDocument.load(bytes);
		const form = pdfDoc.getForm();

		return NextResponse.json({
			ok: true,
			template: TEMPLATES[type],
			totalPages: pdfDoc.getPageCount(),
			fieldsCount: form.getFields().length,
			fieldNames: form.getFields().map((f) => f.getName()),
		});
	} catch (e) {
		return NextResponse.json(
			{ ok: false, error: e?.message || String(e) },
			{ status: 500 },
		);
	}
}

// Acceso: sesión activa + rol (ROOT/SUPERROOT siempre). Ver lib/serverAuth.js
export const GET = handle(async (request, ctx) => {
	await requireUser(request, ["ADM"]);
	return getHandler(request, ctx);
});
export const POST = handle(async (request, ctx) => {
	await requireUser(request, ["ADM", "ADMINISTRADOR", "OS"]);
	return postHandler(request, ctx);
});
