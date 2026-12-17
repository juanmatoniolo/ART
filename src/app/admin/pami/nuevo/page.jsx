// El asistente por pasos se reemplazó por las ventanas de la ficha (2026-12-17). Los enlaces viejos van ahí.
import { redirect } from "next/navigation";
import { dniCanon } from "@/lib/dni";

export default async function NuevoPamiPage({ searchParams }) {
  const { pacienteKey, tipo } = await searchParams;
  const dni = dniCanon(pacienteKey);
  if (tipo === "cirugia") redirect(`/admin/pami/cirugia${dni ? `?dni=${dni}` : ""}`);
  redirect(dni ? `/admin/pami/pacientes/${dni}?accion=${tipo === "internacion" ? "internacion" : "op"}` : "/admin/pami");
}
