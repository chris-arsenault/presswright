import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronRight,
  Download,
  Eye,
  Feather,
  FileText,
  Layers,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api, downloadFile, send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { Scrubber, Segmented } from "./Scrubber";

const SUPPLIER_PRESETS = [
  {
    name: 'Trade 7×9.5"',
    patch: { w: 504, h: 684, bleed: 9, gutter: 12, safe: 18, minRule: 0.25, ppi: 300, blackText: true, cropMarks: true },
  },
  {
    name: 'Hardcover 8×10"',
    patch: { w: 576, h: 720, bleed: 9, gutter: 16, safe: 20, minRule: 0.25, ppi: 300, blackText: true, cropMarks: true },
  },
  {
    name: 'Pocket 5.5×8.5"',
    patch: { w: 396, h: 612, bleed: 9, gutter: 10, safe: 14, minRule: 0.25, ppi: 300, blackText: true, cropMarks: true },
  },
];

export function ProductionView() {
  const {
    book,
    committed,
    draft,
    vol,
    dirty,
    patchSettings,
    snapshotUndo,
    commit,
    syncFromServer,
    jumpToDiagnostic,
    setToast,
  } = useStudio();
  const [jobs, setJobs] = useState<any[]>([]);
  const [preflight, setPreflight] = useState<any>(null);
  const [format, setFormat] = useState<"pdf" | "x4" | "x1a" | "archive">("x4");
  const [component, setComponent] = useState<"interior" | "cover" | "mask" | "endpaper">("interior");
  const [busy, setBusy] = useState(false);
  const [inspectRes, setInspectRes] = useState<any>(null);
  const [inspectPage, setInspectPage] = useState(0);
  const [inspectMode, setInspectMode] = useState<"color" | "gray" | "proof" | "separations">("color");
  const [selectedReleaseJobs, setSelectedReleaseJobs] = useState<string[]>([]);
  const [supplierLabel, setSupplierLabel] = useState("");
  const [validationEvidence, setValidationEvidence] = useState("");
  const currentRev = committed?.revision;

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

  useEffect(() => {
    setPreflight(null);
  }, [vol, component]);

  useEffect(() => {
    if (currentRev == null) return;
    setSelectedReleaseJobs((prev) =>
      prev.filter((id) =>
        jobs.some(
          (j) =>
            j.job === id &&
            j.status === "complete" &&
            Number(j.revision) === Number(currentRev) &&
            !j.request?.id &&
            !j.request?.ids,
        ),
      ),
    );
  }, [currentRev, jobs]);

  async function runPreflight() {
    setBusy(true);
    try {
      if (dirty) {
        const ok = await commit("Save before preflight");
        if (!ok) return;
      }
      setPreflight(await send("preflight", { volume: vol, component }));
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
      const effectiveFormat = component === "mask" ? "pdf" : format;
      await send("queue_export", {
        expected: useStudio.getState().committed.revision,
        volume: vol,
        format: effectiveFormat,
        component,
        operationKey: crypto.randomUUID(),
      });
      await refreshJobs();
      setToast(`Export (${effectiveFormat.toUpperCase()} · ${component}) dispatched to Lambda worker`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function runInspect(jobId: string) {
    setBusy(true);
    try {
      const res = await send("inspect_output", {
        job: jobId,
        page: inspectPage,
        action: inspectMode,
      });
      setInspectRes({ jobId, ...res });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCoverForPrint() {
    setBusy(true);
    try {
      let pagesCount =
        component === "interior" && !dirty ? Number(preflight?.pages || 0) : 0;
      if (!pagesCount) {
        if (dirty) {
          const ok = await commit("Save before confirming cover");
          if (!ok) return;
        }
        const res = await send("preflight", { volume: vol, component: "interior" });
        pagesCount = Number(res?.pages || 0);
      }
      if (!pagesCount) {
        setToast("Could not determine interior volume page count");
        return;
      }
      const latestSettings = useStudio.getState().draft?.settings || {};
      const latestCoverSpec = latestSettings.covers?.[vol] || {};
      const stock = latestSettings.stock || "Uncoated 120gsm";
      const spine = Number(latestCoverSpec.spine ?? 24);
      patchSettings(
        {
          stock,
          covers: {
            [vol]: {
              spine,
              confirmation: { stock, pages: pagesCount },
            },
          },
        },
        "Confirm cover geometry for print",
      );
      setToast(`Confirmed cover for ${pagesCount} pp on ${stock} (spine ${spine} pt)`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function freezeRelease() {
    if (!selectedReleaseJobs.length || !supplierLabel.trim() || !validationEvidence.trim()) return;
    if (dirty) {
      setToast(
        "Save edits and re-export volume outputs at the current revision before freezing release",
      );
      return;
    }
    setBusy(true);
    try {
      await send("freeze_release", {
        expected: useStudio.getState().committed.revision,
        ids: selectedReleaseJobs,
        label: supplierLabel.trim(),
        body: validationEvidence.trim(),
        operationKey: crypto.randomUUID(),
      });
      syncFromServer(await send("state"));
      setSelectedReleaseJobs([]);
      setSupplierLabel("");
      setValidationEvidence("");
      setToast("Release frozen with verified checksums");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  function jumpToPreflightItem(item: any) {
    if (item.page) {
      jumpToDiagnostic("", Math.max(0, Number(item.page) - 1));
      useStudio.setState({
        vol,
        context: true,
        sandbox: false,
        ...(item.id && book?.docs?.[item.id] ? { docId: item.id } : {}),
      });
    } else {
      jumpToDiagnostic(item.id || "", 0);
    }
  }

  const s = draft.settings || {};
  const coverSpec = s.covers?.[vol] || {};
  const patchCover = (patch: any, label = "Update cover spec", pushUndo = false) =>
    patchSettings({ covers: { [vol]: patch } }, label, pushUndo);
  const releases = Object.entries(draft.releases || {}) as Array<[string, any]>;

  return (
    <div className="production scroll">
      <small>
        Volume {vol + 1} · {(draft.volumes || book.volumes)[vol]}
      </small>
      <h1>Production &amp; Print Release</h1>

      <div className="row wrap-chips" style={{ marginBottom: 12 }}>
        <small>Supplier Presets:</small>
        {SUPPLIER_PRESETS.map((preset) => (
          <button
            key={preset.name}
            className="outline"
            onClick={() => patchSettings(preset.patch, `Apply preset ${preset.name}`)}
          >
            {preset.name}
          </button>
        ))}
      </div>

      <div className="prod-grid">
        <section className="prod-card">
          <h3>Geometry, Bleed &amp; Print Safety</h3>
          <div className="scrub-grid">
            <Scrubber label="Trim W" value={Number(s.w ?? 504)} min={230} max={1200} step={1} unit=" pt" onStart={snapshotUndo} onChange={(w) => patchSettings({ w }, "Trim width", false)} />
            <Scrubber label="Trim H" value={Number(s.h ?? 684)} min={300} max={1400} step={1} unit=" pt" onStart={snapshotUndo} onChange={(h) => patchSettings({ h }, "Trim height", false)} />
            <Scrubber label="Bleed" value={Number(s.bleed ?? 9)} min={0} max={36} step={1} unit=" pt" onStart={snapshotUndo} onChange={(bleed) => patchSettings({ bleed }, "Bleed", false)} />
            <Scrubber label="Gutter" value={Number(s.gutter ?? 0)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(gutter) => patchSettings({ gutter }, "Gutter", false)} />
            <Scrubber label="Safe" value={Number(s.safe ?? 18)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(safe) => patchSettings({ safe }, "Safe margin", false)} />
            <Scrubber label="Min Rule" value={Number(s.minRule ?? 0.25)} min={0} max={2} step={0.05} unit=" pt" onStart={snapshotUndo} onChange={(minRule) => patchSettings({ minRule }, "Min rule", false)} />
            <Scrubber label="Signature" value={Number(s.signature ?? 1)} min={1} max={32} step={1} onStart={snapshotUndo} onChange={(signature) => patchSettings({ signature }, "Signature", false)} />
            <Scrubber label="Min PPI" value={Number(s.ppi ?? 300)} min={72} max={600} step={10} onStart={snapshotUndo} onChange={(ppi) => patchSettings({ ppi }, "Min PPI", false)} />
            <Scrubber label="Ink Limit" value={Number(s.inkLimit ?? 300)} min={200} max={400} step={10} unit="%" onStart={snapshotUndo} onChange={(inkLimit) => patchSettings({ inkLimit }, "Ink limit", false)} />
          </div>
          <div className="row wrap-chips" style={{ marginTop: 8 }}>
            {(["contents", "illustrations", "index", "cropMarks", "blackText", "strictPpi"] as const).map(
              (flag) => (
                <button
                  key={flag}
                  className={s[flag] ? "primary" : "outline"}
                  onClick={() => patchSettings({ [flag]: !s[flag] }, `Toggle ${flag}`)}
                >
                  {flag}
                </button>
              ),
            )}
          </div>
        </section>

        <section className="prod-card">
          <h3>Cover, Spine, Flaps &amp; Foil Mask</h3>
          <div className="scrub-grid">
            <Scrubber label="Spine" value={Number(coverSpec.spine ?? 24)} min={0} max={180} step={0.5} unit=" pt" onStart={snapshotUndo} onChange={(spine) => patchCover({ spine }, "Spine width")} />
            <Scrubber label="Flap" value={Number(coverSpec.flap ?? 0)} min={0} max={240} step={1} unit=" pt" onStart={snapshotUndo} onChange={(flap) => patchCover({ flap }, "Flap width")} />
            <Scrubber label="Hinge" value={Number(coverSpec.hinge ?? 0)} min={0} max={40} step={1} unit=" pt" onStart={snapshotUndo} onChange={(hinge) => patchCover({ hinge }, "Hinge")} />
            <Scrubber label="Turn-in" value={Number(coverSpec.turnIn ?? 0)} min={0} max={48} step={1} unit=" pt" onStart={snapshotUndo} onChange={(turnIn) => patchCover({ turnIn }, "Turn-in")} />
            <Scrubber label="Board W" value={Number(coverSpec.boardWidth ?? s.w ?? 504)} min={200} max={1200} step={1} unit=" pt" onStart={snapshotUndo} onChange={(boardWidth) => patchCover({ boardWidth }, "Board width")} />
            <Scrubber label="Board H" value={Number(coverSpec.boardHeight ?? s.h ?? 684)} min={200} max={1400} step={1} unit=" pt" onStart={snapshotUndo} onChange={(boardHeight) => patchCover({ boardHeight }, "Board height")} />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input
              className="inline-input"
              placeholder="Paper stock (e.g. Uncoated 120gsm)"
              value={s.stock || ""}
              onChange={(e) => patchSettings({ stock: e.target.value }, "Paper stock", false)}
            />
            <input
              className="inline-input"
              placeholder="Spot / foil ink name (e.g. FoilGold)"
              value={coverSpec.spot || ""}
              onChange={(e) => patchCover({ spot: e.target.value || null }, "Spot ink name")}
            />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="outline" disabled={busy} onClick={confirmCoverForPrint}>
              <ShieldCheck /> Confirm cover for print
            </button>
            {coverSpec.confirmation && (
              <small>
                Confirmed: {coverSpec.confirmation.pages} pp · {coverSpec.confirmation.stock}
              </small>
            )}
          </div>
        </section>
      </div>

      <section className="prod-card">
        <h3>Printer-Ready Export &amp; Preflight</h3>
        <div className="row wrap-chips">
          <Segmented
            value={component}
            onChange={setComponent}
            options={[
              { value: "interior", label: "Interior" },
              { value: "cover", label: "Cover Jacket" },
              { value: "mask", label: "Foil Mask" },
              { value: "endpaper", label: "Endpaper" },
            ]}
          />
          {component !== "mask" && (
            <Segmented
              value={format}
              onChange={setFormat}
              options={[
                { value: "x4", label: "Print PDF/X-4" },
                { value: "x1a", label: "Print PDF/X-1a" },
                { value: "pdf", label: "Proof PDF" },
                { value: "archive", label: "Archive ZIP" },
              ]}
            />
          )}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="outline" disabled={busy} onClick={runPreflight}>
            <RefreshCw /> Preflight {component}
          </button>
          <button className="primary" disabled={busy} onClick={queueExport}>
            <Play /> Generate {component === "mask" ? "Foil Mask PDF" : format.toUpperCase()}
          </button>
        </div>

        {preflight && (
          <div className="preflight-box">
            <strong>
              {preflight.pages} pages · {preflight.issues?.length || 0} findings
            </strong>
            {(preflight.issues || []).slice(0, 16).map((item: any, i: number) => (
              <button
                key={i}
                className={`issue-row clickable ${item.severity || "review"}`}
                onClick={() => jumpToPreflightItem(item)}
              >
                <small>{item.page ? `p. ${item.page}` : item.id || "Edition"}</small>
                <span>{(item.issues || []).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="prod-card">
        <div className="row">
          <h3>Production Queue &amp; Output Inspection</h3>
          <div className="row">
            <Scrubber label="Page" value={inspectPage + 1} min={1} max={999} step={1} onChange={(v) => setInspectPage(v - 1)} />
            <Segmented
              value={inspectMode}
              onChange={setInspectMode}
              options={[
                { value: "color", label: "Color" },
                { value: "gray", label: "Gray" },
                { value: "proof", label: "Proof" },
                { value: "separations", label: "Separations" },
              ]}
            />
          </div>
        </div>
        {jobs.length === 0 ? (
          <p className="muted">No export jobs yet.</p>
        ) : (
          <div className="jobs-list">
            {jobs.map((j) => {
              const isSelected = selectedReleaseJobs.includes(j.job);
              const isPdf = j.result?.url?.endsWith(".pdf");
              const isCurrentRev =
                currentRev != null && Number(j.revision) === Number(currentRev);
              const isWholeVolume = !j.request?.id && !j.request?.ids;
              const isReleasable =
                j.status === "complete" && isCurrentRev && isWholeVolume;
              const checkTitle = isReleasable
                ? "Include in frozen release"
                : j.status !== "complete"
                  ? "Job must be complete before freezing"
                  : !isCurrentRev
                    ? `Exported at r${j.revision}; current revision is r${currentRev}`
                    : "Only whole-volume outputs can be frozen";
              return (
                <div key={j.job} className="row job-row">
                  <button
                    className={`check-pill ${isSelected ? "active" : ""}`}
                    disabled={!isReleasable}
                    title={checkTitle}
                    onClick={() =>
                      setSelectedReleaseJobs(
                        isSelected
                          ? selectedReleaseJobs.filter((x) => x !== j.job)
                          : [...selectedReleaseJobs, j.job],
                      )
                    }
                  >
                    <Check />
                  </button>
                  <span>
                    <strong>{j.format?.toUpperCase()}</strong> ({j.request?.component || "interior"}) · Vol{" "}
                    {(j.request?.volume ?? 0) + 1} · r{j.revision} · <em>{j.status}</em>
                    {isReleasable ? (
                      <span
                        className="branch-pill"
                        style={{
                          marginLeft: 6,
                          padding: "1px 6px",
                          borderRadius: 99,
                          fontSize: 11,
                        }}
                      >
                        r{currentRev} ready
                      </span>
                    ) : j.status === "complete" && !isCurrentRev ? (
                      <small className="muted" style={{ marginLeft: 6 }}>
                        stale rev
                      </small>
                    ) : null}
                  </span>
                  <div className="row">
                    {isPdf && (
                      <button className="outline" disabled={busy} onClick={() => runInspect(j.job)}>
                        <Eye /> Inspect p.{inspectPage + 1}
                      </button>
                    )}
                    {j.result?.url && (
                      <button className="outline" onClick={() => downloadFile(j.result.url)}>
                        <Download /> Download
                      </button>
                    )}
                  </div>
                  {j.result?.error && <small className="err">{j.result.error}</small>}
                </div>
              );
            })}
          </div>
        )}

        {inspectRes && (
          <div className="inspect-stage">
            <div className="row">
              <strong>
                Output inspection · p.{inspectRes.page} (r{inspectRes.revision})
              </strong>
              <button className="ghost-sm" onClick={() => setInspectRes(null)}>
                ×
              </button>
            </div>
            <div className="row wrap-chips">
              {(inspectRes.files || []).map((f: any, idx: number) => (
                <div key={f.url} className="compare-pane">
                  <small>{f.name}</small>
                  {inspectRes.images?.[idx] ? (
                    <img alt={f.name} src={`data:image/png;base64,${inspectRes.images[idx]}`} />
                  ) : (
                    <MediaImg src={f.url} />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="prod-card">
        <h3>
          <Lock /> Freeze Release ({releases.length} frozen)
        </h3>
        <div className="row">
          <input
            className="inline-input"
            placeholder="Print supplier name…"
            value={supplierLabel}
            onChange={(e) => setSupplierLabel(e.target.value)}
          />
          <input
            className="inline-input"
            placeholder="Validation evidence / proof sign-off…"
            value={validationEvidence}
            onChange={(e) => setValidationEvidence(e.target.value)}
          />
          <button
            className="primary"
            disabled={busy || !selectedReleaseJobs.length || !supplierLabel.trim() || !validationEvidence.trim()}
            onClick={freezeRelease}
          >
            Freeze {selectedReleaseJobs.length} output(s)
          </button>
        </div>
        {releases.map(([rid, rel]) => (
          <div key={rid} className="sync-card" style={{ marginTop: 8 }}>
            <strong>
              {rel.supplier} · r{rel.revision} · source {String(rel.source || "").slice(0, 10)}
            </strong>
            <small>{rel.evidence}</small>
            <small>
              {rel.outputs?.length || 0} outputs · {Object.keys(rel.fontHashes || {}).length} fonts ·{" "}
              {Object.keys(rel.imageHashes || {}).length} art hashes pinned
            </small>
          </div>
        ))}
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
              Connect Yarnomancy edition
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
