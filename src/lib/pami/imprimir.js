// Imprime la carpeta (frente o dorso) de un ingreso ya guardado en `ingresos-pacientes`: PISO, UTI o cirugía.
import { paginasPorTipo } from "@/lib/formularioPaginas";
import { pedirDorsoIngreso } from "@/lib/formularioCliente";
import { imprimirPdf } from "@/lib/imprimirPdf";

export async function imprimirIngreso(ingreso, cara = "frente") {
  const { documentacion, ...payload } = ingreso;
  const pages = paginasPorTipo(ingreso.tipoIngreso);
  const nombre = `${ingreso.tipoIngreso || "INGRESO"}_${ingreso.trabajador?.apellido || "PACIENTE"}_${cara}.pdf`;
  if (cara === "dorso") return imprimirPdf(await pedirDorsoIngreso({ payload, pages, fileName: nombre }), nombre);
  const res = await fetch("/api/ingresos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, pages, fileName: nombre }),
  });
  if (!res.ok) throw new Error(`Error ${res.status}`);
  return imprimirPdf(await res.blob(), nombre);
}
