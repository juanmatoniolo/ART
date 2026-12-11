"use client";

import PacientesDni from "@/components/Admision/PacientesDni";
import s from "@/components/Admision/admision.module.css";

export default function AdmisionPacientesOS() {
  return (
    <div className={s.wrap}>
      <div>
        <h1 className={s.title}>Pacientes de obras sociales</h1>
        <p className={s.sub}>Pacientes cargados: buscá, tocá Editar para modificarlos o cargá uno nuevo.</p>
      </div>
      <PacientesDni tipo="OS" />
    </div>
  );
}
