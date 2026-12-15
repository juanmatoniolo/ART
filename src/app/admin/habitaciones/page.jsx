"use client";
// Panel Root: croquis de habitaciones. ROOT y SUPERROOT pueden todo (editar el croquis, ocupar,
// trasladar y dar egreso): canUse() los deja pasar siempre.
import Habitaciones from "@/components/Admision/Habitaciones";

export default function HabitacionesRootPage() {
  return <Habitaciones />;
}
