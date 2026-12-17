// El asistente por pasos se reemplazó por las ventanas de la ficha (2026-12-17). Los enlaces viejos van ahí.
import { redirect } from "next/navigation";
import { dniCanon } from "@/lib/dni";

export default async function NuevoPamiPage({ searchParams }) {
  const { pacienteKey, tipo } = await searchParams;
  const dni = dniCanon(pacienteKey);
  if (tipo === "cirugia") redirect(`/administrador/pami/cirugia${dni ? `?dni=${dni}` : ""}`);
  redirect(dni ? `/administrador/pami/pacientes/${dni}?accion=${tipo === "internacion" ? "internacion" : "op"}` : "/administrador/pami");
}
