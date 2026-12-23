import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutDashboard,
  Activity,
  TriangleAlert,
  ChartNoAxesCombined,
  History,
  Users,
  Wallet,
  LogOut,
  RefreshCw,
  ArrowRight,
  Menu,
  Building2,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import {
  Overview,
  Monitors,
  Incidents,
  Availability,
  Events,
  Team,
  Billing,
} from "./modules.jsx";

const pages = {
  overview: ["Overview", LayoutDashboard, Overview],
  monitors: ["Monitors", Activity, Monitors],
  incidents: ["Incidents", TriangleAlert, Incidents],
  trend: ["Availability", ChartNoAxesCombined, Availability],
  activity: ["Activity", History, Events],
  team: ["Team", Users, Team],
  billing: ["Billing", Wallet, Billing],
};
let returningFromBilling = location.hash === "#billing-return";
if (returningFromBilling) history.replaceState(null, "", "#billing");
const params = new URLSearchParams(location.hash.slice(1));
const purpose = ["reset", "verify"].find((key) => params.has(key));
if (purpose) history.replaceState(null, "", location.pathname);
function Brand() {
  return (
    <a className="brand" href="#overview">
      <img src="/relay.svg" width="34" height="34" alt="" />
      EndpointRelay
    </a>
  );
}
const actions = {
  login: "Sign in",
  create: "Create workspace",
  join: "Join with invitation",
  forgot: "Forgot password",
  resend: "Resend verification",
  reset: "Set new password",
  verify: "Verify email",
};
function Access({ run, api, load, error, busy, emailEnabled, clearError }) {
  const [mode, setMode] = useState(purpose || "login");
  const [notice, setNotice] = useState("");
  function submit(e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    if (mode === "reset") {
      if (data.password !== data.confirm) {
        const field = e.currentTarget.elements.confirm;
        field.setCustomValidity("Passwords must match.");
        field.reportValidity();
        field.setCustomValidity("");
        return;
      }
      delete data.confirm;
    }
    if (mode === "create") data.demo = data.demo === "on";
    if (mode === purpose) data.token = params.get(mode);
    run(async () => {
      const result = await api(
        ["create", "join"].includes(mode) ? "register" : mode,
        "POST",
        data,
      );
      if (
        result.pending ||
        ["forgot", "resend", "verify", "reset"].includes(mode)
      ) {
        setNotice(
          result.deliveryFailed
            ? "Workspace created, but the email provider did not confirm delivery. Wait one minute, then select Resend verification."
            : result.pending
              ? "Verify your email to sign in. Use Resend verification for a fresh link."
              : mode === "reset"
                ? "Password changed. Sign in again."
                : mode === "verify"
                  ? "Verified. Sign in to continue."
                  : "Check your inbox if the account is eligible.",
        );
        if (mode === purpose) params.delete(mode);
        e.target.reset();
        setMode("login");
        return;
      }
      await load();
    });
  }
  return (
    <main className="access">
      <section>
        <Brand />
        <div>
          <h1>
            Stay ahead of
            <br />
            the next outage.
          </h1>
          <p>
            Monitor your APIs, investigate failures and track recovery in one
            workspace.
          </p>
        </div>
        <small>Monitor. Detect. Automate. Resolve.</small>
      </section>
      <form onSubmit={submit} key={mode}>
        <h2>{actions[mode]}</h2>
        <label>
          Action
          <select
            id="mode"
            value={mode}
            onChange={(e) => {
              clearError();
              setMode(e.target.value);
              setNotice("");
            }}
          >
            {Object.entries(actions)
              .filter(
                ([key]) =>
                  (emailEnabled || !["forgot", "resend"].includes(key)) &&
                  (!["reset", "verify"].includes(key) ||
                    (key === purpose && params.has(key))),
              )
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        {emailEnabled === false && (
          <small>
            Local workspace · Email verification and password recovery are
            unavailable on this installation.
          </small>
        )}
        {mode === "create" && (
          <>
            <label>
              Workspace name
              <input name="workspace" maxLength="80" required />
            </label>
            <label className="check">
              <input type="checkbox" name="demo" />
              Include 24 hours of simulated service data
            </label>
          </>
        )}
        {mode === "join" && (
          <label>
            Invitation code
            <input name="invite" required />
          </label>
        )}
        {!["reset", "verify"].includes(mode) && (
          <label>
            Email
            <input type="email" name="email" autoComplete="username" required />
          </label>
        )}
        {!["forgot", "resend", "verify"].includes(mode) && (
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              minLength="12"
              maxLength="256"
              placeholder="At least 12 characters"
              required
            />
          </label>
        )}
        {mode === "reset" && (
          <label>
            Confirm new password
            <input
              type="password"
              name="confirm"
              autoComplete="new-password"
              required
              onInput={(e) => e.currentTarget.setCustomValidity("")}
            />
          </label>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {actions[mode]}
          <ArrowRight size={17} />
        </button>
        {mode === "login" && (
          <>
            {emailEnabled && (
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setNotice("");
                  setMode("forgot");
                }}
              >
                Forgot password?
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                clearError();
                setNotice("");
                setMode("create");
              }}
            >
              Create a workspace
            </button>
          </>
        )}
      </form>
    </main>
  );
}
function App() {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [menu, setMenu] = useState(false);
  const [route, setRoute] = useState(location.hash.slice(1));
  const [emailEnabled, setEmailEnabled] = useState(null);
  const [notice, setNotice] = useState("");
  const lock = useRef(false),
    userId = useRef(null);
  async function api(path, method = "GET", body) {
    const headers = { "Content-Type": "application/json" };
    if (userId.current) headers["X-Relay-User"] = String(userId.current);
    const res = await fetch("/api/" + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    }).catch(() => {
      throw Error(
        "Connection interrupted. Refresh to check the latest state before retrying.",
      );
    });
    if (res.status === 401 && userId.current) {
      location.reload();
      throw Error("Session expired");
    }
    const result = await res.json().catch(() => {
      throw Error(
        "Unexpected server response. Check the launcher and refresh.",
      );
    });
    if (!res.ok) throw Error(result.error || "Request failed");
    return result;
  }
  async function load() {
    const user = await api("me");
    if (!user) {
      userId.current = null;
      setData(null);
      return;
    }
    userId.current = user.id;
    if (returningFromBilling && user.role === "owner" && user.billing) {
      returningFromBilling = false;
      try {
        user.status = (
          await api("billing", "POST", { action: "refresh" })
        ).status;
      } catch {
        setError(
          "Could not refresh your subscription. Use Update status in Billing.",
        );
      }
    }
    const [dashboard, events, members] = await Promise.all([
      api("dashboard"),
      api("activity"),
      api("team"),
    ]);
    setData({ ...dashboard, user, events, members, updated: Date.now() });
  }
  async function run(fn, background = false) {
    if (lock.current) {
      if (!background)
        setError(
          "An update is in progress. Please try again when it finishes.",
        );
      return;
    }
    lock.current = true;
    if (!background) setBusy(true);
    if (!background) {
      setError("");
      setNotice("");
    }
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const change = (path, method = "POST", body, message) =>
    run(async () => {
      await api(path, method, body);
      if (message) setNotice(message);
      await load();
    });
  useEffect(() => {
    api("features")
      .then((r) => setEmailEnabled(r.email))
      .catch(() => setEmailEnabled(false));
    if (!purpose) run(load);
    function navigate() {
      if (/^#(verify=|reset=|billing-return$)/.test(location.hash)) {
        location.reload();
        return;
      }
      setNotice("");
      setRoute(location.hash.slice(1));
      setMenu(false);
      setError("");
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", navigate);
    const timer = setInterval(() => {
      if (
        userId.current &&
        !document.hidden &&
        !document.querySelector("dialog[open]")
      )
        run(load, true);
    }, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("hashchange", navigate);
    };
  }, []);
  if (!data)
    return (
      <Access
        {...{
          api,
          load,
          run,
          error,
          busy,
          emailEnabled,
          clearError: () => setError(""),
        }}
      />
    );
  const { user } = data;
  const active =
    Object.hasOwn(pages, route) &&
    (route !== "billing" || user.role === "owner")
      ? route
      : "overview";
  const [title, , Page] = pages[active];
  return (
    <div className="shell">
      <aside className={menu ? "open" : ""}>
        <Brand />
        <div className="workspace">
          <Building2 size={18} />
          <div>
            <small>Workspace</small>
            <strong>{user.name}</strong>
          </div>
        </div>
        <nav>
          <small>Monitoring</small>
          {Object.entries(pages).map(([key, [name, Icon]]) =>
            key === "billing" && user.role !== "owner" ? null : (
              <React.Fragment key={key}>
                {key === "team" && <small>Administration</small>}
                <a
                  href={"#" + key}
                  aria-current={key === active ? "page" : undefined}
                  onClick={() => setMenu(false)}
                >
                  <Icon size={18} />
                  {name}
                  {key === "incidents" &&
                    data.incidents.some((i) => !i.resolved_at) && (
                      <b aria-hidden="true">
                        {data.incidents.filter((i) => !i.resolved_at).length}
                      </b>
                    )}
                </a>
              </React.Fragment>
            ),
          )}
        </nav>
        <footer>
          <small>
            {user.email} · {user.role}
          </small>
          <button
            onClick={() =>
              run(async () => {
                await api("logout", "POST");
                history.replaceState(null, "", location.pathname);
                location.reload();
              })
            }
          >
            <LogOut size={16} />
            Sign out
          </button>
        </footer>
      </aside>
      <main className="content">
        <header>
          <button
            className="toggle"
            aria-expanded={menu}
            aria-label="Toggle navigation"
            onClick={() => setMenu(!menu)}
          >
            <Menu size={20} />
          </button>
          <h1>{title}</h1>
          <small className="updated">
            Updated {new Date(data.updated).toLocaleTimeString()}
          </small>
          <button disabled={busy} onClick={() => run(load)}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </header>
        {(error || notice) && (
          <div className="feedback">
            <p role={error ? "alert" : "status"}>{error || notice}</p>
            <button
              onClick={() => {
                setError("");
                setNotice("");
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        <fieldset className="workspace-page" disabled={busy}>
          <Page
            key={active}
            {...{
              data,
              api,
              run,
              load,
              change,
              busy,
              setNotice,
              readOnly: user.role === "viewer",
            }}
          />
        </fieldset>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
