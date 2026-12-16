"use client";

// Página "Opciones" de Admisión y Enfermería: machete de cada solapa (qué hace y cómo se usa)
// y cambio de contraseña. Al agregar o cambiar una solapa, actualizar el texto de acá.
import { useSession } from "@/context/SessionContext";
import { isInternalEmail, roleLabel } from "@/lib/roles";
import { CambiarClave } from "@/components/MiCuenta/MiCuenta";
import s from "./Machete.module.css";

const SINIESTROS = {
  titulo: "Siniestros ART",
  que: "Pacientes de ART (accidentes de trabajo).",
  pasos: [
    "Abre en \"Buscar Pacientes\": buscá por nombre, apellido o DNI y tocá Editar para corregir o completar.",
    "Para un siniestro nuevo usá \"Nuevo / Editar\": elegí la ART, cargá empleador, trabajador y fechas. Ningún campo es obligatorio.",
    "Al guardar se genera el formulario ART en PDF para abrir o descargar.",
  ],
};

const HC = (edita) => ({
  titulo: "Historias clínicas",
  que: "Padrón de historias clínicas de piso y de UTI (son numeraciones distintas).",
  pasos: [
    "Elegí la solapa Piso o UTI y buscá por apellido y nombre, DNI (también con CUIL) o N° de HC.",
    "Arriba de la tabla se ve cuántas coincidencias son exactas y cuáles solo contienen lo buscado.",
    "\"Nueva historia clínica\": escribí primero el DNI. Si ese DNI ya tiene HC, avisa en rojo y no deja crear otra.",
    "Al escribir el nombre aparecen los pacientes ya cargados con ese nombre, con su DNI y su HC. Si es uno de ellos, tocá \"Es este\" y te muestra su HC.",
    edita
      ? "Podés editar una HC existente (nombre, DNI o número)."
      : "Las HC existentes no se editan desde este usuario: si hay un error, avisá a Recepción o al administrador.",
  ],
});

const COBERTURA = (nombre, extra) => ({
  titulo: `Pacientes ${nombre}`,
  que: `Ficha de pacientes de ${nombre}, una por DNI.`,
  pasos: [
    "Muestra los últimos cargados. Buscá por nombre o DNI y tocá Editar para completar datos.",
    "\"+ Nuevo paciente\" carga uno. Si el DNI ya tiene ficha, se abre esa para editar en lugar de duplicarlo.",
    ...(extra ? [extra] : []),
  ],
});

const INTERNACIONES = {
  titulo: "Internaciones",
  que: "Carga de internaciones de PISO, UTI o CX (cirugía) y armado de la carpeta en PDF.",
  pasos: [
    "Abre en \"Buscar Pacientes\": ahí están las internaciones cargadas, con botones para imprimir frente, dorso y la documentación.",
    "\"Nuevo / Editar\": elegí el tipo (PISO, UTI o CX), cargá los datos del paciente, la cama (en CX es opcional), médico y diagnóstico.",
    "Escribí primero el DNI: busca la historia clínica (si tiene, la muestra en verde con \"Usar esta HC\"; si no tiene, no muestra ningún número y ofrece \"Crear HC\").",
    "Si en el campo HC queda escrito un número que no es de ese DNI, aparece un aviso en rojo. No se puede guardar una internación con la HC de otro paciente.",
    "Si el DNI ya tiene una internación abierta, aparece un aviso naranja: no cargues otra. Con \"Ver y corregir ese ingreso\" abrís la que ya existe y la modificás.",
    "Las internaciones no se eliminan desde Admisión ni Enfermería (solo el administrador), y los estados de los pacientes (abierto / cerrado) no se cambian desde acá.",
    "Al escribir apellido y nombre aparecen los pacientes ya cargados con su DNI y HC: si es uno de ellos, tocá \"Es este\".",
    "Documentación: sacá foto o subí DNI, carnet y órdenes. Se agregan al final de la carpeta.",
    "La carpeta trae las hojas de cada tipo: PISO (internación completa), UTI (hojas de terapia) o CX (con consentimiento y foja quirúrgica).",
    "Cargar una internación acá no ocupa una cama: para eso usá Habitaciones.",
  ],
};

