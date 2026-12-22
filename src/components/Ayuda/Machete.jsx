"use client";

// Página "Opciones" de Admisión, Enfermería y Médicos: machete de cada solapa (qué hace y cómo se usa)
// y cambio de contraseña. Al agregar o cambiar una solapa, actualizar el texto de acá.
import { useSession } from "@/context/SessionContext";
import { isInternalEmail, roleLabel } from "@/lib/roles";
import { CambiarClave } from "@/components/MiCuenta/MiCuenta";
import s from "./Machete.module.css";

const SINIESTROS = {
  titulo: "Siniestros ART",
  que: "Pacientes de ART (accidentes de trabajo).",
  pasos: [
    "Abre en \"Nuevo / Editar\" para cargar un siniestro: elegí la ART, cargá empleador, trabajador y fechas. Ningún campo es obligatorio.",
    "En \"Buscar Pacientes\" buscá por nombre, apellido o DNI y tocá ✏️ para corregir o completar, 🖨️ para imprimir el formulario ART completo o 📄 para imprimir solo la hoja de evolución. Los dos abren directamente el cuadro de impresión (no descargan el archivo).",
    "Al guardar se genera el formulario ART en PDF para abrir o descargar.",
  ],
};

const HC = (edita, elimina = false) => ({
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
    ...(elimina ? ["🗑️ elimina una HC cargada por error. Solo aparece en la última (la de número más alto) de cada solapa; la próxima HC nueva vuelve a usar ese número."] : []),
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
    "Abre en \"Nuevo / Editar\": elegí el tipo (PISO, UTI o CX), cargá los datos del paciente, la cama (en CX es opcional), médico y diagnóstico. En \"Buscar Pacientes\" están las internaciones cargadas, con botones para imprimir frente, dorso y la documentación.",
    "Escribí primero el DNI: busca la historia clínica (si tiene, la muestra en verde con \"Usar esta HC\"; si no tiene, no muestra ningún número y ofrece \"Crear HC\"). En CX no se crea HC: solo se usan las que ya existen, porque si el paciente falta o no se opera el número quedaría sin uso.",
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
    "Debajo de los colores: buscá un paciente por nombre, DNI o HC, elegí Todas, Piso o UTI, y filtrá por cobertura (PAMI, Obra social, ART, Particular). Con una búsqueda o una cobertura elegida se ven solo esas camas; \"Ver todas las camas\" vuelve al croquis completo.",
    "Cama libre -> \"Ingresar paciente\": buscá en el buscador general (por nombre, DNI o N° de HC) o por cobertura, o cargalo a mano. Busca solo mientras escribís (no hace falta tocar Buscar). Al cargar a mano, si el DNI ya está en el sistema aparece \"Este paciente ya está cargado\" con el botón \"Cargar todos sus datos\" (no cambia lo que ya escribiste), y el nombre muestra los pacientes ya cargados con su DNI y HC.",
    "La HC se asigna sola: si el paciente ya tiene, se usa esa; si no, se crea una nueva al guardar.",
    "Completá el recuadro \"Datos del paciente (los pide la CX)\": sexo, nacimiento, teléfono, domicilio y familiar.",
    "Cama ocupada -> \"Editar datos / cobertura\" para completar datos o corregir la cobertura (por ejemplo ART que era OS).",
    "🦠 Aislamiento: tildalo al ingresar al paciente o tocando la cama ocupada. La cama sigue Ocupada y se ve con una muesca violeta y el ícono 🦠; la habitación también queda marcada. Acompaña al paciente en los traslados y se va con el egreso.",
    "Traslado: tocá \"Trasladar a otra cama\", elegí la cama de destino (libres o reservadas, agrupadas por sector), revisá \"desde -> hacia\" y tocá \"Confirmar traslado\".",
    "HC de la cama: es un dato fijo. Para corregirla tocá \"Corregir HC\", escribí el número correcto, tocá \"Verificar\" y poné el motivo. Una HC de otro paciente no se puede asignar. El cambio queda en Movimientos.",
    "\"Dar egreso\" está al final del cuadro de la cama, aparte: cierra el ingreso y deja la cama En limpieza. El historial de la cama está plegado; tocalo para verlo.",
    "\"Paciente sin cama\" registra un ingreso ambulatorio.",
    "\"Movimientos\" muestra el historial de ingresos, egresos, traslados y cambios, con filtros por fecha, tipo y búsqueda.",
    "\"Estadísticas\": elegí ver por día (un mes), por mes (un año o los últimos 12 meses) o por año, y si son camas de piso, UTI o todas. El gráfico muestra cuántos pacientes estuvieron internados en cada período, separados en los que ingresaron y los que ya estaban (o por cobertura), con la explicación debajo. Tocá una fila de las listas (una obra social, una cama, un paciente) para ver esas internaciones, quién las cargó y corregir el nombre, DNI o cobertura; eliminar una internación (por ejemplo una prueba) solo lo puede hacer ROOT. \"Descargar Excel\" baja esos datos y el detalle de cada internación.",
    ...(editaCroquis ? ["\"Editar croquis\" agrega o cambia sectores, habitaciones y camas."] : []),
  ],
});

