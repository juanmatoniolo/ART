"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import AppShell from "@/components/AppShell/AppShell";
import { useSession } from "@/context/SessionContext";
import { Users, ClipboardPlus, Pill, BookOpen, FolderTree, HardHat, BedDouble } from "lucide-react";

// Panel compartido por los roles ART (id ADMINISTRADOR) y PAMI (desde 2026-12-15).
// Cada uno ve solo lo de su cobertura: ART no entra a /administrador/pami y PAMI solo entra a
// las rutas de RUTAS_PAMI. ROOT y SUPERROOT ven todo.
const ART = ["ADMINISTRADOR"];
const PAMI = ["PAMI"];
const NAV_ITEMS = [
  { href: "/comunicador", label: "Comunicador", icon: Users, roles: [...ART, ...PAMI] },
  { href: "/ingresos", label: "Ingresos", icon: ClipboardPlus },
  { href: "/pami", label: "PAMI", icon: Pill, roles: PAMI },
  { href: "/nomencladores", label: "Nomencladores", icon: BookOpen },
  { href: "/cx", label: "CX", icon: FolderTree, roles: ART },
  { href: "/art", label: "ART", icon: HardHat, roles: ART },
  { href: "/habitaciones", label: "Habitaciones", icon: BedDouble },
];

// Rutas a las que entra el rol PAMI (además de las de PAMI)
const RUTAS_PAMI = ["/administrador/pami", "/administrador/comunicador", "/administrador/ingresos", "/administrador/nomencladores", "/administrador/habitaciones", "/administrador/configuracion", "/administrador/historia-clinica"];

const ALLOWED_ROLES = ["ADMINISTRADOR", "PAMI", "ADM"];

/** Ruta permitida para los roles, o la ruta a la que hay que mandarlo. */
function destino(roles, pathname) {
  if (roles.includes("ROOT") || roles.includes("ADM")) return null;
  const esArt = roles.includes("ADMINISTRADOR");
  const esPami = roles.includes("PAMI");
  const enPami = pathname.startsWith("/administrador/pami");
  if (esArt && esPami) return null;
  if (esArt && enPami) return "/administrador";
  if (esPami && !esArt && !RUTAS_PAMI.some((r) => pathname === r || pathname.startsWith(r + "/"))) return "/administrador/pami";
  return null;
}

export default function AdministradorLayout({ children }) {
  const pathname = usePathname() || "";
  const router = useRouter();
  const { usuario } = useSession();
  const roles = usuario?.roles || [];
  const ir = usuario ? destino(roles, pathname) : null;

  useEffect(() => {
    if (ir) router.replace(ir);
  }, [ir, router]);

  const esPamiSolo = roles.includes("PAMI") && !roles.some((r) => ["ADMINISTRADOR", "ADM", "ROOT"].includes(r));
  return (
    <AppShell
      basePath="/administrador"
      homeHref={esPamiSolo ? "/administrador/pami" : "/administrador"}
      navItems={NAV_ITEMS}
      allowedRoles={ALLOWED_ROLES}
    >
      {ir ? null : children}
    </AppShell>
  );
}
