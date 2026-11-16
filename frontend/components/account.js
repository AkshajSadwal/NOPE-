"use client";

import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { LogOut, UserRound, X } from "lucide-react";
import { message } from "./messages";

export function Account({ info, close }) {
  const [tab, setTab] = useState("signin");
  const [profile, setProfile] = useState(null);
  const [alert, setAlert] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!info.user) return;
    const stop = new AbortController();
    fetch("/api/profile", { signal: stop.signal })
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then(setProfile).catch(() => { if (!stop.signal.aborted) setAlert("Couldn’t load your profile."); });
    return () => stop.abort();
  }, [info.user]);

  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setAlert("");
    try {
      if (info.user) {
        const response = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
        const result = await response.json();
        if (!response.ok) setAlert(message(result.error));
        else {
          setProfile({ ...profile, name: result.name });
          setAlert("Display name saved.");
        }
        return;
      }
      if (tab === "signup") {
        if (!values.name) delete values.name;
        const response = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
        if (!response.ok) { setAlert(message((await response.json()).error)); return; }
      }
      const result = await signIn("credentials", { username: values.username, password: values.password, redirect: false });
      if (result?.error) setAlert("Couldn’t sign in. Check your credentials and try again.");
      else window.location.assign(window.location.pathname + window.location.search);
    } catch { setAlert("The account service couldn’t complete your request."); }
    finally { setBusy(false); }
  }
  return <section className="panel account-panel">
    <button className="icon-button corner" onClick={close} aria-label="Close account"><X size={19} /></button>
    <UserRound className="accent" size={24} />
    <h1>{info.user ? "Your profile" : tab === "signup" ? "Create account" : "Sign in"}</h1>
    {!info.accounts && !info.user ? <p className="muted">Accounts are unavailable on this server. Guest play is open.</p> : null}
    {info.accounts && <form key={info.user ? profile?.name : tab} onSubmit={submit} className="form">
      {info.user ? <>
        <label>Display name<input name="name" defaultValue={profile?.name ?? info.user.name} minLength={2} maxLength={32} required /></label>
        <div className="stats">
          {["WIN", "DRAW", "LOSS"].map((key) => <div key={key}><strong>{profile?.stats ? profile.stats[key] ?? 0 : "—"}</strong><span>{key === "LOSS" ? "Losses" : key === "WIN" ? "Wins" : "Draws"}</span></div>)}
        </div>
      </> : <>
        <label>Username<input name="username" autoComplete="username" minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" required /></label>
        {tab === "signup" && <label>Display name <span className="muted">(optional)</span><input name="name" maxLength={32} /></label>}
        <label>Password<input name="password" type="password" minLength={12} maxLength={128} autoComplete={tab === "signup" ? "new-password" : "current-password"} required /></label>
      </>}
      <button className="button primary" disabled={busy}>{info.user ? "Save profile" : tab === "signup" ? "Create account" : "Sign in"}</button>
    </form>}
    {alert && <p className="inline-status" role="status">{alert}</p>}
    {info.user ? <button className="button secondary" onClick={() => signOut({ redirectTo: "/" })}><LogOut size={16} /> Sign out</button>
      : info.accounts && <>
        {info.google && <button className="button secondary" onClick={() => signIn("google", { redirectTo: window.location.pathname + window.location.search })}>Continue with Google</button>}
        <button className="text-button" onClick={() => { setTab(tab === "signup" ? "signin" : "signup"); setAlert(""); }}>
          {tab === "signup" ? "Already have an account? Sign in" : "New player? Create an account"}
        </button>
      </>}
    {!info.user && <button className="text-button" onClick={close}>Continue as guest</button>}
  </section>;
}
