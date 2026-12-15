"use client";
// Página propia para los enlaces que manda Firebase por correo (en vez de la página genérica de
// firebaseapp.com). Para que el correo apunte acá, en Firebase: Authentication > Templates >
// "Restablecimiento de contraseña" > Personalizar URL de acción = https://<dominio>/login/accion
// (lo hace scripts/email-templates.mjs). Firebase agrega ?mode=...&oobCode=...&continueUrl=...
//
// Modos: resetPassword (elegir contraseña nueva), verifyEmail y recoverEmail.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { KeyRound, CheckCircle2, AlertTriangle, LogIn, Mail } from "lucide-react";
import { verifyPasswordResetCode, confirmPasswordReset, applyActionCode, checkActionCode } from "firebase/auth";
import { auth } from "@/lib/firebase";
import Header from "@/components/Header/Header";
import PasswordInput from "@/components/PasswordInput/PasswordInput";
import styles from "../login.module.css";

const ERRORES = {
  "auth/expired-action-code": "El enlace venció (dura 1 hora). Pedí uno nuevo desde \"¿Olvidaste tu contraseña?\".",
  "auth/invalid-action-code": "El enlace no es válido o ya se usó. Pedí uno nuevo desde \"¿Olvidaste tu contraseña?\".",
  "auth/user-disabled": "Tu usuario tiene el servicio cortado. Hablá con el administrador.",
  "auth/user-not-found": "La cuenta ya no existe. Hablá con el administrador.",
  "auth/weak-password": "La contraseña es muy débil: usá al menos 8 caracteres, con letras y números.",
  "auth/network-request-failed": "No hay conexión con el servidor. Revisá tu internet y probá de nuevo.",
  "auth/too-many-requests": "Demasiados intentos. Esperá unos minutos y volvé a probar.",
};
const mensaje = (err) => ERRORES[err?.code] || `No se pudo completar. (código: ${err?.code || "desconocido"})`;

/** Requisitos visibles mientras se escribe */
function requisitos(p) {
  return [
    { ok: p.length >= 8, texto: "Al menos 8 caracteres" },
    { ok: /[a-zA-Z]/.test(p) && /\d/.test(p), texto: "Letras y números" },
  ];
}

