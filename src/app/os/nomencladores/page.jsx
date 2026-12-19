"use client";
// Nomencladores del panel OS: códigos y unidades, sin valores ni convenios (son de ART).
import NomencladoresMedico from "@/components/NomencladoresMedico/NomencladoresMedico";

const OCULTAR = ["pami"];

export default function OSNomencladores() {
  return <NomencladoresMedico nbuManual ocultar={OCULTAR} />;
}
