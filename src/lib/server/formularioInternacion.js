// Generación del formulario único de internación (solo servidor: usa fs).
// Frente: hojas elegidas de INT-UIT-FOJA.pdf. Dorso: la MISMA cantidad de hojas que el frente,
// en orden INVERSO (para reimprimir la pila del frente dada vuelta); donde la hoja del frente tiene dorso impreso (DORSO-CX.pdf) va ese, y en el
// resto una hoja "No evolucionar aquí" para que no se escriba en el reverso.
// Ver src/lib/formularioPaginas.js. La usan api/ingresos y api/cx.
//
// Las hojas se eligen y ordenan DENTRO de la misma plantilla (no se copian a un PDF nuevo): así el
// PDF conserva el formulario (AcroForm) y los campos se ven en cualquier visor. Copiar páginas a un
// documento nuevo dejaba los campos con valor pero sin apariencia, y muchos visores los mostraban vacíos.
import fs from "fs/promises";
import path from "path";
import { PDFDocument, PDFName, PDFBool, StandardFonts, rgb, degrees } from "pdf-lib";
import { DORSO_DE_HOJA } from "@/lib/formularioPaginas";

const PLANTILLA_FRENTE = "INT-UIT-FOJA.pdf";
const PLANTILLA_DORSO = "DORSO-CX.pdf";
const A4 = [595.28, 841.89];

async function cargar(nombre) {
  const bytes = await fs.readFile(path.join(process.cwd(), "src", "templates", nombre));
  return PDFDocument.load(bytes);
}

/** Completa los campos del formulario (texto, casilla, radio, lista). Devuelve los que no existen. */
export function completarCampos(form, fields) {
  const faltan = [];
  for (const [name, value] of Object.entries(fields || {})) {
    const intentos = [
      () => form.getTextField(name).setText(value == null ? "" : String(value)),
      () => (value === true ? form.getCheckBox(name).check() : form.getCheckBox(name).uncheck()),
      () => {
        const rg = form.getRadioGroup(name);
        if (value) rg.select(String(value));
      },
      () => {
        const dd = form.getDropdown(name);
        if (value) dd.select(String(value));
      },
    ];
    let ok = false;
    for (const intento of intentos) {
      try {
        // Cada getter falla si el campo no existe o es de otro tipo: se prueba el siguiente
        intento();
        ok = true;
        break;
      } catch {
        /* siguiente tipo */
      }
    }
    if (!ok) faltan.push(name);
  }
  return faltan;
}

function validarPaginas(paginas, total) {
  const lista = (Array.isArray(paginas) ? paginas : []).map(Number).filter((p) => Number.isInteger(p) && p >= 1 && p <= total);
  if (!lista.length) throw Object.assign(new Error("No hay hojas válidas para generar"), { status: 400, expose: true });
  return [...new Set(lista)]; // una hoja no puede repetirse
}

/** Deja en `doc` solo las hojas `items`, en ese orden. Item = PDFPage del propio doc o función que crea una hoja nueva. */
function armarHojas(doc, items) {
  const paginas = items.map((it) => (typeof it === "function" ? null : it));
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  items.forEach((it, i) => {
    if (paginas[i]) doc.addPage(paginas[i]);
    else it(doc);
  });
}

/** Campos editables: que el visor redibuje con la tipografía original de cada campo. */
function prepararFormulario(doc, aplanar) {
  const form = doc.getForm();
  if (aplanar) {
    try {
      form.flatten();
      return;
    } catch {
      /* si no se puede aplanar, queda editable */
    }
  }
  form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
}

/** Parte el texto en renglones que entren en `ancho` puntos. */
function renglones(texto, font, size, ancho) {
  if (!ancho) return [texto];
  const out = [];
  let linea = "";
  for (const palabra of String(texto).split(/\s+/)) {
    const prueba = linea ? `${linea} ${palabra}` : palabra;
    if (linea && font.widthOfTextAtSize(prueba, size) > ancho) {
      out.push(linea);
      linea = palabra;
    } else linea = prueba;
  }
  if (linea) out.push(linea);
  return out;
}

/**
 * Dibuja textos en lugares de la plantilla sin campo (ver textosInternacion en camposInternacion.js).
 * `hoja` es el número de hoja de INT-UIT-FOJA.pdf; se dibuja antes de reordenar las hojas.
 */
