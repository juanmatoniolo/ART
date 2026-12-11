import { redirect } from "next/navigation";

// El panel abre en la primera solapa.
export default function AdmisionInicio() {
  redirect("/admision/siniestros");
}
