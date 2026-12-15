import { requireUser, handle, limitBody } from "@/lib/serverAuth";
import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { paginasPorTipo, formatoHC } from "@/lib/formularioPaginas";
import { calcularEdad, normalizarFecha } from "@/lib/fechas";
import { generarFrente, generarDorso } from "@/lib/server/formularioInternacion";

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

function pad2(value) {
	return String(value ?? "").padStart(2, "0");
}

function normalizeYear2(value) {
	const d = String(value ?? "").replace(/\D/g, "");

	if (!d) return "";

	if (d.length >= 4) {
		return d.slice(-2);
	}

	return d.padStart(2, "0").slice(-2);
}

function normalizeMonthDay(value) {
	const d = String(value ?? "").replace(/\D/g, "");

	if (!d) return "";

	return d.slice(-2).padStart(2, "0");
}

function splitDateISO(iso) {
	if (!iso) {
		return {
			dia: "",
			mes: "",
			anio: "",
		};
	}

	const [yyyy, mm, dd] = String(iso).split("-");

	return {
		dia: dd ? pad2(dd) : "",
		mes: mm ? pad2(mm) : "",
		anio: yyyy || "",
	};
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

function buildIngresoFields(payload) {
	const t = payload?.trabajador || {};
	const fam = payload?.familiar || {};
	const int = payload?.internacion || {};
	const fi = payload?.fechaIngreso || {};

	// La fecha puede venir como AAAA-MM-DD, DD/MM/AAAA, etc.
	const nac = splitDateISO(normalizarFecha(t.nacimiento));

	const ingDia = normalizeMonthDay(fi.dia);
	const ingMes = normalizeMonthDay(fi.mes);
	const ingAnio = normalizeYear2(fi.anio);

	const apellidoPaciente = cleanText(t.apellido);
	const nombrePaciente = cleanText(t.nombre);

	const nombreCompleto = `${apellidoPaciente} ${nombrePaciente}`.trim();

	// Si la pantalla no manda la edad, se calcula con la fecha de nacimiento
	const edadNum = String(t.edad ?? "").replace(/\D/g, "") || calcularEdad(t.nacimiento);
	const edad = edadNum ? `${edadNum} AÑOS` : "";

	const domicilio = [
		cleanText(t.calle),
		cleanText(t.numero),
		t.piso ? `PISO ${cleanText(t.piso)}` : "",
		t.depto ? `DPTO ${cleanText(t.depto)}` : "",
	]
		.filter(Boolean)
		.join(" ")
		.trim();

	const ingresoFecha = [ingDia, ingMes, ingAnio].filter(Boolean).join("/");

	const nacimientoFecha = [nac.dia, nac.mes, nac.anio]
		.filter(Boolean)
		.join("/");

	const os = cleanText(payload?.OS);
	const afiliado = cleanText(payload?.afiliadoPaciente);
	const dni = cleanText(t.dni);
	const diagnostico = cleanText(payload?.diagnostico);
	const medicoSolicitante = cleanText(payload?.medicoSolicitante);
	const historiaClinica = formatoHC(cleanText(payload?.historiaClinica));

	/*
	 * ESTE ES EL VALOR QUE VA AL PDF.
	 */
	const lugarNacimiento = getLugarNacimiento(payload);

	console.log("[INGRESOS-PDF] LUGAR DE NACIMIENTO:", lugarNacimiento);

	/* ========================================================
	   HABITACIÓN / CAMA
	======================================================== */

	const esUTI = payload?.tipoIngreso === "UTI";

	let habitacionCamaTexto = "";

	if (esUTI) {
		const cama = cleanText(int.camaNumero);

		habitacionCamaTexto = cama ? `CAMA: ${cama}` : "";
	} else {
		const hab = cleanText(int.habitacionCama);

		habitacionCamaTexto = hab ? `HAB.: ${hab}` : "";
	}

	const esMasculino = t.sexo === "M";
	const esFemenino = t.sexo === "F";

	const parentescoVal = cleanText(fam.parentezco);

	return {
		/* ======================================================
		   HISTORIA CLÍNICA
		====================================================== */

		"hc-paciente": historiaClinica,
		hc: historiaClinica,
		"hc-n": historiaClinica,
		"hc-no": historiaClinica,
		"historia-clinica": historiaClinica,
		"nro-hc": historiaClinica,

		/* ======================================================
		   OBRA SOCIAL
		====================================================== */

		os,
		"o-s": os,
		"o.s": os,
		"obra-social": os,
		"o-social": os,
		obrasocial: os,
		mutual: os,
		"mutual-paciente": os,
		art: os,
		"a-r-t": os,
		art_os: os,

		/* ======================================================
		   AFILIADO
		====================================================== */

		"afiliado-paciente": afiliado,
		"afiliado-no": afiliado,
		afiliado,
		"nro-afiliado": afiliado,
		"n-afiliado": afiliado,

		/* ======================================================
		   PACIENTE
		====================================================== */

		"apellido-paciente": apellidoPaciente,

		"paciente-apellido": apellidoPaciente,

		apellido: apellidoPaciente,

		"nombre-paciente": nombrePaciente,

		"paciente-nombre": nombrePaciente,

		nombre: nombrePaciente,

		"nombres-paciente": nombreCompleto,

		"paciente-nombre-completo": nombreCompleto,

		"nombre-completo": nombreCompleto,

		"apellido-nombre": nombreCompleto,

		nombres: nombreCompleto,

		/* ======================================================
		   SEXO
		====================================================== */

		"masculino-paciente": esMasculino,

		"femenino-paciente": esFemenino,

		masculino: esMasculino,

		femenino: esFemenino,

		"sexo-m": esMasculino,

		"sexo-f": esFemenino,

		"paciente-sexo": cleanText(t.sexo),

		sexo: cleanText(t.sexo),

		/* ======================================================
		   DNI
		====================================================== */

		"dni-paciente": dni,
		dni,
		documento: dni,
		"paciente-dni": dni,
		"nro-documento": dni,
		"n-documento": dni,

		/* ======================================================
		   FECHA NACIMIENTO
		====================================================== */

		dia: nac.dia,
		mes: nac.mes,
		año: nac.anio,
		anio: nac.anio,

		"fecha-nacimiento": nacimientoFecha,

		"paciente-nacimiento": nacimientoFecha,

		"paciente-dia": nac.dia,

		"paciente-mes": nac.mes,

		"paciente-anio": nac.anio,

		"paciente-año": nac.anio,

		/* ======================================================
		   LUGAR DE NACIMIENTO

		   ⚠️ IMPORTANTE:
		   El PDF tiene el campo mal escrito como
		   "nacmiento-paciente" (sin la primera "i").
		   Ese es el nombre EXACTO que hay que usar.
		====================================================== */

		"nacmiento-paciente": lugarNacimiento,

		/* Los demás quedan por compatibilidad, pero NO existen
		   en este template. Si algún día corregís el PDF,
		   ya están listos. */

		"nacimiento-paciente": lugarNacimiento,

		"lugar-nacimiento": lugarNacimiento,

		nacimientoPaciente: lugarNacimiento,

		lugarNacimiento: lugarNacimiento,

		/* ======================================================
		   FECHA INGRESO
		====================================================== */

		"dia-int": ingDia,
		"mes-int": ingMes,
		"año-int": ingAnio,
		"anio-int": ingAnio,

		"dia-ingreso": ingDia,
		"mes-ingreso": ingMes,
		"año-ingreso": ingAnio,
		"anio-ingreso": ingAnio,

		ingreso: ingresoFecha,
		"fecha-ingreso": ingresoFecha,

		/* ======================================================
		   EDAD
		====================================================== */

		edad,
		"edad-paciente": edad,
		"paciente-edad": edad,
		"edad-anios": edad,
		"edad-años": edad,

		/* ======================================================
		   LOCALIDAD
		====================================================== */

		"localidad-paciente": cleanText(t.localidad),

		localidad: cleanText(t.localidad),

		"paciente-localidad": cleanText(t.localidad),

		/* ======================================================
		   PROVINCIA
		====================================================== */

		"provincia-paciente": cleanText(t.provincia),

		provincia: cleanText(t.provincia),

		"paciente-provincia": cleanText(t.provincia),

		/* ======================================================
		   DOMICILIO
		====================================================== */

		"domicilio-paciente": domicilio,

		domicilio,
		"paciente-domicilio": domicilio,

		"domicilio-habitual": domicilio,

		"domicilio-habitual-paciente": domicilio,

		/* ======================================================
		   TELÉFONO
		====================================================== */

		"telefono-paciente": cleanText(t.telefono),

		telefono: cleanText(t.telefono),

		"paciente-telefono": cleanText(t.telefono),

		celular: cleanText(t.telefono),

		/* ======================================================
		   FAMILIAR
		====================================================== */

		"familiar-nombre": cleanText(fam.nombre),

		"nombre-familiar": cleanText(fam.nombre),

		familiar: cleanText(fam.nombre),

		"familiar-telefono": cleanText(fam.telefono),

		"telefono-familiar": cleanText(fam.telefono),

		"familiar-parenteszco": parentescoVal,

		"familiar-parentezco": parentescoVal,

		"familiar-parentesco": parentescoVal,

		parenteszco: parentescoVal,

		parentezco: parentescoVal,

		parentesco: parentescoVal,

		"parentezco-familiar": parentescoVal,

		"parentesco-familiar": parentescoVal,

		/* ======================================================
		   INTERNACIÓN
		====================================================== */

		servicio: cleanText(payload?.tipoIngreso),

		"tipo-ingreso": cleanText(payload?.tipoIngreso),

		"habitacion-cama": habitacionCamaTexto,

		habitacion: habitacionCamaTexto,

		cama: habitacionCamaTexto,

		"cama-numero": cleanText(int.camaNumero),

		"cama-letra": cleanText(int.camaLetra),

		/* ======================================================
		   DIAGNÓSTICO
		====================================================== */

		cx: diagnostico,
		"cx-0": diagnostico,
		diagnostico,
		"diagnostico-ingreso": diagnostico,

		"diagnostico-al-ingreso": diagnostico,

		/* ======================================================
		   MÉDICO
		====================================================== */

		"nombre-dr": medicoSolicitante,

		"medico-solicitante": medicoSolicitante,

		medico: medicoSolicitante,

		"medico-cabecera": medicoSolicitante,

		"medico-de-cabecera": medicoSolicitante,

		/* ======================================================
		   EGRESO
		====================================================== */

		e: "",
		"fecha-egreso": "",
		egreso: "",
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
		// mal escrito "nacmiento-paciente" (ya incluido en buildIngresoFields).
		const fields = buildIngresoFields(payload);

		// Sin aplanar: el PDF conserva la tipografía y el estilo original de cada campo.
		const outBytes =
			cara === "dorso"
				? await generarDorso({ fields, paginas })
				: await generarFrente({ fields, paginas });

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
