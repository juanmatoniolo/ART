// Comparte un PDF (Blob) con el menú de compartir del sistema (WhatsApp, mail,
// Drive...). Si el navegador no permite compartir archivos (la mayoría de las PC),
// lo descarga para que se pueda adjuntar a mano.
// Devuelve "compartido", "cancelado" o "descargado".

function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre || "documento.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function compartirPdf(blob, nombre, titulo = "Documento") {
  const archivo = new File([blob], nombre || "documento.pdf", { type: "application/pdf" });
  const datos = { title: titulo, files: [archivo] };

  if (typeof navigator !== "undefined" && navigator.canShare?.(datos)) {
    try {
      await navigator.share(datos);
      return "compartido";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelado";
      // Algunos navegadores rechazan el pedido aunque canShare diga que sí.
    }
  }

  descargar(blob, nombre);
  return "descargado";
}
