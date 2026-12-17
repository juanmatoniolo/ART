// "Mis claves" de PAMI (nodo PAMI/claves). Se guardan tal cual se escriben, sin pasar a mayúsculas.
import { db } from "@/lib/firebase";
import { ref, push, set, update, remove } from "firebase/database";
import { notify } from "@/lib/notify";

export async function guardarClave({ id, ...c }) {
  const t = (v) => String(v || "").trim();
  const datos = { nombre: t(c.nombre), usuario: t(c.usuario), password: c.password || "", link: t(c.link), notas: t(c.notas), updatedAt: Date.now() };
  try {
    if (id) await update(ref(db, `PAMI/claves/${id}`), datos);
    else await set(push(ref(db, "PAMI/claves")), { ...datos, createdAt: Date.now() });
  } catch (e) {
    console.error(e);
    notify.error("No se pudo guardar la clave.");
  }
}

export async function eliminarClave(c) {
  if (!confirm(`¿Eliminar la clave "${c.nombre}"?\nEsta acción no se puede deshacer.`)) return;
  try {
    await remove(ref(db, `PAMI/claves/${c.id}`));
  } catch (e) {
    console.error(e);
    notify.error("No se pudo eliminar la clave.");
  }
}