async function dibujarTextos(doc, textos) {
  if (!Array.isArray(textos) || !textos.length) return;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of textos) {
    if (!t?.texto || !Number.isInteger(t.hoja) || t.hoja < 1 || t.hoja > doc.getPageCount()) continue;
    const page = doc.getPage(t.hoja - 1);
    const { height } = page.getSize();
    const size = t.size || 10;
    const lineas = renglones(t.texto, font, size, t.ancho).slice(0, 3);
    lineas.forEach((linea, i) => {
      // Caracteres que Helvetica (WinAnsi) no tiene se reemplazan para no cortar la generación
      const seguro = linea.replace(/[^\x20-\x7E -ÿ]/g, "?");
      page.drawText(seguro, {
        x: i === 0 ? t.x : t.xSiguiente ?? t.x,
        y: height - t.y - i * (t.renglon || size + 2),
        size,
        font,
        color: rgb(0, 0, 0),
      });
    });
  }
}

/** Frente: hojas `paginas` (numeradas desde 1) de INT-UIT-FOJA.pdf con los campos completos. */
export async function generarFrente({ fields, paginas, textos = [], aplanar = false }) {
  const doc = await cargar(PLANTILLA_FRENTE);
  const lista = validarPaginas(paginas, doc.getPageCount());
  completarCampos(doc.getForm(), fields);
  await dibujarTextos(doc, textos);
  prepararFormulario(doc, aplanar);
  armarHojas(doc, lista.map((p) => doc.getPage(p - 1)));
  return doc.save();
}

/** Hoja para el reverso de las páginas sin dorso impreso. */
function dibujarNoEvolucionar(page, { bold, normal }) {
  const { width, height } = page.getSize();
  const gris = rgb(0.55, 0.55, 0.55);
  const rojo = rgb(0.75, 0.1, 0.1);

  // Marca de agua en diagonal en toda la hoja
  const marca = "NO EVOLUCIONAR AQUÍ";
  const tamMarca = 54;
  const anchoMarca = bold.widthOfTextAtSize(marca, tamMarca);
  const ang = Math.atan2(height, width);
  page.drawText(marca, {
    x: width / 2 - (Math.cos(ang) * anchoMarca) / 2,
    y: height / 2 - (Math.sin(ang) * anchoMarca) / 2,
    size: tamMarca,
    font: bold,
    color: gris,
    opacity: 0.18,
    rotate: degrees((ang * 180) / Math.PI),
  });

  // Recuadro central con el aviso
  const bw = width - 120;
  const bh = 190;
  const bx = 60;
  const by = height / 2 - bh / 2;
  page.drawRectangle({ x: bx, y: by, width: bw, height: bh, color: rgb(1, 1, 1), borderColor: rojo, borderWidth: 3 });
  page.drawRectangle({ x: bx + 8, y: by + 8, width: bw - 16, height: bh - 16, borderColor: rojo, borderWidth: 1 });

  const centrar = (texto, size, font, y, color) =>
    page.drawText(texto, { x: width / 2 - font.widthOfTextAtSize(texto, size) / 2, y, size, font, color });
  centrar("NO EVOLUCIONAR AQUÍ", 34, bold, by + bh - 70, rojo);
  centrar("Solicitar una hoja nueva a Enfermería", 18, normal, by + bh - 110, rgb(0.15, 0.15, 0.15));
  centrar("Esta cara no forma parte de la historia clínica.", 11, normal, by + 30, gris);
}

/**
 * Dorso: tantas hojas como `paginas` del frente, en orden inverso (la hoja 10 del frente es la 1 del dorso).
 * Las hojas con dorso impreso (DORSO_DE_HOJA) llevan esa página de DORSO-CX.pdf con los campos completos.
 */
export async function generarDorso({ fields, paginas, aplanar = false }) {
  const frente = await cargar(PLANTILLA_FRENTE);
  const lista = validarPaginas(paginas, frente.getPageCount());
  const doc = await cargar(PLANTILLA_DORSO);
  completarCampos(doc.getForm(), fields);
  prepararFormulario(doc, aplanar);

  const fuentes = { bold: await doc.embedFont(StandardFonts.HelveticaBold), normal: await doc.embedFont(StandardFonts.Helvetica) };
  const items = lista.map((hoja) => {
    const idx = DORSO_DE_HOJA[hoja];
    if (idx !== undefined && idx < doc.getPageCount()) return doc.getPage(idx);
    const tam = frente.getPage(hoja - 1).getSize();
    return (d) => dibujarNoEvolucionar(d.addPage([tam.width || A4[0], tam.height || A4[1]]), fuentes);
  });
  // Orden inverso (decisión del usuario, 2026-12-14): se imprime el frente, se da vuelta la pila
  // tal como sale de la impresora y se imprime el dorso; la última hoja del frente recibe la
  // primera del dorso. Ej.: frente de 10 hojas -> dorso 10, 9, ..., 1.
  armarHojas(doc, items.reverse());
  return doc.save();
}
