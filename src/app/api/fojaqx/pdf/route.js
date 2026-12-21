import { requireUser, handle, limitBody } from "@/lib/serverAuth";
import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { textoPdf } from "@/lib/server/textoPdf";

export const runtime = "nodejs";

// Plantilla: src/templates/FOJAQX.pdf (incluida en la función por next.config.mjs)
const TEMPLATE_PATH = path.join(process.cwd(), "src", "templates", "FOJAQX.pdf");

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** El campo "mes" del PDF es angosto: va el número ("Diciembre" -> "12"). */
function mesNumero(v) {
	const t = cleanText(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
	if (!t) return "";
	if (/^\d{1,2}$/.test(t)) return pad2(t);
	const i = MESES.findIndex((m) => m.startsWith(t.slice(0, 3)));
	return i >= 0 ? pad2(i + 1) : t;
}

// Etiquetas que van en NEGRITA dentro del campo `cx`.
const CX_LABELS = [
	"1. Diagnóstico Preoperatorio",
	"2. Diagnóstico Posoperatorio",
	"3. Procedimiento Quirúrgico",
	"4. Operación y Hallazgos",
];

function cleanText(s) {
	const v = (s ?? "").toString().trim();
	if (!v || v === "-" || v.toLowerCase() === "n/a") return "";
	return v;
}

function pad2(value) {
	return String(value ?? "").padStart(2, "0");
}

// Arma el texto unificado de la descripción. Si el payload ya trae `cx`, lo usa.
function buildCx(payload) {
	if (typeof payload.cx === "string" && payload.cx.trim() !== "") {
		return payload.cx;
	}
	const d = payload.descripcion || {};
	const secciones = [
		["1. Diagnóstico Preoperatorio", d.preoperatorio],
		["2. Diagnóstico Posoperatorio", d.posoperatorio],
		["3. Procedimiento Quirúrgico", d.procedimientoqx],
		["4. Operación y Hallazgos", d.hallazgos],
	];
	return secciones
		.map(
			([etiqueta, contenido]) =>
				`${etiqueta}: ${(contenido ?? "").toString().trim()}`,
		)
		.join("\n\n");
}

// Convierte el texto `cx` en "líneas lógicas". Cada línea es un array de runs
// { text, bold }: la etiqueta conocida va en negrita y el resto normal.
function buildRichLines(cx) {
	return cx.split("\n").map((line) => {
		for (const label of CX_LABELS) {
			if (line.startsWith(label)) {
				let rest = line.slice(label.length);
				let boldPart = label;
				if (rest.startsWith(":")) {
					boldPart += ":";
					rest = rest.slice(1);
				}
				return [
					{ text: boldPart, bold: true },
					{ text: rest, bold: false },
				];
			}
		}
		return [{ text: line, bold: false }];
	});
}

// Dibuja el texto enriquecido (etiquetas en negrita) dentro del rectángulo del
// campo `cx`, con corte de línea automático según el ancho disponible.
function drawRichText(page, logicalLines, opts) {
	const { x, yTop, minY, maxWidth, fontSize, lineHeight, helv, helvBold } =
		opts;
	const fontFor = (bold) => (bold ? helvBold : helv);
	const spaceW = helv.widthOfTextAtSize(" ", fontSize);
	let y = yTop;
	const dibujar = (texto, o) => page && page.drawText(texto, o);

	for (const runs of logicalLines) {
		// Aplanar runs en palabras, conservando el flag de negrita.
		const words = [];
		for (const run of runs) {
			for (const piece of run.text.split(" ")) {
				if (piece !== "") words.push({ text: piece, bold: run.bold });
			}
		}

		// Línea en blanco (separador entre secciones).
		if (words.length === 0) {
			y -= lineHeight;
			continue;
		}

		let lineWords = [];
		let lineWidth = 0;

		const flush = () => {
			let cx2 = x;
			for (const w of lineWords) {
				const f = fontFor(w.bold);
				dibujar(w.text, { x: cx2, y, size: fontSize, font: f });
				cx2 += f.widthOfTextAtSize(w.text, fontSize) + spaceW;
			}
			y -= lineHeight;
			lineWords = [];
			lineWidth = 0;
		};

		for (const w of words) {
			const f = fontFor(w.bold);
			const wWidth = f.widthOfTextAtSize(w.text, fontSize);
			const add = (lineWords.length === 0 ? 0 : spaceW) + wWidth;
			if (lineWords.length > 0 && lineWidth + add > maxWidth) {
				if (y < minY) return false;
				flush();
			}
			lineWords.push(w);
			lineWidth += add;
		}

		if (lineWords.length) {
			if (y < minY) return false;
			flush();
		}
	}
	return true;
}

// Campos del formulario (todos menos `cx`, que se dibuja aparte con negrita).
function buildPdfFields(payload) {
	const paciente = payload.paciente || {};
	const equipo = payload.equipo || {};
	const fecha = payload.fecha || {};
	const horario = payload.horario || {};

	const edadLimpia = cleanText(paciente.edad);
	const edadFormateada = edadLimpia
		? /\baños?\b/i.test(edadLimpia)
			? edadLimpia
			: `${edadLimpia} años`
		: "";

	return {
		apelidoynombre: cleanText(paciente.apelidoynombre),
		edad: edadFormateada,
		cirujano: cleanText(equipo.cirujano),
		primerayudante: cleanText(equipo.primerayudante),
		segundoayudante: cleanText(equipo.segundoayudante),
		anestesista: cleanText(equipo.anestesista),
		dia: cleanText(fecha.dia) ? pad2(cleanText(fecha.dia)) : "",
		mes: mesNumero(fecha.mes),
		anio: cleanText(fecha.anio),
		inichsinicio: cleanText(horario.inicio),
		hsfin: cleanText(horario.fin),
	};
}

// Letra de 11 o más chica si el texto no entra en el ancho del campo (mínimo 6).
function tamanoQueEntra(texto, ancho, helv) {
	let size = 11;
	while (size > 6 && helv.widthOfTextAtSize(texto, size) > ancho - 4) size -= 0.5;
	return size;
}

async function fillFormFields(form, fields, helv) {
	const missing = [];

	for (const [name, value] of Object.entries(fields)) {
		try {
			const field = form.getTextField(name);
			if (!field) throw new Error(`Field ${name} not found`);
			const texto = textoPdf(value, { multilinea: false });
			field.setText(texto);
			const rect = field.acroField.getWidgets()[0]?.getRectangle();
			field.setFontSize(rect && texto ? tamanoQueEntra(texto, rect.width, helv) : 11);
		} catch (err) {
			missing.push(name);
		}
	}

	if (missing.length)
		console.log("[FOJA-QX] Campos no encontrados:", missing);
}

// GET: diagnóstico (lista de campos del template)
async function getHandler(req) {
	try {
		const templateBytes = await fs.readFile(TEMPLATE_PATH);
		const pdfDoc = await PDFDocument.load(templateBytes);
		const form = pdfDoc.getForm();
		const fieldNames = form.getFields().map((f) => f.getName());
		return NextResponse.json({
			ok: true,
			fieldsCount: fieldNames.length,
			fieldNames,
		});
	} catch (e) {
		return NextResponse.json({ error: e.message }, { status: 500 });
	}
}

// POST: generar PDF relleno
async function postHandler(req) {
	try {
		const { payload, fileName } = await req.json();
		if (!payload)
			return NextResponse.json(
				{ error: "Missing payload" },
				{ status: 400 },
			);

		const templateBytes = await fs.readFile(TEMPLATE_PATH);
		const pdfDoc = await PDFDocument.load(templateBytes);
		const form = pdfDoc.getForm();

		// 1) Rellenar los campos normales (paciente, equipo, fecha, horario)
		const fields = buildPdfFields(payload);
		const helv = await pdfDoc.embedFont(StandardFonts.Helvetica);
		const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
		await fillFormFields(form, fields, helv);

		// 2) Capturar la posición del campo `cx` y quitarlo del formulario,
		//    porque la descripción la dibujamos a mano (con etiquetas en negrita).
		const cxText = textoPdf(buildCx(payload));
		let cxRect = null;
		let cxPage = null;
		try {
			const cxField = form.getTextField("cx");
			const widget = cxField.acroField.getWidgets()[0];
			cxRect = widget.getRectangle();
			cxPage = pdfDoc.getPages()[0];
			try {
				form.removeField(cxField);
			} catch (_) {
				cxField.setText("");
			}
		} catch (e) {
			console.log("[FOJA-QX] campo cx no disponible:", e.message);
		}

		// 3) Congelar el resto del formulario
		form.flatten();

		// 4) Dibujar la descripción con etiquetas en negrita
		if (cxRect && cxPage && cxText.trim() !== "") {
			const pad = 5;
			const lineas = buildRichLines(cxText);
			// Se achica la letra hasta que entre todo lo escrito (de 10 a 6 puntos)
			let fontSize = 10;
			const opciones = (size) => ({
				x: cxRect.x + pad,
				yTop: cxRect.y + cxRect.height - pad - size,
				minY: cxRect.y + pad,
				maxWidth: cxRect.width - pad * 2,
				fontSize: size,
				lineHeight: size * 1.4,
				helv,
				helvBold,
			});
			while (fontSize > 6 && !drawRichText(null, lineas, opciones(fontSize))) fontSize -= 0.5;
			drawRichText(cxPage, lineas, opciones(fontSize));
		}

		const pdfBytes = await pdfDoc.save();
		const safeName = (fileName || "FOJA_QX.pdf").replace(
			/[^a-zA-Z0-9._-]/g,
			"_",
		);

		return new NextResponse(pdfBytes, {
			status: 200,
			headers: {
				"Content-Type": "application/pdf",
				"Content-Disposition": `inline; filename="${safeName}"`,
				"Cache-Control": "no-store",
			},
		});
	} catch (error) {
		console.error("[PDF ERROR]", error);
		return NextResponse.json({ error: error.message }, { status: 500 });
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
