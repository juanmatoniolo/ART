"use client";

import RoleGate from "@/components/RoleGate/RoleGate";
import { AREAS } from "@/lib/roles";
import CambiarRol from "@/components/CambiarRol/CambiarRol";

// Exige sesión activa y un rol habilitado para esta área (ver lib/roles.js).
export default function Layout({ children }) {
  return (
    <RoleGate allowed={AREAS["/historia-clinica"]}>
      {children}
      <CambiarRol flotante />
    </RoleGate>
  );
}
