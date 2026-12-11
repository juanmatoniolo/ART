"use client";

import AppShell from "@/components/AppShell/AppShell";

// Panel de Enfermería (rol ENFERMERO): solo el croquis de camas.
// Ocupa, traslada y da egreso; no edita sectores ni habitaciones (lo impiden también las reglas).
export default function EnfermeriaLayout({ children }) {
  return (
    <AppShell basePath="/enfermeria" navItems={[]} allowedRoles={["ENFERMERO", "ADM"]} settingsHref={null}>
      {children}
    </AppShell>
  );
}
