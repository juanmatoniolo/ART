# Procedimientos PAMI del sector (Clínica de la Unión)

Procedimiento interno del sector PAMI de la clínica, escrito por el equipo. Sirve para responder "cómo se hace" en las páginas de PAMI (efectores, insumos, órdenes de prestación). Las pantallas de PAMI pueden cambiar: si algo no coincide con lo que ve el usuario, decilo.

El sector hace el cierre de circuito de traumatología, cirugía y oncología. Las internaciones que se cargan son las de pacientes que tuvieron una cirugía o son oncológicos; el resto lo hace otra persona.

## 0. Resumen: cómo se trabaja con PAMI y dónde se carga cada cosa

PAMI se gestiona desde su web de prestadores (**Efectores web PAMI**). Ahí se hacen tres cosas, siempre por paciente (se busca por DNI):
- **Órdenes de prestación (OP):** se piden los códigos de lo que se va a hacer: el código de la cirugía o práctica, los **días de pensión de internación (piso o UTI)** y, en pacientes oncológicos, los **códigos especiales de oncología** (sección ONCOPLAN del Nomenclador PAMI, solo para pacientes con ONCOPLAN). Todos los códigos salen del **Nomenclador PAMI**, con el diagnóstico CIE-10.
- **Insumos:** pedido de material quirúrgico (mallas, suturas, endograpadoras) y de traumatología (prótesis). Cada pedido tiene su **número de solicitud**, distinto del número de OP: PAMI puede autorizar uno y el otro no.
- **Prestaciones:** el registro de la internación ya hecha (ingreso, egreso, cirugía), que forma parte del cierre del circuito.

### El circuito, en orden
1. **Juntar y escanear la documentación** del paciente (resumen de HC, pedido de la cirugía, estudios, ECG y laboratorio, pedido de material si hay). Detalle en los puntos 1 y 3.
2. **Pedir la OP**: Generar solicitud de OP (motivo "Módulo quirúrgico nivel II" o "Programa oncología", diagnóstico + código de la práctica, resumen de HC). Punto 4.
3. **Pedir el material**, si la cirugía lo lleva: Insumos > Cargar solicitud. Anotar el número de solicitud y la fecha, y avisar al médico. Puntos 1 y 3.
4. **Controlar la autorización**: Listado de órdenes de prestadores, buscar por DNI y leer "Detalles". Lo que falte se sube en Documentación. "Adjuntar FOJA" significa que **ya está autorizada**: se avisa al médico que puede operar (plazo máximo de 30 días) y la foja se sube recién después de la cirugía. Punto 4.
5. **Activar la OP** cuando figura "Generada": Consulta de OP > tilde > activar. Se pone la "A" en la HC. Punto 4.
6. **Si el material no llega o el paciente no se opera**: reprogramar (ícono de la torre) o cancelar (X) en Insumos, y pedir por mail el retiro del material no usado. Punto 1.
7. **Cierre del circuito** después de la cirugía:
   - Material: Insumos > Listado > número de solicitud. Certificado de implantables (logo del PDF), camioncito (Aceptar y Guardar), marcar Realizado y subir foja con stickers + anestesia + certificado. Mallas y suturas: mail de cierre a pami@suizoargentina.com. Punto 2.
   - Internación: Prestaciones > Prestación de internación > Alta (ingreso, egreso, cirugía, datos del afiliado, modalidad "Afiliado propio") y exportar. Punto 2.
   - En la HC, la "P" (pasar) indica que se procede al cierre del circuito.

### Mapa rápido de la web
| Qué se quiere hacer | Dónde |
|---|---|
| Pedir una OP (códigos de cirugía, pensión piso/UTI, oncología) | Generar solicitud de OP |
| Ver si una OP está autorizada o qué falta | Listado de órdenes de prestadores (por DNI) > Detalles |
| Subir documentación que falta o la de después de operar | Documentación |
| Activar una OP aprobada | Consulta de OP > tilde |
| Pedir material quirúrgico o prótesis | Insumos > Cargar solicitud |
| Reprogramar o cancelar la cirugía del pedido de material | Insumos (ícono de la torre / X) |
| Certificado de implantables y "Realizado" del material | Insumos > Listado (por número de solicitud) |
| Registrar la internación para el cierre | Prestaciones > Prestación de internación > Alta |

