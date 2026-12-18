"use client";
// Botones de WhatsApp del paciente PAMI (y del familiar), siempre a la vista.
import { linkWhatsApp } from "@/lib/whatsapp";
import s from "./circuito.module.css";

const primerNombre = (t) => String(t || "").trim().split(/\s+/)[0] || "";
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();

export default function WhatsApp({ p, familiar = true, onSinTelefono, chico = false }) {
  const nombre = capital(primerNombre(p?.nombre));
  const saludo = `Hola${nombre ? ` ${nombre}` : ""}, te escribimos de la Clínica de la Unión. `;
  const link = linkWhatsApp(p?.telefono, saludo);
  const fam = p?.familiar || {};
  const linkFam = familiar ? linkWhatsApp(fam.telefono, `Hola${fam.nombre ? ` ${capital(primerNombre(fam.nombre))}` : ""}, te escribimos de la Clínica de la Unión por ${[p?.nombre, p?.apellido].filter(Boolean).join(" ")}. `) : "";
  const clase = `${s.btn} ${s.btnWa} ${chico ? s.btnChico : ""}`;

  return (
    <>
      {link ? (
        <a className={clase} href={link} target="_blank" rel="noopener noreferrer" title={`WhatsApp a ${p.telefono}`}>
          <span aria-hidden>💬</span> WhatsApp
        </a>
      ) : onSinTelefono ? (
        <button type="button" className={`${s.btn} ${s.btnWaSin} ${chico ? s.btnChico : ""}`} onClick={onSinTelefono}
          title={p?.telefono ? `"${p.telefono}" no sirve para WhatsApp: falta la característica` : "No tiene teléfono cargado"}>
          <span aria-hidden>💬</span> {p?.telefono ? "Corregir teléfono" : "Cargar teléfono"}
        </button>
      ) : (
        <span className={`${s.btn} ${s.btnWaSin} ${chico ? s.btnChico : ""}`} aria-disabled="true" title="Sin teléfono para WhatsApp">
          <span aria-hidden>💬</span> Sin teléfono
        </span>
      )}
      {linkFam && (
        <a className={clase} href={linkFam} target="_blank" rel="noopener noreferrer" title={`WhatsApp a ${fam.telefono}`}>
          <span aria-hidden>💬</span> Familiar{fam.parentezco || fam.parentesco ? ` (${(fam.parentezco || fam.parentesco).toLowerCase()})` : ""}
        </a>
      )}
    </>
  );
}
