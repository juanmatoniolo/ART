"use client";
// Barra de SUPERROOT (rol ROOT): accesos a todos los paneles desde cualquier pantalla
// y "Volver al Panel Root". Se monta en el layout raíz; no aparece en el login, sin sesión
// ni mientras se usa "Entrar como" (ahí la sesión es la del otro usuario).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Undo2, LayoutGrid } from "lucide-react";
import { useSession } from "@/context/SessionContext";
import { TODOS_LOS_PANELES } from "@/lib/roles";
import st from "./SuperRootBar.module.css";

export default function SuperRootBar() {
  const { status, usuario } = useSession();
  const pathname = usePathname() || "";
  if (status !== "active" || !(usuario?.roles || []).includes("ROOT") || pathname.startsWith("/login")) return null;

  const activo = (p) => {
    const base = p.match || p.href;
    if (p.href === "/admin") return pathname === "/admin" || (pathname.startsWith("/admin/") && !pathname.startsWith("/admin/pami"));
    return pathname === base || pathname.startsWith(base + "/");
  };
  const enRoot = pathname === "/admin";

  return (
    <nav className={st.bar} aria-label="Paneles (SUPERROOT)">
      <span className={st.tag}><LayoutGrid size={14} aria-hidden /> SUPERROOT</span>
      <div className={st.links}>
        {TODOS_LOS_PANELES.map((p) => (
          <Link key={p.href} href={p.href} className={`${st.link} ${activo(p) ? st.activo : ""}`} aria-current={activo(p) ? "page" : undefined}>
            {p.label}
          </Link>
        ))}
        {/* <a> y no Link: la pestaña se lee del hash (hashchange) aunque ya se esté en /admin/root */}
        <a href="/admin/root#consulta-ia" className={st.link}>Consulta IA</a>
      </div>
      {!enRoot && (
        <Link href="/admin" className={st.volver}>
          <Undo2 size={14} aria-hidden /> Volver al Panel Root
        </Link>
      )}
    </nav>
  );
}