function Restablecer({ codigo }) {
  const [estado, setEstado] = useState("verificando"); // verificando | listo | guardando | hecho | error
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");

  useEffect(() => {
    let cancel = false;
    auth.languageCode = "es";
    verifyPasswordResetCode(auth, codigo)
      .then((e) => { if (!cancel) { setEmail(e); setEstado("listo"); } })
      .catch((err) => { if (!cancel) { setError(mensaje(err)); setEstado("error"); } });
    return () => { cancel = true; };
  }, [codigo]);

  const reqs = requisitos(pass);
  const valida = reqs.every((r) => r.ok) && pass === pass2;

  const guardar = async (e) => {
    e.preventDefault();
    setError("");
    if (!reqs.every((r) => r.ok)) return setError("La contraseña no cumple los requisitos.");
    if (pass !== pass2) return setError("Las dos contraseñas no coinciden.");
    setEstado("guardando");
    try {
      await confirmPasswordReset(auth, codigo, pass);
      setEstado("hecho");
    } catch (err) {
      setError(mensaje(err));
      setEstado(err?.code === "auth/weak-password" ? "listo" : "error");
    }
  };

  if (estado === "verificando") return <p className={styles.subtitle}>Verificando el enlace…</p>;

  if (estado === "hecho") {
    return (
      <div className={styles.form}>
        <div className={`${styles.alert} ${styles.alertSuccess}`} role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>Listo. Tu contraseña se cambió. Ya podés entrar con la nueva.</span>
        </div>
        <Link href={`/login${email ? `?email=${encodeURIComponent(email)}` : ""}`} className={`${styles.btn} ${styles.btnPrimary}`}>
          <LogIn size={18} aria-hidden="true" /> Iniciar sesión
        </Link>
      </div>
    );
  }

  if (estado === "error") {
    return (
      <div className={styles.form}>
        <div className={`${styles.alert} ${styles.alertDanger}`} role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
        <Link href="/login?recuperar=1" className={`${styles.btn} ${styles.btnPrimary}`}>
          <Mail size={18} aria-hidden="true" /> Pedir un enlace nuevo
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={guardar} className={styles.form} noValidate>
      <p className={styles.subtitle}>
        Cuenta: <b>{email}</b>
      </p>
      <div className={styles.field}>
        <label htmlFor="nueva" className={styles.label}>Contraseña nueva</label>
        <PasswordInput id="nueva" className={styles.input} value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" autoFocus />
      </div>
      <ul className={styles.muted} style={{ margin: 0, paddingLeft: "1.1rem", fontSize: ".85rem" }}>
        {reqs.map((r) => (
          <li key={r.texto} style={{ color: r.ok ? "var(--cu-brand-400, #6fa17b)" : undefined }}>{r.ok ? "✓ " : ""}{r.texto}</li>
        ))}
      </ul>
      <div className={styles.field}>
        <label htmlFor="repetir" className={styles.label}>Repetí la contraseña</label>
        <PasswordInput id="repetir" className={styles.input} value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="new-password" />
        {pass2 && pass !== pass2 && <span className={styles.muted} style={{ color: "#f2a29d", fontSize: ".85rem" }}>No coinciden.</span>}
      </div>
      {error && (
        <div className={`${styles.alert} ${styles.alertDanger}`} role="alert"><span>{error}</span></div>
      )}
      <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={!valida || estado === "guardando"}>
        <KeyRound size={18} aria-hidden="true" />
        {estado === "guardando" ? "Guardando…" : "Guardar contraseña nueva"}
      </button>
    </form>
  );
}

function CodigoSimple({ modo, codigo }) {
  const [estado, setEstado] = useState("procesando");
  const [error, setError] = useState("");
  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        if (modo === "recoverEmail") await checkActionCode(auth, codigo);
        await applyActionCode(auth, codigo);
        if (!cancel) setEstado("hecho");
      } catch (err) {
        if (!cancel) { setError(mensaje(err)); setEstado("error"); }
      }
    })();
    return () => { cancel = true; };
  }, [modo, codigo]);

  if (estado === "procesando") return <p className={styles.subtitle}>Procesando…</p>;
  return (
    <div className={styles.form}>
      <div className={`${styles.alert} ${estado === "hecho" ? styles.alertSuccess : styles.alertDanger}`} role="status">
        <span>
          {estado === "hecho"
            ? modo === "verifyEmail" ? "Tu correo quedó verificado." : "Se restauró el correo anterior de tu cuenta. Te recomendamos cambiar la contraseña."
            : error}
        </span>
      </div>
      <Link href="/login" className={`${styles.btn} ${styles.btnPrimary}`}>
        <LogIn size={18} aria-hidden="true" /> Ir a iniciar sesión
      </Link>
    </div>
  );
}

function Accion() {
  const sp = useSearchParams();
  const modo = sp.get("mode");
  const codigo = sp.get("oobCode") || "";
  const titulo = modo === "resetPassword" ? "Crear contraseña nueva" : modo === "verifyEmail" ? "Verificar correo" : "Cuenta";

  return (
    <section className={styles.card} aria-labelledby="accion-title">
      <h1 id="accion-title" className={styles.title}>{titulo}</h1>
      {!codigo || !modo ? (
        <div className={styles.form}>
          <div className={`${styles.alert} ${styles.alertDanger}`} role="alert">
            <span>El enlace está incompleto. Abrilo directamente desde el correo o pedí uno nuevo.</span>
          </div>
          <Link href="/login" className={`${styles.btn} ${styles.btnPrimary}`}>Ir a iniciar sesión</Link>
        </div>
      ) : modo === "resetPassword" ? (
        <Restablecer codigo={codigo} />
      ) : (
        <CodigoSimple modo={modo} codigo={codigo} />
      )}
    </section>
  );
}

export default function AccionCuentaPage() {
  return (
    <div className={styles.wrapper}>
      <Header />
      <main className={styles.main}>
        <Suspense fallback={null}>
          <Accion />
        </Suspense>
      </main>
      <footer className={styles.footer}>© {new Date().getFullYear()} Clínica de la Unión S.A.</footer>
    </div>
  );
}
