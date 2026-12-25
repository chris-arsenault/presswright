import React, { useEffect, useState } from "react";
import { BookOpen, ChevronRight, Download, Feather, FileText, Layers, Play, RefreshCw } from "lucide-react";
import { api, downloadFile, send } from "../api";
import { useStudio } from "../store";
import { Scrubber, Segmented } from "./Scrubber";

export function ProductionView() {
  const { book, committed, draft, vol, dirty, patchSettings, commit, setToast } = useStudio();
  const [jobs, setJobs] = useState<any[]>([]);
  const [preflight, setPreflight] = useState<any>(null);
  const [format, setFormat] = useState<"pdf" | "handoff" | "archive">("pdf");
  const [busy, setBusy] = useState(false);

  async function refreshJobs() {
    try {
      setJobs(await send("read_jobs"));
    } catch {
      // ignore transient refresh failure
    }
  }

  useEffect(() => {
    refreshJobs();
    const t = setInterval(refreshJobs, 5000);
    return () => clearInterval(t);
  }, []);

  async function runPreflight() {
    setBusy(true);
    try {
      if (dirty) await commit("Save before preflight");
      setPreflight(await send("preflight", { volume: vol }));
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function queueExport() {
    setBusy(true);
    try {
      if (dirty) {
        const ok = await commit("Save before export");
        if (!ok) return;
      }
      await send("queue_export", {
        expected: committed.revision,
        volume: vol,
        format,
        operationKey: crypto.randomUUID(),
      });
      await refreshJobs();
      setToast("Export job dispatched to Lambda worker");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  const s = draft.settings || {};

  return (
    <div className="production scroll">
      <small>Volume {vol + 1} · {(draft.volumes || book.volumes)[vol]}</small>
      <h1>Production &amp; Export</h1>

      <div className="prod-grid">
        <section className="prod-card">
          <h3>Geometry &amp; Book Furniture</h3>
          <div className="scrub-grid">
            <Scrubber label="Trim W" value={Number(s.w ?? 504)} min={230} max={1200} step={1} unit=" pt" onChange={(w) => patchSettings({ w }, "Trim width", false)} />
            <Scrubber label="Trim H" value={Number(s.h ?? 684)} min={300} max={1400} step={1} unit=" pt" onChange={(h) => patchSettings({ h }, "Trim height", false)} />
            <Scrubber label="Bleed" value={Number(s.bleed ?? 9)} min={0} max={36} step={1} unit=" pt" onChange={(bleed) => patchSettings({ bleed }, "Bleed", false)} />
            <Scrubber label="Gutter" value={Number(s.gutter ?? 0)} min={0} max={60} step={1} unit=" pt" onChange={(gutter) => patchSettings({ gutter }, "Gutter", false)} />
            <Scrubber label="Signature" value={Number(s.signature ?? 1)} min={1} max={32} step={1} onChange={(signature) => patchSettings({ signature }, "Signature", false)} />
            <Scrubber label="Min PPI" value={Number(s.ppi ?? 300)} min={72} max={600} step={10} onChange={(ppi) => patchSettings({ ppi }, "Min PPI", false)} />
          </div>
          <div className="row">
            {(["contents", "illustrations", "index", "cropMarks"] as const).map((flag) => (
              <button
                key={flag}
                className={s[flag] ? "primary" : "outline"}
                onClick={() => patchSettings({ [flag]: !s[flag] }, `Toggle ${flag}`)}
              >
                {flag}
              </button>
            ))}
          </div>
        </section>

        <section className="prod-card">
          <h3>Export &amp; Preflight</h3>
          <Segmented
            value={format}
            onChange={setFormat}
            options={[
              { value: "pdf", label: "Proof PDF" },
              { value: "handoff", label: "Handoff ZIP" },
              { value: "archive", label: "Archive ZIP" },
            ]}
          />
          <div className="row">
            <button className="outline" disabled={busy} onClick={runPreflight}>
              <RefreshCw /> Preflight volume
            </button>
            <button className="primary" disabled={busy} onClick={queueExport}>
              <Play /> Queue export
            </button>
          </div>

          {preflight && (
            <div className="preflight-box">
              <strong>
                {preflight.pages} pages · {preflight.issues?.length || 0} findings
              </strong>
              {(preflight.issues || []).slice(0, 12).map((item: any, i: number) => (
                <div key={i} className={`issue-row ${item.severity}`}>
                  <small>{item.page ? `p. ${item.page}` : "Edition"}</small>
                  <span>{item.issues.join(" · ")}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="prod-card">
        <h3>Production Queue</h3>
        {jobs.length === 0 ? (
          <p className="muted">No export jobs yet.</p>
        ) : (
          <div className="jobs-list">
            {jobs.map((j) => (
              <div key={j.job} className="row job-row">
                <span>
                  <strong>{j.format?.toUpperCase()}</strong> · r{j.revision} · <em>{j.status}</em>
                </span>
                {j.result?.url && (
                  <button className="outline" onClick={() => downloadFile(j.result.url)}>
                    <Download /> Download
                  </button>
                )}
                {j.result?.error && <small className="err">{j.result.error}</small>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function LibraryView() {
  const [items, setItems] = useState<any[]>([]);
  const [ready, setReady] = useState(false);
  const [edition, setEdition] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () =>
      api("studio")
        .then((r) => {
          setItems(r.publications || []);
          setReady(true);
        })
        .catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  async function create(payload: any) {
    setBusy(true);
    setError("");
    try {
      const r = await api("create_publication", payload);
      location.assign("?publication=" + r.publication);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="library">
      <header>
        <div className="brand">
          <Feather />
          Presswright
        </div>
      </header>
      <div className="shelf">
        <small>Publishing studio</small>
        <h1>Publications</h1>
        {items.map((row) => (
          <a className="volumeCard" key={row.publication} href={`?publication=${row.publication}`}>
            <BookOpen />
            <div>
              <b>{row.title}</b>
              <p>
                {row.volumeCount} {row.volumeCount === 1 ? "volume" : "volumes"} · r{row.revision} ·{" "}
                {row.open} open · {row.ready || 0} ready
              </p>
            </div>
            <ChevronRight />
          </a>
        ))}
        {ready && !items.length && (
          <div className="blank">
            <Layers />
            <h3>No publications yet</h3>
            <p>Connect a Yarnomancy edition, open a manuscript package, or call create_publication over MCP.</p>
          </div>
        )}
        <section>
          <h3>New publication</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create({ edition });
            }}
          >
            <input
              required
              placeholder="Yarnomancy edition ID"
              value={edition}
              onChange={(e) => setEdition(e.target.value)}
            />
            <button className="primary" disabled={busy}>
              Connect edition
            </button>
          </form>
          <label className="upload">
            <FileText />
            Open manuscript package (.json)
            <input
              hidden
              type="file"
              accept=".json"
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  await create({ package: JSON.parse(await f.text()) });
                } catch {
                  setError("Select a valid JSON package");
                }
              }}
            />
          </label>
        </section>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
