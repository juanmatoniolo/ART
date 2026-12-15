"use client";
// Selector de paciente por cobertura (ART, PAMI, Obra social, Privados) para CX.
// Muestra los últimos 30 cargados de la cobertura elegida y busca por apellido, nombre o DNI
// (también CUIL o DNI sin el 0 adelante: buscarEnCobertura usa lib/dni.js). Busca mientras se escribe
// (espera 300 ms sin teclear; las respuestas viejas se descartan).
//
// onSelect recibe el paciente normalizado con las dos formas que usan las pantallas de CX:
//   - forma PAMI/OS/Privados: apellido, nombre, dni, telefono, domicilio, localidad, provincia,
//     sexo, fechaNacimiento, afiliado, obraSocial, familiar, historiaClinica
//   - forma ART: trabajador { ... }, ART { nombre }, afiliadoPaciente
//   y además: id, cobertura (ART|PAMI|OS|PRIVADO), coberturaNombre, nombreCompleto.
import { useRef, useState } from "react";
import { buscarEnCobertura, siglaCobertura } from "@/lib/ingresoUnico";
import { notify } from "@/lib/notify";
import { useSession } from "@/context/SessionContext";
import { coberturasPermitidas } from "@/lib/coberturaRol";
import st from "./selector.module.css";

const FUENTES = [
  { id: "ART", label: "ART" },
  { id: "PAMI", label: "PAMI" },
  { id: "OS", label: "Obra social" },
  { id: "PRIVADO", label: "Privados" },
];

function normalizar(r) {
  const v = r.datos || {};
  const t = v.trabajador || {};
  const apellido = v.apellido || t.apellido || "";
  const nombre = v.nombre || t.nombre || "";
  const dni = t.dni || v.dni || v.documento || "";
  const nacimiento = v.fechaNacimiento || t.nacimiento || "";
  const domicilio = v.domicilio || `${t.calle || ""} ${t.numero || ""}`.trim();
  const coberturaNombre =
    r.cobertura === "ART" ? v.ART?.nombre || "ART"
      : r.cobertura === "PAMI" ? "PAMI"
        : r.cobertura === "OS" ? v.obraSocial || "OBRA SOCIAL"
          : "PARTICULAR";
  return {
    ...v,
    id: `${r.cobertura}:${r.key}`,
    key: r.key,
    cobertura: r.cobertura,
    coberturaNombre,
    nombreCompleto: `${apellido} ${nombre}`.trim(),
    apellido,
    nombre,
    dni,
    telefono: v.telefono || t.telefono || "",
    domicilio,
    localidad: v.localidad || t.localidad || "",
    provincia: v.provincia || t.provincia || "",
    sexo: v.sexo || t.sexo || "",
    fechaNacimiento: nacimiento,
    afiliado: v.afiliado || v.afiliadoPaciente || "",
    familiar: v.familiar || {},
    historiaClinica: v.historiaClinica || "",
    trabajador: {
      ...t,
      apellido,
      nombre,
      dni,
      nacimiento,
      sexo: v.sexo || t.sexo || "",
      telefono: v.telefono || t.telefono || "",
      localidad: v.localidad || t.localidad || "",
      provincia: v.provincia || t.provincia || "",
      calle: t.calle || v.domicilio || "",
      numero: t.numero || "",
    },
    ART: { ...(v.ART || {}), nombre: coberturaNombre },
    afiliadoPaciente: v.afiliadoPaciente || v.afiliado || "",
  };
}

export default function PacienteCoberturaSelector({ onSelect, selectedPacienteId, inicial = "ART" }) {
  // Cada rol ve solo sus coberturas (ART solo ART; ROOT y SUPERROOT todas): lib/coberturaRol.js
  const { usuario } = useSession();
  const permitidas = coberturasPermitidas(usuario?.roles || []);
  const fuentes = FUENTES.filter((f) => permitidas.includes(f.id));
  const [fuente, setFuente] = useState("");
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState(null);
  const [textoBuscado, setTextoBuscado] = useState("");
  const [buscando, setBuscando] = useState(false);

  const timer = useRef(null);
  const pedido = useRef(0);

  const cargar = async (cob, texto) => {
    const n = ++pedido.current;
    setBuscando(true);
    try {
      const res = await buscarEnCobertura(cob, texto);
      if (n !== pedido.current) return; // llegó una búsqueda más nueva
      setResultados(res);
      setTextoBuscado(texto.trim());
    } catch (e) {
      if (n !== pedido.current) return;
      setResultados([]);
      notify.error(`No se pudieron leer los pacientes (${e.message || e}).`);
    } finally {
      if (n === pedido.current) setBuscando(false);
    }
  };

  const elegirFuente = (id) => {
    clearTimeout(timer.current);
    setFuente(id);
    setQ("");
    setResultados(null);
    cargar(id, "");
  };

  // Primera apertura: carga la cobertura inicial al tocar cualquier botón o buscar
  const actual = fuente || (permitidas.includes(inicial) ? inicial : fuentes[0]?.id || inicial);

  const buscar = (texto) => {
    clearTimeout(timer.current);
    if (texto.trim().length === 1) return; // con 1 letra no se busca
    if (!fuente) setFuente(actual);
    cargar(actual, texto);
  };

  // Búsqueda en tiempo real: al dejar de escribir 300 ms
  const escribir = (texto) => {
    setQ(texto);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => buscar(texto), 300);
  };

  return (
    <div className={st.wrap}>
      <div className={st.tabs}>
        {fuentes.map((f) => (
          <button key={f.id} type="button" className={`${st.tab} ${actual === f.id && fuente ? st.tabActiva : ""}`} onClick={() => elegirFuente(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <form className={st.row} onSubmit={(e) => { e.preventDefault(); buscar(q); }}>
        <input className={st.input} value={q} onChange={(e) => escribir(e.target.value)} autoComplete="off"
          placeholder={`Escribí apellido, nombre, DNI o CUIL en ${(FUENTES.find((f) => f.id === actual) || FUENTES[0]).label}`} />
      </form>
      {buscando && resultados && <div className={st.muted}>Buscando...</div>}
      {!fuente && !resultados && <div className={st.muted}>Elegí la cobertura para ver los últimos 30 pacientes cargados, o buscá.</div>}
      {buscando && !resultados && <div className={st.muted}>Cargando pacientes...</div>}
      {resultados && (
        resultados.length === 0 ? (
          <div className={st.muted}>{textoBuscado ? "No se encontraron pacientes." : "Todavía no hay pacientes cargados."}</div>
        ) : (
          <div className={st.list}>
            {!textoBuscado && <div className={st.muted}>Últimos {resultados.length} cargados. Escribí para buscar entre todos.</div>}
            {resultados.map((r) => {
              const p = normalizar(r);
              const sigla = siglaCobertura({ origen: r.cobertura });
              return (
                <button key={p.id} type="button" className={`${st.item} ${selectedPacienteId === p.id ? st.itemActivo : ""}`} onClick={() => onSelect(p)}>
                  <span><span className={st.sigla} data-cob={sigla}>{sigla}</span> <b>{p.nombreCompleto || "(sin nombre)"}</b></span>
                  <span className={st.muted}>{r.detalle}</span>
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
