import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Eye,
  FileUp,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";

export function SyncDrawer() {
  const {
    book,
    committed,
    draft,
    branch,
    dirty,
    syncOpen,
    setSyncOpen,
    commit,
    syncFromServer,
    openDoc,
    setToast,
  } = useStudio();

  const [busy, setBusy] = useState(false);
  const [pullPreview, setPullPreview] = useState<any>(null);
  const [pkgPreview, setPkgPreview] = useState<{ pkg: any; result: any } | null>(null);
  const [rebindEdition, setRebindEdition] = useState("");
  const [copyfitPreview, setCopyfitPreview] = useState<{
    pid: string;
    url?: string;
    affected?: string[];
  } | null>(null);

  if (!syncOpen || !book || !draft) return null;

  const reconciliation: any[] = (draft.reconciliation || []).filter((r: any) => !r.resolved);
  const proposals = Object.entries(draft.proposals || {}) as Array<[string, any]>;
  const pendingSource = Object.entries(draft.pendingSource || {}) as Array<[string, any]>;

  async function ensureClean() {
    if (!dirty) return true;
    return await commit("Save before source sync");
  }

  async function reloadAll() {
    const [opened, st] = await Promise.all([
      send("open_publication"),
      branch ? send("state", { alternative: branch }) : Promise.resolve(null),
    ]);
    syncFromServer(st || opened.state, opened.book);
  }

  async function previewYarnPull() {
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      const res = await send("sync_manuscript", {
        expected: rev,
        action: "pull",
        preview: true,
      });
      setPullPreview(res);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function acceptYarnPull() {
    if (!pullPreview) return;
    setBusy(true);
    try {
      const rev = useStudio.getState().committed.revision;
      await send("sync_manuscript", {
        expected: rev,
        action: "pull",
        preview: false,
        stamp: pullPreview.source,
      });
      await reloadAll();
      setPullPreview(null);
      setToast("Synced latest Yarnomancy snapshot");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function rebindWorkingEdition() {
    if (!rebindEdition.trim()) return;
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("sync_manuscript", {
        expected: rev,
        action: "rebind",
        edition: rebindEdition.trim(),
        preview: false,
      });
      await reloadAll();
      setRebindEdition("");
      setToast("Rebound publication to working Yarnomancy edition");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onPackageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const pkg = JSON.parse(await f.text());
      const rev = useStudio.getState().committed.revision;
      const result = await send("refresh_package", {
        expected: rev,
        package: pkg,
        preview: true,
      });
      setPkgPreview({ pkg, result });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function acceptPackageRefresh() {
    if (!pkgPreview) return;
    setBusy(true);
    try {
      const rev = useStudio.getState().committed.revision;
      await send("refresh_package", {
        expected: rev,
        package: pkgPreview.pkg,
        preview: false,
        stamp: pkgPreview.result.source,
      });
      await reloadAll();
      setPkgPreview(null);
      setToast("Applied manuscript package refresh");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function resolveFinding(bindingKey: string, targetPart?: string) {
    setBusy(true);
    try {
      const rev = useStudio.getState().committed.revision;
      await send("resolve_binding", {
        expected: rev,
        binding: bindingKey,
        ...(targetPart ? { part: targetPart } : {}),
      });
      await reloadAll();
      setToast(targetPart ? `Migrated binding to ${targetPart}` : "Reconciliation resolved");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function runCopyfitPreview(pid: string, p: any) {
    setBusy(true);
    try {
      const res = await send("preview_copyfit", {
        id: p.id,
        part: p.part?.id,
        body: p.body,
      });
      setCopyfitPreview({ pid, url: res.url, affected: res.affected });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function discardProposal(pid: string) {
    setBusy(true);
    try {
      const rev = useStudio.getState().committed.revision;
      await send("discard_copyfit", { expected: rev, proposal: pid });
      await reloadAll();
      setToast("Copy-fit proposal withdrawn");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function pushProposal(pid: string) {
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("sync_manuscript", {
        expected: rev,
        action: "push",
        proposal: pid,
      });
      await reloadAll();
      setCopyfitPreview(null);
      setToast("Copy-fit pushed to Yarnomancy & reconciled");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function withdrawPending(pid: string) {
    setBusy(true);
    try {
      const rev = useStudio.getState().committed.revision;
      await send("propose_source", { expected: rev, action: "withdraw", proposal: pid });
      await reloadAll();
      setToast("Withdrew pending source request");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => setSyncOpen(false)}>
      <div className="sync-modal scroll" onClick={(e) => e.stopPropagation()}>
        <div className="row context-head">
          <div>
            <strong>Source Sync &amp; Editorial Authority</strong>
            <small style={{ display: "block" }}>
              Source SHA: {String(book.sha || "").slice(0, 12)}
              {book.edition ? ` · Yarnomancy edition ${book.edition}` : " · Local package"}
              {book.frozen ? " (Frozen)" : ""}
            </small>
          </div>
          <button className="ghost-sm" onClick={() => setSyncOpen(false)}>
            <X />
          </button>
        </div>

        {/* 1. Pull / Refresh */}
        <section className="sync-section">
          <small className="section-head">Yarnomancy Sync</small>
          <div className="row wrap-chips">
            {book.edition && (
              <button className="primary" disabled={busy} onClick={previewYarnPull}>
                <RefreshCw /> Preview Yarnomancy Pull
              </button>
            )}
            <label className="outline upload-chip">
              <FileUp /> Preview Package Refresh (.json)
              <input type="file" accept=".json" hidden onChange={onPackageFile} />
            </label>
          </div>

          {book.edition && (
            <div className="row" style={{ marginTop: 6 }}>
              <input
                className="inline-input"
                placeholder="Rebind to working Yarnomancy edition ID…"
                value={rebindEdition}
                onChange={(e) => setRebindEdition(e.target.value)}
              />
              <button
                className="outline"
                disabled={busy || !rebindEdition.trim()}
                onClick={rebindWorkingEdition}
              >
                Rebind
              </button>
            </div>
          )}

          {pullPreview && (
            <div className="impact-box">
              <strong>
                Pull preview · {pullPreview.changed?.length || 0} works changed ·{" "}
                {pullPreview.findings?.length || 0} findings
              </strong>
              {pullPreview.impact && (
                <small>
                  Pages: {pullPreview.impact.before?.join("/")} → {pullPreview.impact.after?.join("/")}
                </small>
              )}
              <div className="row">
                <button className="primary" disabled={busy} onClick={acceptYarnPull}>
                  <Check /> Accept Yarnomancy Snapshot
                </button>
                <button className="outline" onClick={() => setPullPreview(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {pkgPreview && (
            <div className="impact-box">
              <strong>
                Package preview · {pkgPreview.result.changed?.length || 0} works changed ·{" "}
                {pkgPreview.result.findings?.length || 0} findings
              </strong>
              <div className="row">
                <button className="primary" disabled={busy} onClick={acceptPackageRefresh}>
                  <Check /> Accept Package Refresh
                </button>
                <button className="outline" onClick={() => setPkgPreview(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 2. Reconciliation Queue */}
        <section className="sync-section">
          <small className="section-head">Reconciliation Findings ({reconciliation.length})</small>
          {reconciliation.length === 0 ? (
            <p className="empty">All source bindings reconciled.</p>
          ) : (
            reconciliation.map((item) => (
              <div key={item.key} className="sync-card">
                <div className="row">
                  <button
                    className="ghost-sm"
                    onClick={() => {
                      if (item.id) openDoc(item.id);
                      setSyncOpen(false);
                    }}
                  >
                    <AlertTriangle /> {book.docs?.[item.id]?.title || item.id || "Edition"}
                  </button>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() => resolveFinding(item.key)}
                  >
                    <Check /> Resolve
                  </button>
                </div>
                <small>{item.message}</small>
                {Array.isArray(item.candidates) && item.candidates.length > 0 && (
                  <div className="row wrap-chips">
                    <small>Retarget overrides to:</small>
                    {item.candidates.map((cid: string) => (
                      <button
                        key={cid}
                        className="outline"
                        disabled={busy}
                        onClick={() => resolveFinding(item.key, cid)}
                      >
                        {cid}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        {/* 3. Staged Copy-Fit Proposals */}
        <section className="sync-section">
          <small className="section-head">Staged Copy-Fit Proposals ({proposals.length})</small>
          {proposals.length === 0 ? (
            <p className="empty">No staged copy-fit proposals. Select text on canvas and click the scissors icon to stage one.</p>
          ) : (
            proposals.map(([pid, p]) => (
              <div key={pid} className="sync-card">
                <div className="row">
                  <strong>
                    {book.docs?.[p.id]?.title || p.id} · {p.part?.id}
                  </strong>
                  <div className="row">
                    <button
                      className="outline"
                      disabled={busy}
                      onClick={() => runCopyfitPreview(pid, p)}
                    >
                      <Eye /> Preview
                    </button>
                    {book.edition && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => pushProposal(pid)}
                      >
                        <ArrowUpRight /> Push to Yarnomancy
                      </button>
                    )}
                    <button
                      className="ghost-sm"
                      disabled={busy}
                      onClick={() => discardProposal(pid)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
                <div className="diff-pair">
                  <del>{p.part?.body}</del>
                  <ins>{p.body}</ins>
                </div>
                {copyfitPreview?.pid === pid && (
                  <div className="impact-box">
                    <small>
                      Affects {copyfitPreview.affected?.length || 1} occurrence(s):{" "}
                      {(copyfitPreview.affected || [p.id]).join(", ")}
                    </small>
                    {copyfitPreview.url && <MediaImg src={copyfitPreview.url} />}
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        {/* 4. Pending Upstream Source Requests */}
        <section className="sync-section">
          <small className="section-head">Pending Upstream Requests ({pendingSource.length})</small>
          {pendingSource.length === 0 ? (
            <p className="empty">No pending note, artwork, or sequence requests.</p>
          ) : (
            pendingSource.map(([pid, item]) => (
              <div key={pid} className="sync-card">
                <div className="row">
                  <strong>
                    [{item.action}] {book.docs?.[item.id]?.title || "Publication"}
                  </strong>
                  <button
                    className="ghost-sm"
                    disabled={busy}
                    onClick={() => withdrawPending(pid)}
                  >
                    <Trash2 /> Withdraw
                  </button>
                </div>
                <small>{item.body}</small>
              </div>
            ))
          )}
        </section>

        <small className="muted">
          Committed revision: r{committed?.revision}
        </small>
      </div>
    </div>
  );
}
