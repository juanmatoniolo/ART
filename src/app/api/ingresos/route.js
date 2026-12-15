import { requireUser, handle, limitBody } from "@/lib/serverAuth";
import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { paginasPorTipo } from "@/lib/formularioPaginas";
import { generarFrente, generarDorso } from "@/lib/server/formularioInternacion";
import { camposInternacion, textosInternacion, tipoNormalizado } from "@/lib/server/camposInternacion";

export const runtime = "nodejs";

// Formulario único (INT-UIT-FOJA.pdf): hojas por tipo en lib/formularioPaginas.js,
// frente y dorso en lib/server/formularioInternacion.js.
const TEMPLATE_NAME = "INT-UIT-FOJA.pdf";

/* ============================================================
   HELPERS
============================================================ */

function getTemplatePath() {
	return path.join(process.cwd(), "src", "templates", TEMPLATE_NAME);
}

function cleanFileName(fileName = "INGRESO.pdf") {
	return String(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
}

function cleanText(value) {
	const v = String(value ?? "").trim();

	if (!v) return "";
	if (v === "-" || v.toLowerCase() === "n/a") return "";

	return v.toUpperCase();
}

/* ============================================================
   LUGAR DE NACIMIENTO
============================================================ */

function getLugarNacimiento(payload) {
	const trabajador = payload?.trabajador || {};

	const valores = [
		trabajador.lugarNacimiento,
		trabajador.nacimientoLugar,
		trabajador.lugar_de_nacimiento,

		payload?.["nacimiento-paciente"],
		payload?.nacimientoPaciente,
		payload?.lugarNacimiento,
		payload?.trabajadorLugarNacimiento,
	];

	const encontrado = valores.find(
		(value) =>
			value !== undefined &&
			value !== null &&
			String(value).trim() !== "",
	);

	return cleanText(encontrado);
}

/* ============================================================
   BUILD FIELDS
============================================================ */

// Mismos campos que /api/cx: ver lib/server/camposInternacion.js
// Acepta los nombres que usan las distintas pantallas (Internaciones, PAMI, Admisión) para médico,
// diagnóstico y procedimiento.
function datosIngreso(payload) {
	const t = payload?.trabajador || {};
	const int = payload?.internacion || {};
	const tipo = tipoNormalizado(payload?.tipoIngreso);
	const domicilio = [t.calle, t.numero, t.piso ? `PISO ${t.piso}` : "", t.depto ? `DPTO ${t.depto}` : ""]
		.map((x) => String(x ?? "").trim())
		.filter(Boolean)
		.join(" ");
	const gm = payload?.grupoMedico || {};
	return {
		tipo,
		apellido: t.apellido,
		nombre: t.nombre,
		dni: t.dni,
		sexo: t.sexo,
		nacimiento: t.nacimiento,
		edad: t.edad,
		lugarNacimiento: getLugarNacimiento(payload),
		domicilio,
		localidad: t.localidad,
		provincia: t.provincia,
		telefono: t.telefono,
		cobertura: payload?.OS,
		afiliado: payload?.afiliadoPaciente,
		historiaClinica: payload?.historiaClinica,
		habitacion: tipo === "UTI" ? int.camaNumero : int.habitacionCama,
		camaNumero: int.camaNumero,
		camaLetra: int.camaLetra,
		fechaIngreso: payload?.fechaIngreso,
		diagnostico: payload?.diagnostico || payload?.diagnosticoIngreso || payload?.procedimiento || payload?.cirugia,
		procedimiento: payload?.procedimiento || payload?.cirugia,
		medico: payload?.medicoSolicitante || payload?.medico || payload?.doctor || gm.cirujano || payload?.cirujano,
		familiar: payload?.familiar,
	};
}

/* ============================================================
   GET
============================================================ */

async function getHandler(req) {
	try {
		const url = new URL(req.url);

		const debug = url.searchParams.get("debug") === "1";

		const annotate = url.searchParams.get("annotate") === "1";

		const pdfFile = getTemplatePath();

		if (!debug && !annotate) {
			return NextResponse.json({
				ok: true,
				template: path.basename(pdfFile),
			});
		}

		const bytes = await fs.readFile(pdfFile);

		const pdfDoc = await PDFDocument.load(bytes);

		const form = pdfDoc.getForm();

		const pages = pdfDoc.getPages();

		const fieldsInfo = [];

		for (const field of form.getFields()) {
			const ctor = field.constructor.name;

			let tipo = "otro";

			if (ctor.includes("TextField")) {
				tipo = "text";
			} else if (ctor.includes("CheckBox")) {
				tipo = "checkbox";
			} else if (ctor.includes("RadioGroup")) {
				tipo = "radio";
			} else if (ctor.includes("Dropdown")) {
				tipo = "dropdown";
			} else if (ctor.includes("OptionList")) {
				tipo = "optionlist";
			}

			const widgets = field.acroField.getWidgets();

			const paginas = [];
			const rects = [];

			widgets.forEach((w) => {
				const pageRef = w.P();

				const idx = pages.findIndex((p) => p.ref === pageRef);

				if (idx >= 0) {
					paginas.push(idx + 1);
				}

				try {
					const r = w.getRectangle();

					rects.push({
						x: Math.round(r.x),
						y: Math.round(r.y),
						width: Math.round(r.width),
						height: Math.round(r.height),
					});
				} catch {}
			});

			fieldsInfo.push({
				name: field.getName(),
				type: tipo,
				pages: [...new Set(paginas)],
				rects,
			});
		}

		if (debug) {
			return NextResponse.json({
				ok: true,
				template: path.basename(pdfFile),
				totalPages: pdfDoc.getPageCount(),
				fieldsCount: fieldsInfo.length,
				fieldNames: fieldsInfo.map((f) => f.name),
				fields: fieldsInfo,
			});
		}

		const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

		for (const field of form.getFields()) {
			const name = field.getName();

			const widgets = field.acroField.getWidgets();

			for (const w of widgets) {
				const pageRef = w.P();

				const page = pages.find((p) => p.ref === pageRef);

				if (!page) continue;

				try {
					const r = w.getRectangle();

					page.drawRectangle({
						x: r.x,
						y: r.y,
						width: r.width,
						height: r.height,
						borderColor: rgb(1, 0, 0),
						borderWidth: 1,
						color: rgb(1, 1, 0),
						opacity: 0.15,
						borderOpacity: 1,
					});

					page.drawText(name, {
						x: r.x + 2,
						y: r.y + r.height + 2,
						size: 6,
						font,
						color: rgb(0.8, 0, 0),
					});
				} catch {}
			}
		}

		const outBytes = await pdfDoc.save();

		return new NextResponse(outBytes, {
			status: 200,
			headers: {
				"Content-Type": "application/pdf",
				"Content-Disposition": 'inline; filename="ANOTADO.pdf"',
				"Cache-Control": "no-store",
			},
		});
	} catch (e) {
		return NextResponse.json(
			{
				ok: false,
				error: "No se pudo procesar el template",
				detail: e?.message || String(e),
			},
			{
				status: 500,
			},
		);
	}
}

/* ============================================================
   POST
============================================================ */

async function postHandler(req) {
	try {
		const { payload, fileName, pages, cara } = await req.json();

		if (!payload) {
			return NextResponse.json({ error: "Falta payload" }, { status: 400 });
		}

		// Hojas: las que pide la pantalla o, si no, las del tipo de ingreso (PISO, UTI o CX)
		const paginas =
			Array.isArray(pages) && pages.length > 0 ? pages : paginasPorTipo(payload.tipoIngreso);

		// Mismos campos para frente y dorso. lugar de nacimiento: el PDF tiene el campo
		// mal escrito "nacmiento-paciente" (ya incluido en camposInternacion).
		const datos = datosIngreso(payload);
		const fields = camposInternacion(datos);

		// Sin aplanar: el PDF conserva la tipografía y el estilo original de cada campo.
		const outBytes =
			cara === "dorso"
				? await generarDorso({ fields, paginas })
				: await generarFrente({ fields, paginas, textos: textosInternacion(datos) });

		const safeName = cleanFileName(fileName || "INGRESO.pdf");

		return new NextResponse(outBytes, {
			status: 200,
			headers: {
				"Content-Type": "application/pdf",
				"Content-Disposition": `inline; filename="${safeName}"`,
				"Cache-Control": "no-store",
			},
		});
	} catch (e) {
		console.error("[INGRESOS-PDF] ERROR:", e);

		return NextResponse.json(
			{
				error: "No se pudo generar el PDF",
				detail: e?.message || String(e),
			},
			{
				status: 500,
			},
		);
	}
}

// Acceso: sesión activa + rol (ROOT/SUPERROOT siempre). Ver lib/serverAuth.js
export const GET = handle(async (request, ctx) => {
	await requireUser(request, ["ADM"]);
	return getHandler(request, ctx);
});
// POST público: lo usan las pantallas de carga sin login (/Siniestro, /ingresos, /foja).
// Solo arma el PDF con los datos recibidos; no lee ni escribe la base.
export const POST = handle(async (request, ctx) => {
	limitBody(request);
	return postHandler(request, ctx);
});
