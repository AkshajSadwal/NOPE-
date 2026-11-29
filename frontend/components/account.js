"use client";

import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { Eye, EyeOff, LogOut, UserRound, X } from "lucide-react";
import Link from "next/link";
import { message } from "./messages";

function redirectAfterAuth() {
  const url = new URL(window.location.href);
  url.searchParams.delete("signin");
  url.searchParams.delete("error");
  return url.pathname + url.search;
}

export function Account({ info, close, disconnectIdle, onNameChange }) {
  const [tab, setTab] = useState("signin");
  const [profile, setProfile] = useState(null);
  const [alert, setAlert] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState(info.user?.name ?? "");
  const [dataAction, setDataAction] = useState("export");
  const googleAccount = info.user?.kind === "google";
  const accountId = info.user?.id;
  const signingUp = !info.user && tab === "signup";
  useEffect(() => {
    if (!accountId) return;
    const stop = new AbortController();
    fetch("/api/profile", { signal: stop.signal })
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then((value) => { if (!stop.signal.aborted) setProfile(value); })
      .catch(() => { if (!stop.signal.aborted) setAlert("Couldn’t load your profile."); });
    return () => stop.abort();
  }, [accountId]);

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
          setProfile((current) => ({ ...current, name: result.name }));
          setDisplayName(result.name);
          onNameChange(result.name);
          disconnectIdle();
          setAlert("Display name saved.");
        }
        return;
      }
      if (!disconnectIdle()) { setAlert("Leave your room before changing accounts."); return; }
      if (signingUp) {
        if (values.password !== values.confirmPassword) { setAlert(message("CONFIRM_PASSWORD")); return; }
        const response = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
        if (!response.ok) { setAlert(message((await response.json()).error)); return; }
      }
      const result = await signIn("credentials", { username: values.username, password: values.password,
        redirect: false, redirectTo: redirectAfterAuth() });
      if (!result?.ok || result.error) {
        if (signingUp) setTab("signin");
        setAlert(signingUp ? "Account created. Sign in with your new credentials." : "Couldn’t sign in. Check your credentials and try again.");
      } else window.location.replace(redirectAfterAuth());
    } catch { setAlert("The account service couldn’t complete your request."); }
    finally { setBusy(false); }
  }

  async function manageAccount(event) {
    event.preventDefault();
    if (!disconnectIdle()) { setAlert("Leave your room before changing accounts."); return; }
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setAlert("");
    try {
      const response = await fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: dataAction, ...values }) });
      if (!response.ok) { setAlert(message((await response.json()).error)); return; }
      if (dataAction === "export") {
        const url = URL.createObjectURL(await response.blob());
        const download = document.createElement("a");
        download.href = url;
        download.download = "nope-account.json";
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        form.reset();
        setAlert("Account data exported.");
      } else {
        await signOut({ redirect: false });
        if (dataAction === "delete") window.location.replace("/");
        else window.location.replace("/?signin=1");
      }
    } catch { setAlert("The account service couldn’t complete your request."); }
    finally { setBusy(false); }
  }

  async function confirmGoogleIdentity() {
    if (!disconnectIdle()) { setAlert("Leave your room before changing accounts."); return; }
    setBusy(true);
    setAlert("");
    try {
      const redirectTo = new URL(redirectAfterAuth(), window.location.origin);
      redirectTo.searchParams.set("signin", "1");
      await signIn("google", { redirectTo: redirectTo.href }, { prompt: "select_account",
        claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }) });
    } catch { setAlert("Google sign-in couldn’t start."); }
    finally { setBusy(false); }
  }

  async function changeSession(google) {
    if (!disconnectIdle()) { setAlert("Leave your room before changing accounts."); return; }
    setBusy(true);
    setAlert("");
    try {
      if (google) await signIn("google", { redirectTo: redirectAfterAuth() });
      else {
        await signOut({ redirect: false, redirectTo: redirectAfterAuth() });
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (!response.ok || (await response.json())?.user) throw new Error("Session still active");
        window.location.replace(redirectAfterAuth());
      }
    } catch {
      setAlert(google ? "Google sign-in couldn’t start." : "Couldn’t confirm sign-out. Try again.");
    } finally { setBusy(false); }
  }
  return <section className="panel account-panel">
    <button className="icon-button corner" onClick={close} disabled={busy} aria-label="Close account"><X size={19} /></button>
    <UserRound className="accent" size={24} />
    <h1>{info.user ? "Your profile" : tab === "signup" ? "Create account" : "Sign in"}</h1>
    {!info.accounts && !info.user ? <p className="muted">Accounts are unavailable on this server. Guest play is open.</p> : null}
    {info.accounts && !info.loading && <form key={accountId ?? tab} onSubmit={submit} className="form" aria-busy={busy}>
      {info.user ? <>
        {profile?.username && <p className="muted">Username <strong>@{profile.username}</strong></p>}
        <label>Nickname<input name="name" autoComplete="nickname" value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={32} required /></label>
        <div className="stats">
          {["WIN", "DRAW", "LOSS"].map((key) => <div key={key}><strong>{profile?.stats ? profile.stats[key] ?? 0 : "—"}</strong><span>{key === "LOSS" ? "Losses" : key === "WIN" ? "Wins" : "Draws"}</span></div>)}
        </div>
      </> : <>
        <label>Username<input name="username" autoComplete="username" minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" required /></label>
        {signingUp && <label>Nickname<input name="name" autoComplete="nickname" minLength={2} maxLength={32} required /></label>}
        <div className="account-password">
          <label>Password<input name="password" type={showPassword ? "text" : "password"} minLength={signingUp ? 12 : undefined}
            maxLength={128} autoComplete={signingUp ? "new-password" : "current-password"}
            aria-describedby={signingUp ? "password-requirements" : undefined} required /></label>
          <button className="icon-button" type="button" aria-label={showPassword ? "Hide passwords" : "Show passwords"}
            aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {signingUp && <>
          <p id="password-requirements" className="muted">Use at least 12 characters.</p>
          <label>Confirm password<input name="confirmPassword" type={showPassword ? "text" : "password"}
            minLength={12} maxLength={128} autoComplete="new-password" required /></label>
        </>}
      </>}
      <button className="button primary" disabled={busy}>{busy ? "Please wait…" : info.user ? "Save nickname" : signingUp ? "Create account" : "Sign in"}</button>
    </form>}
    {info.user && <details>
      <summary>Account data and security</summary>
      {googleAccount && !info.googleFreshProof
        ? <p>Account export and deletion require verified Google reauthentication, which is unavailable on this server.</p>
        : <form key={dataAction} className="form" onSubmit={manageAccount}>
          <label>Action<select value={dataAction} onChange={(event) => setDataAction(event.target.value)} disabled={busy}>
            <option value="export">Export account data</option>
            {!googleAccount && <option value="change-password">Change password</option>}
            <option value="delete">Delete account</option>
          </select></label>
          {googleAccount
            ? <button className="button secondary" type="button" disabled={busy} onClick={confirmGoogleIdentity}>Verify with Google</button>
            : <label>Current password<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label>}
          {dataAction === "change-password" && <label>New password<input name="newPassword" type="password"
            autoComplete="new-password" minLength={12} maxLength={128} required /></label>}
          {dataAction === "delete" && <label>Type DELETE to permanently remove this account and its statistics
            <input name="confirm" autoComplete="off" pattern="DELETE" required /></label>}
          <button className="button secondary" disabled={busy}>
            {dataAction === "export" ? "Download my data" : dataAction === "delete" ? "Delete my account" : "Save new password"}
          </button>
        </form>}
    </details>}
    <Link href="/privacy">Privacy and account data</Link>
    {alert && <p className="inline-status" role="status">{alert}</p>}
    {info.user ? <button className="button secondary" disabled={busy} onClick={() => changeSession(false)}><LogOut size={16} /> Sign out</button>
      : info.accounts && <>
        {info.google && <button className="button secondary" disabled={busy} onClick={() => changeSession(true)}>Continue with Google</button>}
        <button className="text-button" disabled={busy} onClick={() => { setTab(tab === "signup" ? "signin" : "signup"); setAlert(""); setShowPassword(false); }}>
          {tab === "signup" ? "Already have an account? Sign in" : "New player? Create an account"}
        </button>
      </>}
    {!info.user && <button className="text-button" disabled={busy} onClick={close}>Continue as guest</button>}
  </section>;
}
