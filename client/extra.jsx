import React, { useState } from "react";
import { Download } from "lucide-react";
const date = (value) => new Date(value).toLocaleString();
const status = (i) =>
  i.resolved_at ? "Resolved" : i.acknowledged_at ? "Acknowledged" : "Open";
export function Incidents({ data, change, readOnly }) {
  const [query, setQuery] = useState("");
  const rows = data.incidents.filter((i) =>
    ("#" + i.id + " " + i.name + " " + status(i))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <label className="sub">
        Search recent incidents
        <input
          type="search"
          placeholder="Monitor, number or status"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div id="incidents">
        {rows.map((i) => (
          <article className="panel" key={i.id}>
            <div className="row">
              <h2>
                #{i.id} · {i.name}
              </h2>
              <span className={"badge " + status(i).toLowerCase()}>
                {status(i)}
              </span>
            </div>
            {!i.resolved_at && (
              <p>
                Two consecutive successful checks resolve this incident.{" "}
                <a href="#monitors">Inspect monitors</a>
              </p>
            )}
            <p>Opened {date(i.opened_at)}</p>
            {i.acknowledged_at && <p>Acknowledged {date(i.acknowledged_at)}</p>}
            {i.resolved_at && <p>Resolved {date(i.resolved_at)}</p>}
            {!readOnly && status(i) === "Open" && (
              <button
                className="primary"
                onClick={() =>
                  change(
                    "incidents/" + i.id + "/acknowledge",
                    "POST",
                    undefined,
                    "Incident #" + i.id + " acknowledged.",
                  )
                }
              >
                Acknowledge
              </button>
            )}
          </article>
        ))}
        {!rows.length && (
          <p>
            {data.incidents.length
              ? "No matching incidents"
              : "No incidents yet"}
          </p>
        )}
      </div>
    </>
  );
}
export function Availability({ data }) {
  const [source, setSource] = useState("all");
  const rows = data.trend.filter(
    (r) =>
      source === "all" || (r.simulated ? "simulation" : "https") === source,
  );
  function download() {
    const lines = [
      "hour_utc,source,samples,availability_percent",
      ...rows.map((r) =>
        [
          new Date(r.hour).toISOString(),
          r.simulated ? "simulation" : "https",
          r.samples,
          r.availability,
        ].join(","),
      ),
    ];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv" }),
    );
    link.download = "endpoint-relay-availability.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <>
      <div className="row sub">
        <label>
          Check source
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="all">All checks</option>
            <option value="https">Live HTTPS</option>
            <option value="simulation">Simulation</option>
          </select>
        </label>
        <button onClick={download} disabled={!rows.length}>
          <Download size={16} />
          Export CSV
        </button>
      </div>
      <section id="trend" className="panel">
        <h2>Hourly availability · Last 24 hours</h2>
        {rows.length ? (
          rows
            .slice()
            .reverse()
            .map((r) => (
              <label key={r.hour + "-" + r.simulated}>
                {date(r.hour)} · {r.simulated ? "Simulation" : "HTTPS"} ·{" "}
                {r.availability}% across {r.samples} checks
                <meter max="100" value={r.availability} />
              </label>
            ))
        ) : (
          <p>No samples yet</p>
        )}
      </section>
    </>
  );
}
export function Team({ data, api, run, change }) {
  const [invite, setInvite] = useState("");
  const owner = data.user.role === "owner";
  function create(e) {
    e.preventDefault();
    const role = e.currentTarget.elements.role.value;
    run(async () => setInvite((await api("team", "POST", { role })).invite));
  }
  return (
    <>
      {owner && (
        <form className="panel inline" onSubmit={create}>
          <label>
            Access level
            <select name="role">
              <option value="viewer">Viewer</option>
              <option value="operator">Operator</option>
            </select>
          </label>
          <button className="primary">Create invitation</button>
          <small>One use · Expires in 24 hours</small>
          {invite && <p id="invite-result">Share privately · {invite}</p>}
        </form>
      )}
      <div id="members">
        {data.members.map((m) => {
          const role = m.role === "operator" ? "viewer" : "operator";
          return (
            <article key={m.id} className="panel row">
              <div>
                <strong>{m.email}</strong>
                <small>{m.role}</small>
              </div>
              {owner && m.role !== "owner" && (
                <div className="actions">
                  <button
                    onClick={() =>
                      change(
                        "team",
                        "POST",
                        { member: m.id, role },
                        "Member role updated.",
                      )
                    }
                  >
                    Make {role}
                  </button>
                  <button
                    className="danger"
                    onClick={() => {
                      if (confirm("Remove access for " + m.email + "?"))
                        change(
                          "team",
                          "POST",
                          { remove: m.id },
                          "Member access removed.",
                        );
                    }}
                  >
                    Remove access
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
export function Billing({ data, api, run, load, busy }) {
  const { user } = data;
  function manage(action) {
    run(async () => {
      const result = await api("billing", "POST", { action });
      if (result.url) location.assign(result.url);
      else await load();
    });
  }
  return (
    <section className="panel">
      <h2>
        {["active", "trialing"].includes(user.status) ? "Pro" : "Free"} ·{" "}
        {user.name}
      </h2>
      <p id="plan-detail">
        {user.billing
          ? "Subscription status: " +
            user.status +
            ". Free includes 3 live monitors. Pro includes 50."
          : "Subscription checkout is unavailable on this installation."}
      </p>
      {user.billing && (
        <p>
          {data.monitors.filter((m) => m.url).length} live monitors in this
          workspace. Stripe handles payment details and subscription changes.
        </p>
      )}
      {user.billing && (
        <div className="actions">
          {["free", "canceled", "incomplete_expired"].includes(user.status) && (
            <button disabled={busy} onClick={() => manage("checkout")}>
              Upgrade to Pro
            </button>
          )}
          {user.status !== "free" && (
            <button disabled={busy} onClick={() => manage("portal")}>
              Manage subscription
            </button>
          )}
          <button disabled={busy} onClick={() => manage("refresh")}>
            Update status
          </button>
        </div>
      )}
    </section>
  );
}
