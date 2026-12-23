import React, { useState, useEffect, useRef } from "react";
import {
  Activity,
  TriangleAlert,
  Clock3,
  CheckCheck,
  ArrowUpRight,
  Search,
  Plus,
  Download,
} from "lucide-react";

const date = (value) => new Date(value).toLocaleString();
const time = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
const count = (rows) => rows.reduce((n, row) => n + row.samples, 0);
const percent = (rows) =>
  count(rows)
    ? (
        (100 * rows.reduce((n, row) => n + row.successes, 0)) /
        count(rows)
      ).toFixed(2) + "%"
    : "—";
const state = (m) => (m.enabled ? m.status : "paused");
function Badge({ value }) {
  return <span className={"badge " + value.toLowerCase()}>{value}</span>;
}
function Metric({ label, value, icon: Icon, tone, id, detail, href }) {
  return (
    <article className={"metric " + tone}>
      <div>
        <span>{label}</span>
        <Icon size={19} />
      </div>
      <strong id={id}>{value}</strong>
      <small>{href && value ? <a href={href}>{detail}</a> : detail}</small>
    </article>
  );
}
function Chart({ rows }) {
  const [selected, setSelected] = useState(null);
  const hours = [...new Set(rows.map((r) => r.hour))];
  const points = hours.map((hour) => {
    const group = rows.filter((r) => r.hour === hour);
    return {
      hour,
      latency: Math.round(
        group.reduce((n, r) => n + r.latency * r.samples, 0) / count(group),
      ),
      samples: count(group),
    };
  });
  const peak = Math.max(100, ...points.map((p) => p.latency));
  const top = Math.ceil(peak / 100) * 100;
  const coords = points.map((p, i) => [
    points.length === 1 ? 400 : (i * 800) / (points.length - 1),
    150 - (p.latency / top) * 140,
  ]);
  const path = coords
    .map(([x, y], i) => (i ? "L" : "M") + x + " " + y)
    .join(" ");
  const point = points[selected] || points.at(-1);
  return (
    <section className="panel chart">
      <div className="row">
        <h2>Response time</h2>
        <small>Hourly mean · 24h</small>
      </div>
      {!point ? (
        <p className="empty">
          Run a monitor to start collecting response times.
        </p>
      ) : (
        <>
          <div className="readout">
            <b>{point.latency} ms</b> {time(point.hour)} · {point.samples}{" "}
            checks
          </div>
          <div
            className="plot"
            tabIndex={0}
            role="slider"
            aria-label="Response time by hour"
            aria-valuemin={1}
            aria-valuemax={points.length}
            aria-valuenow={points.indexOf(point) + 1}
            aria-valuetext={time(point.hour) + " " + point.latency + " ms"}
            onKeyDown={(e) => {
              if (["ArrowRight", "ArrowLeft"].includes(e.key)) {
                e.preventDefault();
                setSelected(
                  Math.max(
                    0,
                    Math.min(
                      points.length - 1,
                      points.indexOf(point) + (e.key === "ArrowRight" ? 1 : -1),
                    ),
                  ),
                );
              }
            }}
            onMouseLeave={() => setSelected(null)}
            onMouseMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setSelected(
                Math.round(
                  ((event.clientX - rect.left) / rect.width) *
                    (points.length - 1),
                ),
              );
            }}
          >
            <svg
              viewBox="0 0 800 160"
              preserveAspectRatio="none"
              role="img"
              aria-label="Average response time by sampled hour"
            >
              <defs>
                <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#3979ff" stopOpacity=".26" />
                  <stop offset="1" stopColor="#3979ff" stopOpacity=".01" />
                </linearGradient>
              </defs>
              {[10, 45, 80, 115, 150].map((y) => (
                <path
                  key={y}
                  d={"M0 " + y + " H800"}
                  stroke="#e4e8f0"
                  strokeDasharray="5 4"
                />
              ))}
              {points.length > 1 && (
                <>
                  <path d={path + " L800 150 L0 150 Z"} fill="url(#fill)" />
                  <path
                    d={path}
                    fill="none"
                    stroke="#2862f4"
                    strokeWidth="3"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {coords.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={points[i] === point ? 5 : 0}
                  fill="#2862f4"
                >
                  <title>
                    {time(points[i].hour)} · {points[i].latency} ms
                  </title>
                </circle>
              ))}
            </svg>
          </div>
          <div className="axis">
            {points
              .filter((p, i) =>
                [0, 1, 2, 3, 4].some(
                  (n) => Math.round((n * (points.length - 1)) / 4) === i,
                ),
              )
              .map((p) => (
                <small key={p.hour}>{time(p.hour)}</small>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
function Breakdown({ monitors }) {
  const groups = [
    ["healthy", "#10b68a"],
    ["outage", "#ef5265"],
    ["degraded", "#efaa28"],
    ["paused", "#98a5bb"],
    ["pending", "#6687ed"],
  ].map(([label, color]) => ({
    label,
    color,
    n: monitors.filter((m) => state(m) === label).length,
  }));
  let offset = 0;
  return (
    <section className="panel breakdown">
      <div className="row">
        <h2>Monitor status</h2>
        <a href="#monitors" aria-label="Manage monitors">
          <ArrowUpRight size={18} />
        </a>
      </div>
      <div className="distribution">
        <div className="ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="50" stroke="#edf1f7" />
            {groups
              .filter((g) => g.n)
              .map((g) => {
                const size = (100 * g.n) / monitors.length;
                const start = offset;
                offset += size;
                return (
                  <circle
                    key={g.label}
                    cx="60"
                    cy="60"
                    r="50"
                    pathLength="100"
                    stroke={g.color}
                    strokeDasharray={size - (size < 100 ? 0.8 : 0) + " 100"}
                    strokeDashoffset={-start}
                  />
                );
              })}
          </svg>
          <div>
            <strong>{monitors.length}</strong>
            <small>Monitors</small>
          </div>
        </div>
        <div className="legend">
          {groups
            .filter((g) => g.n || g.label !== "pending")
            .map((g) => (
              <div key={g.label}>
                <svg width="10" height="10">
                  <circle cx="5" cy="5" r="5" fill={g.color} />
                </svg>
                {g.label}
                <b>{g.n}</b>
              </div>
            ))}
        </div>
      </div>
    </section>
  );
}
function Timeline({ slots, now }) {
  return (
    <div className="timeline">
      {Array.from({ length: 24 }, (_, i) => {
        const row = slots.get(i);
        const label =
          date(now - (24 - i) * 3600000) +
          " · " +
          (row
            ? row.successes + " of " + row.samples + " passed"
            : "No checks");
        return (
          <i
            key={i}
            title={label}
            className={
              !row ? "" : row.successes === row.samples ? "passed" : "failed"
            }
          />
        );
      })}
    </div>
  );
}
export function Overview({ data }) {
  const [source, setSource] = useState("all");
  const monitors = data.monitors.filter(
    (m) => source === "all" || Number(!m.url) === Number(source),
  );
  const rows = data.trend.filter(
    (r) => source === "all" || Number(source) === r.simulated,
  );
  const open = monitors.filter((m) => m.status === "outage").length;
  const enabled = monitors.filter((m) => m.enabled).length;
  const slots = new Map(monitors.map((m) => [m.id, new Map()]));
  for (const row of data.buckets) slots.get(row.monitor_id)?.set(row.slot, row);
  return (
    <>
      <div className="row sub">
        <span className="period">
          <Clock3 size={16} />
          Last 24 hours
        </span>
        <select
          aria-label="Overview source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="all">All sources</option>
          <option value="0">Live HTTPS</option>
          <option value="1">Simulation</option>
        </select>
      </div>
      <div className="metrics">
        <Metric
          label="Availability"
          value={percent(rows)}
          icon={CheckCheck}
          tone="green"
          detail="Successful checks"
        />
        <Metric
          label="Enabled monitors"
          value={enabled}
          icon={Activity}
          tone="blue"
          detail={monitors.length - enabled + " paused"}
        />
        <Metric
          label="Open incidents"
          value={open}
          icon={TriangleAlert}
          tone="orange"
          detail={open ? "Review incidents →" : "No active outages"}
          href="#incidents"
        />
        <Metric
          label="Total checks"
          id="sample-count"
          value={count(rows).toLocaleString()}
          icon={Clock3}
          tone="purple"
          detail={
            (
              count(rows) - rows.reduce((n, r) => n + r.successes, 0)
            ).toLocaleString() + " failed"
          }
        />
      </div>
      <div className="split">
        <Chart rows={rows} />
        <Breakdown monitors={monitors} />
      </div>
      <section className="panel endpoints">
        <div className="row">
          <h2>Endpoint health</h2>
          <a href="#monitors">Manage monitors →</a>
        </div>
        <div id="health">
          <div className="service headings">
            <span>Monitor</span>
            <span>Status</span>
            <span>Availability</span>
            <span>Check history · 24h</span>
            <span>Latency</span>
          </div>
          {monitors.map((m) => (
            <div key={m.id} className="service">
              <div>
                <strong>{m.name}</strong>
                <small>{m.url || "Simulation"}</small>
              </div>
              <Badge value={state(m)} />
              <span>
                {m.availability == null
                  ? "No samples"
                  : m.availability.toFixed(2) + "%"}
              </span>
              <Timeline slots={slots.get(m.id)} now={data.sampledAt} />
              <span
                title={m.checked_at ? date(m.checked_at) : "Awaiting check"}
              >
                {m.latency == null ? "—" : m.latency.toLocaleString() + " ms"}
              </span>
            </div>
          ))}
          {!monitors.length && <p>No monitors for this source.</p>}
        </div>
        <small className="key">
          Green means all checks passed. Red means at least one failed. Gray
          means no checks.
        </small>
      </section>
      <section className="panel">
        <div className="row">
          <h2>Workspace activity</h2>
          <a href="#activity">View all →</a>
        </div>
        <Events data={{ events: data.events.slice(0, 4) }} compact />
      </section>
    </>
  );
}
export function Events({ data, compact = false }) {
  return (
    <ol
      className={compact ? "feed" : "panel feed"}
      id={compact ? "recent" : "events"}
    >
      {data.events.map((e) => (
        <li key={e.id}>
          <div>
            <strong>{e.monitor}</strong>
            <small>{e.event}</small>
          </div>
          <time title={date(e.at)}>{compact ? time(e.at) : date(e.at)}</time>
        </li>
      ))}
    </ol>
  );
}

function Editor({ monitor, close, save }) {
  const dialog = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  return (
    <dialog ref={dialog} onCancel={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          setSaving(true);
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          if (monitor.url) fields.interval = Number(fields.interval);
          try {
            await save(fields);
          } catch (err) {
            setSaving(false);
            setError(err.message);
          }
        }}
      >
        <h2>Monitor settings</h2>
        <label>
          Name
          <input
            name="name"
            defaultValue={monitor.name}
            required
            maxLength="80"
          />
        </label>
        {monitor.url && (
          <label>
            Endpoint URL
            <input name="url" type="url" defaultValue={monitor.url} required />
          </label>
        )}
        {monitor.url && (
          <label>
            Interval (seconds)
            <input
              name="interval"
              defaultValue={monitor.interval}
              type="number"
              min="30"
              max="86400"
              required
            />
          </label>
        )}
        {error && (
          <p id="edit-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={saving}>
            Save settings
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function Monitors({
  data,
  api,
  change,
  run,
  load,
  readOnly,
  setNotice,
}) {
  const [manual, setManual] = useState(false);
  const [search, setSearch] = useState(""),
    [edit, setEdit] = useState(null),
    [history, setHistory] = useState(null),
    [checks, setChecks] = useState(undefined);
  const selected = data.monitors.find((m) => m.id === history);
  useEffect(() => {
    let active = true;
    if (!selected && history !== null) {
      setHistory(null);
      setChecks(undefined);
    }
    if (selected)
      api("monitors/" + selected.id + "/checks")
        .then((rows) => {
          if (active) setChecks(rows);
        })
        .catch(() => {
          if (active) setChecks(null);
        });
    return () => {
      active = false;
    };
  }, [selected, history]);
  const visible = data.monitors.filter((m) =>
    (m.name + " " + (m.url || "Simulation"))
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  function add(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (manual) body.simulated = true;
    else body.interval = Number(body.interval);
    run(async () => {
      await api("monitors", "POST", body);
      setNotice(
        body.name.trim() +
          " added. " +
          (manual
            ? "Use Simulate pass or Simulate fail."
            : "The first check is scheduled."),
      );
      form.reset();
      setSearch("");
      await load();
    });
  }
  useEffect(() => {
    if (selected && checks !== undefined)
      document.getElementById("history")?.scrollIntoView({ block: "nearest" });
  }, [history, checks !== undefined]);
  return (
    <>
      {!readOnly && (
        <form className="panel inline" id="add" onSubmit={add}>
          <label>
            Check type
            <select
              value={manual ? "manual" : "https"}
              onChange={(e) => setManual(e.target.value === "manual")}
            >
              <option value="https">Live HTTPS</option>
              <option value="manual">Manual simulation</option>
            </select>
          </label>
          <label>
            Name
            <input
              name="name"
              required
              maxLength="80"
              placeholder="Orders API"
            />
          </label>
          {!manual && (
            <>
              <label>
                Authorized HTTPS URL
                <input
                  name="url"
                  type="url"
                  placeholder="https://example.com/"
                  required
                />
              </label>
              <label>
                Interval (seconds)
                <input
                  type="number"
                  min="30"
                  max="86400"
                  name="interval"
                  defaultValue="60"
                  required
                />
              </label>
            </>
          )}
          <button className="primary">
            <Plus size={16} />
            Add monitor
          </button>
          <small>
            {manual
              ? "Manual checks only. Three consecutive failures open an incident. Two consecutive passes resolve it."
              : "Allowed hosts: " +
                (data.allowedHosts.join(", ") || "None configured")}
          </small>
        </form>
      )}
      <div className="row sub">
        <div className="search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Find monitors"
            placeholder="Find monitors"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <small>{count(data.trend)} checks in 24h</small>
      </div>
      <div id="monitors">
        {visible.map((m) => {
          const path = "monitors/" + m.id;
          const action = (label, cmd) => (
            <button
              onClick={() =>
                change(
                  path + "/" + cmd,
                  "POST",
                  undefined,
                  m.name +
                    " · " +
                    {
                      pause: "Paused",
                      resume: "Resumed",
                      pass: "Pass recorded",
                      fail: "Failure recorded",
                      run: "Check completed. Open History for the result.",
                    }[cmd],
                )
              }
            >
              {label}
            </button>
          );
          return (
            <article className="panel" key={m.id}>
              <div className="row">
                <h2>{m.name}</h2>
                <Badge value={state(m)} />
              </div>
              <p>
                {m.url || "Simulated monitor"} ·{" "}
                {m.availability == null
                  ? "No samples"
                  : m.availability + "% available"}
                {m.url ? " · Every " + m.interval + "s" : " · Manual checks"}
                {m.status === "outage" && (
                  <>
                    <br />
                    Active incident ·{" "}
                    {m.enabled
                      ? "Two consecutive passes required for recovery."
                      : "Resume checks to recover."}{" "}
                    <a href="#incidents">View incidents</a>
                  </>
                )}
              </p>
              <div className="actions">
                {!readOnly && (
                  <>
                    {m.enabled === 1 &&
                      (m.url ? (
                        action("Run check", "run")
                      ) : (
                        <>
                          {action("Simulate fail", "fail")}
                          {action("Simulate pass", "pass")}
                        </>
                      ))}
                    <button onClick={() => setEdit(m)}>Settings</button>
                    {m.enabled
                      ? action("Pause", "pause")
                      : action("Resume", "resume")}
                  </>
                )}
                <button
                  onClick={() => {
                    if (history === m.id)
                      document
                        .getElementById("history")
                        ?.scrollIntoView({ block: "nearest" });
                    if (history !== m.id) {
                      setChecks(undefined);
                      setHistory(m.id);
                    }
                  }}
                >
                  History
                </button>
                {!readOnly && (
                  <button
                    className="danger"
                    onClick={() => {
                      if (
                        confirm(
                          "Archive " +
                            m.name +
                            "? Its history will be retained.",
                        )
                      )
                        change(
                          path,
                          "DELETE",
                          undefined,
                          m.name +
                            " archived. Restore it from Archived monitors.",
                        );
                    }}
                  >
                    Archive
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {!visible.length && <p>No matching monitors</p>}
      </div>
      {selected && checks === undefined && <p role="status">Loading checks…</p>}
      {selected && checks !== undefined && (
        <section className="panel" id="history">
          <div className="row">
            <h2>Recent checks · {selected.name}</h2>
            <button onClick={() => setHistory(null)}>Close history</button>
          </div>
          <ul id="checks">
            {checks?.length ? (
              checks.map((c) => (
                <li key={c.id}>
                  {date(c.at)} · {c.ok ? "Pass" : "Fail"} · {c.detail} ·{" "}
                  {c.latency} ms
                </li>
              ))
            ) : (
              <li>{checks ? "No checks yet" : "Unable to load checks"}</li>
            )}
          </ul>
        </section>
      )}
      {data.archived.length > 0 && (
        <details className="panel">
          <summary>Archived monitors</summary>
          {data.archived.map((m) => (
            <div className="row" key={m.id}>
              {m.name}
              {!readOnly && (
                <button
                  onClick={() => {
                    setSearch("");
                    setHistory(null);
                    setChecks(undefined);
                    change(
                      "monitors/" + m.id + "/restore",
                      "POST",
                      undefined,
                      m.name +
                        " restored paused. Select Resume to enable checks.",
                    );
                  }}
                >
                  Restore
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {edit && !readOnly && (
        <Editor
          monitor={edit}
          close={() => setEdit(null)}
          save={async (fields) => {
            await api("monitors/" + edit.id, "PATCH", fields);
            setNotice("Monitor settings saved.");
            setEdit(null);
            setSearch("");
            await run(load);
          }}
        />
      )}
    </>
  );
}
export { Incidents, Availability, Team, Billing } from "./extra.jsx";
