"use client";
// Textarea que crece con lo que se escribe: siempre se ve todo el texto, sin barra de desplazamiento.
import { useLayoutEffect, useRef } from "react";

export default function AutoTextarea({ value, minRows = 2, style, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight no incluye el borde
    const borde = el.offsetHeight - el.clientHeight;
    el.style.height = `${el.scrollHeight + borde}px`;
  }, [value]);
  return <textarea ref={ref} rows={minRows} value={value} style={{ overflow: "hidden", resize: "none", ...style }} {...props} />;
}