### En el sistema de la clínica
Todo el seguimiento se lleva en la ficha PAMI del paciente (línea de tiempo): cargar la OP ("+ OP"); cuando PAMI muestra "Adjuntar FOJA", tocar "Preactivar" (queda el plazo de 30 días para operar y su vencimiento); después de operar y subir la foja, "Activar (foja subida)"; y con la OP activada, "Cerrar circuito" (la "P", pasar) para facturar. En el inicio de PAMI los filtros "OP solicitadas", "Preactivadas" y "Activadas, sin cerrar" muestran cada etapa. También se registran el material ("+ Material QX", autorización y llegadas), la cirugía y la internación, el mail de cierre y la devolución de material. La web de PAMI y el sistema de la clínica no están conectados: lo que se hace en una se registra a mano en la otra.

## 1. Pedido de prótesis de urgencia (traumatología)

Se escanea, en este orden:
1. Resumen de historia clínica.
2. Hoja de solicitud o pedido de material.
3. Pedido de la cirugía (con la descripción de lo que tiene el paciente).
4. Anamnesis.
5. Evolución del traumatólogo.
6. RX (imagen + informe si lo hay) o informe de RMN.

Para pedir el material: **Insumos > Cargar solicitud**.
- En el pedido fijarse el tipo: **Urgencia / Programado / Urgente programado**.
- El material de cirugía siempre lo reciben los médicos.
- El diagnóstico se puede tipear. La fractura de cadera se pone **"FX DE FEMUR"**.
- Selección de insumos: en la hoja de pedido debería estar el código (ej.: 1043); si no está, preguntar al médico. Se toca "Buscar" y se ve la lista de opciones.
- Observaciones: poner lo que dice la descripción (ej.: "MATERIAL PRÉSTAMO + ASISTENCIA TÉCNICA").
- Se anexa toda la documentación escaneada antes y se guarda.
- **Guardar el número de solicitud**: se anota en el pedido junto con la fecha en que se hizo, y se mandan esos datos al médico que lo solicitó.

### Reprogramar la cirugía
Tocar el ícono de la torre, elegir la fecha nueva y en observaciones poner "no llegó el material qx". Luego "Reprogramar CX".

### Cancelar la cirugía
La **X** es para cancelar cuando el paciente decide no operarse.

### Mail para devolver el material
Primero buscar el remito del material (está en el folio del segundo cajón de administración). Modelo:

> Buenos días Estimada, mediante la presente, solicito el retiro de los insumos no utilizados para esta paciente en la cirugía.
>
> Número de solicitud: 2747995
> Domicilio completo: ROQUE SAENZ PEÑA 3335 - CLÍNICA DE LA UNIÓN - CHAJARÍ E.R
> Días y horarios de retiro: DE LUNES A VIERNES DE 8 HS A 12 HS
> Sector: ADMINISTRACION
> Persona y número de referencia: (quien envía el mail)
> - Insumo a retirar: CORTANTE LINEAL Y GRAPADORA ENDOSCÓPICO ECHELON FLEX 60 CÓDIGO: EC60A LOTE: A9MA6Y PEDIDO: 9822306
> - Insumo a retirar: CARTUCHOS PARA SUTURA MECÁNICA LINEAL X 4 - COLOR VERDE CÓDIGO: 6ST60G X 3 LOTE: 960D93 X3 - 950D74 X1 PEDIDO: 9822306
>
> INSUMOS EN PERFECTO ESTADO SIN USO EN SUS RESPECTIVOS ENVASES
>
> Aguardo confirmación de retiro de insumos.

Cada insumo lleva descripción, código, lote y número de pedido, tal como figuran en el remito. En el sistema de la clínica este mail se arma desde la ficha PAMI del paciente: "Devolver material" en el material QX.

## 2. Cierre de circuito (material QX)

Se necesita:
- Foja quirúrgica con sus stickers (siempre escanear **todos** los stickers).
- Hoja de anestesia.
- Certificado de insumos implantables de la página de PAMI.