const HABITACIONES = (editaCroquis) => ({
  titulo: "Habitaciones",
  que: "Croquis de camas de piso y UTI con su estado: libre, ocupada, reservada, en limpieza o bloqueada.",
  pasos: [
    "Tocá una cama para ver el paciente, cambiar el estado o dejar una nota.",
    "Cama libre -> \"Ingresar paciente\": buscá en el buscador general (por nombre, DNI o N° de HC) o por cobertura, o cargalo a mano. Al cargar a mano, el nombre muestra los pacientes ya cargados con su DNI y HC.",
    "La HC se asigna sola: si el paciente ya tiene, se usa esa; si no, se crea una nueva al guardar.",
    "Completá el recuadro \"Datos del paciente (los pide la CX)\": sexo, nacimiento, teléfono, domicilio y familiar.",
    "Cama ocupada -> \"Editar datos / cobertura\" para completar datos o corregir la cobertura (por ejemplo ART que era OS).",
    "\"Trasladar a...\" mueve al paciente a otra cama libre o reservada. \"Dar egreso\" libera la cama y la deja En limpieza.",
    "\"Paciente sin cama\" registra un ingreso ambulatorio.",
    "\"Movimientos\" muestra el historial de ingresos, egresos, traslados y cambios, con filtros por fecha, tipo y búsqueda.",
    "\"Estadísticas\" muestra ocupación y días de internación.",
    ...(editaCroquis ? ["\"Editar croquis\" agrega o cambia sectores, habitaciones y camas."] : []),
  ],
});

const PANELES = {
  admision: {
    titulo: "Admisión",
    solapas: (roles) => [
      SINIESTROS,
      HC(roles.includes("RECEPCION") || roles.includes("ADM") || roles.includes("ROOT")),
      COBERTURA("PAMI"),
      COBERTURA("OS", "Cargá la obra social y el N° de afiliado."),
      COBERTURA("privados", "Pacientes particulares (sin obra social ni ART)."),
      INTERNACIONES,
      HABITACIONES(true),
    ],
  },
  enfermeria: {
    titulo: "Enfermería",
    solapas: () => [HABITACIONES(false), HC(false), INTERNACIONES],
  },
};

const CONSEJOS = [
  "Buscá siempre al paciente por DNI antes de cargarlo: en todos los formularios el DNI va primero y al salir del campo trae lo que ya existe.",
  "Al escribir apellido y nombre aparece un recuadro naranja con los pacientes que ya existen, su DNI y su HC. Si es uno de esos, tocá \"Es este\": así no se duplica la HC.",
  "Todo se guarda en MAYÚSCULAS automáticamente (nombres, domicilios, obra social, diagnóstico). No hace falta escribir con mayúsculas.",
  "El DNI se puede escribir con o sin puntos, o como CUIL: el sistema lo reconoce igual.",
  "Los botones que guardan se bloquean mientras trabajan: esperá el aviso de confirmación antes de volver a tocar.",
  "Los mensajes de éxito o error aparecen arriba a la derecha.",
];

export default function Machete({ panel }) {
  const { usuario } = useSession();
  const roles = usuario?.roles || [];
  const conf = PANELES[panel] || PANELES.admision;
  const email = usuario?.email || "";

  return (
    <div className={s.wrap}>
      <header>
        <h1 className={s.title}>Opciones</h1>
        <p className={s.sub}>
          {usuario?.nombre}
          {usuario && ` (${isInternalEmail(email) ? `usuario ${usuario.user}` : email}) · `}
          {roles.map(roleLabel).join(" · ")}
        </p>
      </header>

      <section className={s.card}>
        <h2 className={s.cardTitle}>Cómo funciona {conf.titulo}</h2>
        <p className={s.muted}>Tocá cada solapa para ver qué hace y cómo se usa.</p>
        {conf.solapas(roles).map((x) => (
          <details key={x.titulo} className={s.item}>
            <summary>
              <span>{x.titulo}</span>
              <span className={s.chev} aria-hidden>▾</span>
            </summary>
            <p className={s.que}>{x.que}</p>
            <ol className={s.pasos}>
              {x.pasos.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ol>
          </details>
        ))}
      </section>

      <section className={s.card}>
        <h2 className={s.cardTitle}>Consejos</h2>
        <ul className={s.pasos}>
          {CONSEJOS.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </section>

      {email ? <CambiarClave email={email} /> : null}
    </div>
  );
}
