// Abre el cuadro de impresión del navegador con un PDF (Blob), sin descargarlo.
// Carga el PDF en un iframe oculto y llama a print() cuando terminó de cargar.
// Si el navegador no deja imprimir desde el iframe, abre el PDF en otra pestaña;
// si también se bloquea, lo descarga.

const ID_IFRAME = "cu-imprimir-pdf";
let urlAnterior = null;

function descargar(url, nombre) {
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre || "documento.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function abrirOdescargar(url, nombre) {
  const w = window.open(url, "_blank");
  if (!w) descargar(url, nombre);
}

export function imprimirPdf(blob, nombre) {
  // El iframe y la URL anteriores se liberan recién al imprimir otro PDF: si se borran
  // antes, el cuadro de impresión que sigue abierto se queda sin documento.
  document.getElementById(ID_IFRAME)?.remove();
  if (urlAnterior) URL.revokeObjectURL(urlAnterior);

  const pdf = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
  const url = URL.createObjectURL(pdf);
  urlAnterior = url;

  const iframe = document.createElement("iframe");
  iframe.id = ID_IFRAME;
  iframe.title = "Impresión";
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "1px",
    height: "1px",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });

  iframe.onload = () => {
    // El visor de PDF termina de armarse un instante después del load.
    setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch {
        abrirOdescargar(url, nombre);
      }
    }, 300);
  };

  iframe.src = url;
  document.body.appendChild(iframe);
}