const COMUNICADOR = {
  titulo: "Comunicador",
  que: "Mensajes de WhatsApp a los pacientes (turnos, órdenes, medicamentos, estudios, cirugías).",
  pasos: [
    "Buscá al paciente por apellido, nombre, DNI o teléfono. Cada resultado dice de qué cobertura es (ART, PAMI, Obra social o Privado) con una etiqueta de color; con los botones de arriba podés ver solo una cobertura.",
    "Si el mismo DNI está cargado en más de una cobertura, el resultado lo avisa (\"También en PAMI\", por ejemplo): elegí el que corresponde al trámite.",
    "Al elegirlo se completan teléfono y nombre, y aparecen los mensajes de su cobertura (los de ART traen ART y siniestro; los de PAMI y obras sociales, el N° de afiliado).",
    "Elegí el tipo de mensaje, completá día y hora si los pide, revisá la vista previa (se puede editar) y tocá \"Abrir en WhatsApp\" o \"WhatsApp Web\".",
    "\"+ Nuevo\" guarda un mensaje propio para esa cobertura. \"Sin teléfono\" indica que el paciente no tiene número cargado: escribilo a mano.",
  ],
};

const CAMAS_MEDICO = {
  titulo: "Camas",
  que: "Croquis de camas de piso y UTI con el paciente internado en cada una. Solo para ver: no se ocupan, trasladan ni editan desde acá.",
  pasos: [
    "Tocá una cama ocupada para ver el paciente, su cobertura, la HC, el médico y el diagnóstico.",
    "Debajo de los colores: buscá un paciente por nombre, DNI o HC, elegí Todas, Piso o UTI, y filtrá por cobertura (PAMI, Obra social, ART, Particular). Con una búsqueda o una cobertura elegida se ven solo esas camas; \"Ver todas las camas\" vuelve al croquis completo.",
    "🦠 con muesca violeta: el paciente está en aislamiento, extremá los cuidados.",
    "Si algo está mal cargado, avisá a Admisión o a Enfermería.",
  ],
};

const NOMENCLADORES = {
  titulo: "Nomencladores",
  que: "Consulta de códigos: Nacional, PAMI, Bioquímica, AOTER, CIE-10 (diagnósticos) y Unimedical. Muestra código, descripción y unidades (honorario en galenos, gasto, U.B., nivel), sin valores en pesos.",
  pasos: [
    "Elegí la solapa del nomenclador y escribí el código (con o sin puntos) o palabras de la descripción: busca mientras escribís.",
    "Se muestran 100 resultados; abajo está \"Mostrar más\".",
    "Es solo consulta.",
  ],
};

const FOJA = {
  titulo: "Nueva foja quirúrgica",
  que: "Carga de la foja quirúrgica de una cirugía y descarga en PDF.",
  pasos: [
    "Completá paciente, equipo quirúrgico, procedimiento y descripción.",
    "Podés usar una plantilla guardada para no escribir de nuevo la descripción de un procedimiento habitual.",
    "Al guardar queda en \"Mis fojas y plantillas\" y se descarga el PDF.",
  ],
};

const MIS_FOJAS = {
  titulo: "Mis fojas y plantillas",
  que: "Todas las fojas quirúrgicas que hiciste vos y tus plantillas. Cada médico ve solo las suyas; quedan guardadas siempre.",
  pasos: [
    "Buscá por paciente, cirujano o anestesista y abrí una foja para corregirla o volver a imprimirla.",
    "Las fojas anteriores a diciembre de 2026 aparecen si el cirujano coincide con tu nombre de usuario. Si falta alguna, pedile al administrador que revise tu nombre en Usuarios.",
    "Desde acá también se crean y editan las plantillas.",
  ],
};

const PANELES = {
  admision: {
    titulo: "Admisión",
    solapas: (roles) => [
      SINIESTROS,
      HC(roles.includes("RECEPCION") || roles.includes("ADM") || roles.includes("ROOT"), true),
      COBERTURA("PAMI"),
      COBERTURA("OS", "Cargá la obra social y el N° de afiliado."),
      COBERTURA("privados", "Pacientes particulares (sin obra social ni ART)."),
      INTERNACIONES,
      HABITACIONES(true),
      COMUNICADOR,
    ],
  },
  enfermeria: {
    titulo: "Enfermería",
    solapas: () => [HABITACIONES(false), HC(false), INTERNACIONES],
  },
  medico: {
    titulo: "el panel Médicos",
    solapas: () => [CAMAS_MEDICO, NOMENCLADORES, FOJA, MIS_FOJAS],
    sinConsejosCarga: true,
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

// Vale para todos los paneles
const CONSEJO_SESION = "Por seguridad, la sesión se cierra sola después de 1 hora sin usar el sistema (2 minutos antes aparece un aviso con \"Seguir trabajando\").";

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
          {[...(conf.sinConsejosCarga ? [] : CONSEJOS), CONSEJO_SESION].map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </section>

      {email ? <CambiarClave email={email} /> : null}
    </div>
  );
}
