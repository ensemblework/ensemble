"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SignOutButton } from "../account/sign-out";
import { useCallback, useEffect, useRef, useState } from "react";
import { PASSWORD_RULE, passwordProblem } from "@ensemble/shared-types";
import { hasModule } from "@ensemble/shared-types/modules";
import { DESK_IDS, DESKS, MARKET_ID } from "@/components/desk/desks";
import { PasswordField } from "@/components/password-field";
import { ProfileForm } from "@/components/profile-form";
import { useToast } from "@/components/toast";
import { api, HUB_API } from "@/lib/api";
import { clearBrowserTabSession } from "@/lib/tab-session";
import { showAppAccountScreen } from "@/lib/native-app";
import { Modal } from "./modal";
import { BrandLogo } from "../connectors/brand-logo";
import { SectionCard, SettingRow, Toggle } from "../ui";
import { markUnsaved } from "./unsaved";
import { confirmHandwritingOff } from "../handwriting/consent";
import { DRAWING_STYLE_QUERY, drawingStyleApi } from "@/lib/api-draw-style";

export function AccountSection() {
  const toast = useToast();
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const error = query.get("error");
    if (error) toast(error, { tone: "error" });
    if (query.get("linked")) toast("Login method linked.", { tone: "ok" });
    if (error || query.get("linked")) {
      query.delete("error");
      query.delete("linked");
      const rest = query.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
    }
  }, [toast]);
  const client = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell });
  const devTools = shell.data?.devTools === true;
  const history = useQuery({ queryKey: ["template-history"], queryFn: api.templateHistory, enabled: devTools });
  const revert = useMutation({
    mutationFn: () => api.revertTemplate(),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["shell"] });
      await client.invalidateQueries({ queryKey: ["layout"] });
      await client.invalidateQueries({ queryKey: ["settings"] });
      await client.invalidateQueries({ queryKey: ["template-history"] });
      toast("Reverted. Your tasks stay.", { tone: "ok" });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const useDefault = useMutation({
    mutationFn: () => api.applyTemplate("default"),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["shell"] });
      await client.invalidateQueries({ queryKey: ["layout"] });
      await client.invalidateQueries({ queryKey: ["settings"] });
      await client.invalidateQueries({ queryKey: ["template-history"] });
      toast("Default is on. Your tasks stay.", { tone: "ok" });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [repeatError, setRepeatError] = useState<string | null>(null);
  const [securityPassword,setSecurityPassword]=useState("");
  const [unlinking,setUnlinking]=useState<string|null>(null);
  // Mutation state reaches the button a render later; these refuse a second click in between.
  const profileBusy = useRef(false);
  const passwordBusy = useRef(false);
  const profileDirty = useCallback((dirty: boolean) => markUnsaved("profile", dirty), []);
  useEffect(() => markUnsaved("password", Boolean(password || repeat)), [password, repeat]);
  useEffect(
    () => () => {
      markUnsaved("profile", false);
      markUnsaved("password", false);
    },
    [],
  );
  const profileSave = useMutation({
    mutationFn: api.updateProfile,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["me"] });
      await client.invalidateQueries({ queryKey: ["shell"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const save = useMutation({
    mutationFn: (data: { name?: string; password?: string; current?: string }) => api.updateMe(data),
    onSuccess: async () => {
      setPasswordOpen(false);
      setCurrent("");
      setPassword("");
      setRepeat("");
      await client.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  // "Let Ensemble's AI read and learn my handwriting" (docs/stylus-drawing-build.md, D6): the account's own, off by default.
  const handwriting = useMutation({
    mutationFn: (on: boolean) => api.updateMe({ handwritingAi: on }),
    onSuccess: (result, on) => {
      client.setQueryData<Awaited<ReturnType<typeof api.me>>>(["me"], (old) => (old ? { ...old, user: { ...old.user, ...result.user } } : old));
      if (!on) void client.invalidateQueries({ queryKey: DRAWING_STYLE_QUERY });
      toast(on ? "Ensemble's AI can now read your handwriting." : "Turned off. What was read of your handwriting, and the handwriting you taught, is deleted.", { tone: "ok" });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  // Off deletes the handwriting taught in Settings › Handwriting: with some saved, it asks first, as that tab does.
  // If what is saved cannot be read, it asks anyway.
  const [checkingOff, setCheckingOff] = useState(false);
  const switchHandwriting = async (on: boolean) => {
    if (!on && hasModule(me.data?.modules, "drawings")) {
      setCheckingOff(true);
      const saved = await client
        .fetchQuery({ queryKey: DRAWING_STYLE_QUERY, queryFn: drawingStyleApi.get, staleTime: 0 })
        .then((view) => view.profile !== null, () => true)
        .finally(() => setCheckingOff(false));
      if (!(await confirmHandwritingOff({ saved }))) return;
    }
    handwriting.mutate(on);
  };
  const needsCurrent = me.data?.user.hasPassword !== false;
  const changePassword = () => {
    if (passwordBusy.current) return;
    const problem = passwordProblem(password);
    const mismatch = !problem && repeat !== password ? "The two passwords don't match." : null;
    setPasswordError(problem);
    setRepeatError(mismatch);
    if (problem || mismatch || (needsCurrent && !current)) return;
    passwordBusy.current = true;
    save.mutate({ password, current: current || undefined }, { onSettled: () => { passwordBusy.current = false; } });
  };
  const identities = useQuery({ queryKey: ["auth-identities"], queryFn: api.identities, enabled: me.data?.via === "session" });
  const unlink = useMutation({
    mutationFn: (provider: string) => api.unlinkIdentity(provider, securityPassword || undefined),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["auth-identities"] }); setUnlinking(null);setSecurityPassword(""); },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  const exported = useMutation({
    mutationFn: api.exportAccount,
    onSuccess: (data) => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "ensemble-data.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  if (!me.data) return null;
  const local = me.data.via === "bypass" || me.data.via === "desktop";
  const localOnly = Boolean(me.data.localOnly);
  return (
    <SectionCard
      title="Account"
      info={localOnly ? "No account, and Ensemble's servers are never used. Moving to your Ensemble account adds this computer's data to it and keeps it in sync with the web app and your other devices. That move happens once." : undefined}
      description={
        localOnly
          ? "Everything stays on this computer."
          : local
            ? "You’re using Ensemble on this computer."
            : `Signed in as ${me.data.user.email}.`
      }
      actions={
        localOnly ? (
          <button type="button" className="btn-primary" onClick={() => void showAppAccountScreen()}>
            Move to your Ensemble account
          </button>
        ) : local ? (
          <a className="btn-primary" href="/signup">
            Create account
          </a>
        ) : (
          <SignOutButton />
        )
      }
    >
      {devTools ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5">
        <div>
          <div className="text-[13px] font-medium">{shell.data?.templateName ?? "Default"}</div>
          <p className="text-[12.5px] text-muted">The layout and modules on this account. Switching back does not delete tasks.</p>
        </div>
        {devTools ? (
          <button
            type="button"
            className="btn"
            disabled={useDefault.isPending || !shell.data?.activeTemplateId || shell.data.activeTemplateId === "default"}
            onClick={() => useDefault.mutate()}
          >
            Use Default
          </button>
        ) : null}
      </div> : null}
      {devTools && history.data?.history.length ? (
        <ul className="mb-4 divide-y divide-line rounded-xl border border-line">
          {history.data.history.map((row, index) => (
            <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
              <span>
                {row.name}
                <span className="ml-2 text-[12px] text-muted">{new Date(row.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
              </span>
              {index === 0 ? (
                <button type="button" className="btn" disabled={revert.isPending} onClick={() => revert.mutate()}>
                  Revert
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {devTools ? (
        <div id="developer" className="mb-4 scroll-mt-6">
          <div className="mb-2 text-[13px] font-medium">Developer · switch desk</div>
          <div className="flex flex-wrap gap-1.5">
            {DESK_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className="btn"
                onClick={() => {
                  void api.applyTemplate(MARKET_ID[id]).then(() => {
                    window.location.href = "/today?apply=1";
                  });
                }}
              >
                {DESKS[id].name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {local ? null : (
        <div className="space-y-5">
          <div className="rounded-xl border border-line p-3">
            <h3 className="text-[13px] font-medium">Profile</h3>
            <p className="mt-1 text-[12px] text-muted">These details personalize setup. Only your name is required.</p>
            <div className="mt-3">
              <ProfileForm
                initial={{ name: me.data.user.name, profile: me.data.user.profile }}
                submitLabel="Save profile"
                pending={profileSave.isPending}
                requireChange
                onDirtyChange={profileDirty}
                onSubmit={(values) => {
                  if (profileBusy.current) return;
                  profileBusy.current = true;
                  profileSave.mutate(values, { onSettled: () => { profileBusy.current = false; } });
                }}
              />
            </div>
          </div>
          <Modal open={passwordOpen} onClose={() => { setPasswordOpen(false); setCurrent(""); setPassword(""); setRepeat(""); setPasswordError(null); setRepeatError(null); }} title={needsCurrent ? "Change password" : "Add a password"} width={480}>
          <form
            className="space-y-3"
            data-password-form
            onSubmit={(event) => {
              event.preventDefault();
              changePassword();
            }}
          >
            <p className="mt-1 text-[12px] text-muted">{PASSWORD_RULE} Other devices are signed out when it changes.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {needsCurrent ? (
                <PasswordField className="sm:col-span-2" label="Current password" autoComplete="current-password" maxLength={256} value={current} onChange={setCurrent} />
              ) : null}
              <PasswordField
                label="New password"
                autoComplete="new-password"
                maxLength={256}
                value={password}
                onChange={(value) => {
                  setPassword(value);
                  setPasswordError(null);
                  if (repeatError && value === repeat) setRepeatError(null);
                }}
                onBlur={() => setPasswordError(password ? passwordProblem(password) : null)}
                error={passwordError}
              />
              <PasswordField
                label="Confirm new password"
                autoComplete="new-password"
                maxLength={256}
                value={repeat}
                onChange={(value) => {
                  setRepeat(value);
                  setRepeatError(null);
                }}
                onBlur={() => setRepeatError(repeat && repeat !== password ? "The two passwords don't match." : null)}
                error={repeatError}
              />
            </div>
            {save.error ? <p role="alert" className="mt-2 text-[13px] text-danger">{save.error.message}</p> : null}
            <button type="submit" className="btn-primary mt-3" disabled={save.isPending || !password || !repeat || (needsCurrent && !current)}>
              {save.isPending ? "Saving..." : "Save password"}
            </button>
          </form>
          </Modal>
        </div>
      )}
      {hasModule(me.data.modules, "drawings") || me.data.user.handwritingAi ? (
        <div className="mt-3 divide-y divide-[var(--line)]">
          <SettingRow
            title="Let Ensemble's AI read and learn my handwriting"
            description="Agents always read your typed text and the marks you make on it. With this on, they also read your handwriting when you or your node asks about a page, with your Automations model, and show it as uncertain. Turning it off deletes what was read and the handwriting you taught or Ensemble learned (Settings › Handwriting); answers already given in chats keep what they quoted."
          >
            <Toggle
              label="Let Ensemble's AI read and learn my handwriting"
              checked={me.data.user.handwritingAi === true}
              disabled={handwriting.isPending || checkingOff}
              onChange={(on) => void switchHandwriting(on)}
            />
          </SettingRow>
        </div>
      ) : null}
      {!local ? (
        <div className="mt-3 divide-y divide-[var(--line)]">
          <SettingRow title="Password" description={needsCurrent ? "Other devices are signed out when it changes." : "You sign in with a linked login. Add a password to sign in without it."}>
            <button type="button" className="btn" data-jump-label="Change password" disabled={save.isPending} onClick={() => setPasswordOpen(true)}>{needsCurrent ? "Change password" : "Add a password"}</button>
          </SettingRow>
          {identities.error || identities.data?.providers.length ? (
            <SettingRow
              title="Linked login methods"
              info="Sign-in methods do not connect mail or repositories. Changes may require a recent sign-in."
              description={identities.error ? <span role="alert">{identities.error.message}</span> : "Other ways to sign in to this account."}
            >
              <div className="flex flex-wrap justify-end gap-2">
                {identities.data?.providers.map((provider) => {
                  const linked = identities.data.identities.some((identity) => identity.provider === provider);
                  const label = provider === "github" ? "GitHub" : provider === "google" ? "Google" : "Microsoft";
                  const last = !me.data.user.hasPassword && identities.data.identities.length <= 1;
                  return linked ? (
                    <button key={provider} type="button" className="btn" title={last ? "Add a password first, so you can still sign in." : undefined} disabled={unlink.isPending || last} onClick={() => {setSecurityPassword("");setUnlinking(provider);}}><BrandLogo id={provider} size={18} />Unlink {label}</button>
                  ) : <a key={provider} href={`${HUB_API}/api/auth/oauth/${provider}/start?link=1`} className="btn"><BrandLogo id={provider} size={18} />Link {label}</a>;
                })}
              </div>
            </SettingRow>
          ) : null}
          <SettingRow title="Export account data" description="Your data as JSON. Never API tokens, connector secrets or model keys.">
            <button type="button" className="btn" data-jump-label="Export account data" disabled={exported.isPending} onClick={() => exported.mutate()}>{exported.isPending ? "Exporting…" : "Export (JSON)"}</button>
          </SettingRow>
        </div>
      ) : null}
      <Modal open={Boolean(unlinking)} onClose={()=>{setUnlinking(null);setSecurityPassword("");}} title="Remove this sign-in method?" width={440}><p className="mb-3 text-[13px] text-muted">Your work stays in Ensemble. You can sign in with your other methods.</p>{me.data.user.hasPassword ? <PasswordField label="Password to remove this method" autoComplete="current-password" value={securityPassword} onChange={setSecurityPassword}/> : <p className="text-[13px] text-muted">For an older session, sign in again before removing a login method.</p>}<div className="mt-4 flex justify-end gap-2"><button className="btn" onClick={()=>setUnlinking(null)}>Cancel</button><button className="btn btn-danger" disabled={unlink.isPending||(me.data.user.hasPassword&&!securityPassword)} onClick={()=>unlinking&&unlink.mutate(unlinking)}>Remove method</button></div></Modal>
    </SectionCard>
  );
}

export function DeleteAccountSection() {
  const client = useQueryClient();
  const toast = useToast();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const deletion = useMutation({
    mutationFn: () => api.deleteAccount(password || undefined),
    onSuccess: () => { clearBrowserTabSession(); client.clear(); window.location.href = "/signup"; },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  if (!me.data || me.data.via === "bypass" || me.data.via === "desktop") return null;
  const close = () => { if (!deletion.isPending) { setOpen(false); setConfirmation(""); setPassword(""); } };
  return (
    <div className="py-1">
      <SettingRow title="Delete account" description="Your hosted account and every space in it. Paired computers are revoked; files on them stay.">
        <button type="button" className="btn border-danger/50 text-danger" onClick={() => setOpen(true)}>Delete account…</button>
      </SettingRow>
      <Modal open={open} onClose={close} title="Delete your account?" width={440}>
        <p className="text-[13px] leading-5 text-muted">This cannot be undone. Hosted data is removed and paired devices are revoked; files on your computer stay. Stop active runs first.</p>
        <label className="mt-4 block text-[13px]">Type DELETE to confirm
          <input aria-label="Type DELETE to confirm" className="field mt-1 w-full" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" />
        </label>
        {me.data.user.hasPassword ? <PasswordField className="mt-3" label="Password to delete account" autoComplete="current-password" value={password} onChange={setPassword} /> : <p className="mt-3 text-[12px] text-muted">Sign in again if your session is older than 10 minutes.</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn" disabled={deletion.isPending} onClick={close}>Cancel</button>
          <button type="button" className="btn text-danger" disabled={confirmation !== "DELETE" || (me.data.user.hasPassword && !password) || deletion.isPending} onClick={() => deletion.mutate()}>
            {deletion.isPending ? "Deleting…" : "Permanently delete account"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