Cómo se saca el certificado: **Insumos > Listado**, poner el número de solicitud.
1. Tocar el logo del PDF. Al descargarlo, completar con la fecha de la cirugía y la hora de finalización. Recordar marcar el casillero.
2. Tocar el camioncito. Poner "Aceptar" y "Guardar".
3. Aparece el ícono nuevo del médico.
4. Marcar "Realizado" y subir la documentación en la hoja con el "+" verde.

### Segunda parte: Efectores PAMI
Ingresar y entrar a **Prestaciones > Prestación de internación**. Tocar **Alta** y cargar al paciente:
1. Datos de ingreso y egreso.
2. Datos de la cirugía.
3. Todos los datos del afiliado. La **modalidad de prestación es siempre "Afiliado propio"**.
4. Por último, **exportar los datos** para que impacten.

### Cierre de circuito de mallas y suturas
Se manda un mail para cerrar a **pami@suizoargentina.com**. En el sistema de la clínica se arma desde la ficha PAMI: "Mail de cierre" en el material QX.

## 3. Ingreso de cirugía / internación / cirugía de urgencia (cirugía general)

Se escanea:
- Pedido de cirugía (hernias, eventroplastias, resección o exéresis de tumor llevan pedido de material).
- Documentación del paciente.
- Pedidos de materiales (si los necesita).
- ECG + laboratorio (relativamente recientes).
- Estudio de diagnóstico por imágenes de lo que se opera (RMN, TAC).

### Cargar el pedido de material para la cirugía
**Insumos > Cargar**.
- La cirugía se pone **a 1 semana** y como **Urgente** o **Urgente programado**, para que la malla llegue antes.
- En insumos suelen pedir malla y sutura. Las más usadas:
  - MALLA DE ALTA DENSIDAD DE POLIPROPILENO MEDIANA. ANCHO: 14 A 16 CM Y LARGO: 14 A 16 CM.
  - MALLA REABSORBIBLE DE POLIGLACTINA GRANDE. ANCHO: 29 A 31 CM Y LARGO: 29 A 31 CM.
  - SUTURA MECÁNICA LINEAL Y CIRCULAR PARA CIRUGÍAS A CIELO ABIERTO Y LAPAROSCOPIA: agregar observaciones.
  - Endograpadora: mismo código **6716**, y se aclara cuál se quiere.
  - CARTUCHO DE RECARGA PARA SUTURA MECÁNICA LINEAL PARA CIRUGÍAS A CIELO ABIERTO Y LAPAROSCOPIA: preguntar el color del cartucho.

## 4. Pedido de OP (orden de prestación)

**Generar solicitud de OP**:
- Motivo de emisión: **"Módulo quirúrgico nivel II"** o **"Programa oncología"** (son los dos que se usan).
- Datos médicos: el diagnóstico (ej.: K40 hernia) + el código de la práctica (ej.: 301033).
- Documentación: resumen de HC.
- Observaciones: un resumen con pocos caracteres.

### Chequeo de autorización
Entrar a **"Listado de órdenes de prestadores"** y buscar por DNI. En "Detalles":
- **"PENDIENTE DE CARGA DE DOCUMENTACION"**: fijarse qué falta para que se autorice.
- **"Adjuntar FOJA"** (está autorizada; la foja se adjunta después de operar): avisar al médico que puede realizar la cirugía, en un plazo no mayor a **30 días**. Anotar la fecha de autorización y el vencimiento en el frente de la HC.
- Cualquier otra cosa: puede que haya que subir otra documentación.

La documentación que falte se carga en **Documentación**. Lo mismo cuando el paciente ya se operó: se carga desde ahí.

### Activación de la OP
- Cuando dice **"Generada"** significa que se aprobó. Cuidado: pueden aprobar y después anular.
- Con la OP aprobada, ir a **"Consulta de OP"**, completar y buscar.
- Tocar el tilde y **activar la OP**.
- Luego poner la **"A"** en la HC y se puede proceder al cierre del circuito (**"P"** = pasar).

En el sistema de la clínica: "Adjuntar FOJA" = botón "Preactivar" (calcula el vencimiento a 30 días); "Generada" con la foja subida = "Activar (foja subida)"; después "Cerrar circuito (pasar)" en el filtro "Activadas, sin cerrar".
