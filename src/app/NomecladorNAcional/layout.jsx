"use client";

import RoleGate from "@/components/RoleGate/RoleGate";
import { AREAS } from "@/lib/roles";
import { useSession } from "@/context/SessionContext";
import { veConveniosArt } from "@/lib/coberturaRol";
import NomencladoresMedico from "@/components/NomencladoresMedico/NomencladoresMedico";

// Valores y convenios solo para ART (y ROOT); el resto ve códigos y unidades.
function SegunRol({ children }) {
  const { usuario } = useSession();
  return veConveniosArt(usuario?.roles) ? children : <NomencladoresMedico nbuManual />;
}

// Exige sesión activa y un rol habilitado para esta área (ver lib/roles.js).
export default function Layout({ children }) {
  return <RoleGate allowed={AREAS["/NomecladorNAcional"]}><SegunRol>{children}</SegunRol></RoleGate>;
}
