import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Eye,
  FileUp,
  Lock,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { api, send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { Segmented } from "./Scrubber";

function PreviewSummary({ title, result }: { title: string; result: any }) {
  const changedCount = result?.changed?.length || 0;
  const invalidatedCount = result?.invalidated?.length || 0;
  const migrationsCount = result?.migrations?.length || 0;
  const findingsCount = result?.findings?.length || 0;
  const affectedCount = result?.impact?.changes?.length || 0;
  return (
    <>
      <strong>
        {title} · {changedCount} works changed · {invalidatedCount} approvals invalidated ·{" "}
        {migrationsCount} migrations · {findingsCount} findings
      </strong>
      {result?.impact && (
        <small>
          Pages: {(result.impact.before || []).join("/")} → {(result.impact.after || []).join("/")}{" "}
          · {affectedCount} affected work{affectedCount === 1 ? "" : "s"}
        </small>
      )}
      {result?.impactError && (
        <small>Impact preview unavailable: {String(result.impactError)}</small>
      )}
    </>
  );
}

export function SyncDrawer() {
  const {
    book,
    committed,
    draft,
    docId,
    selectedSlot,
    syncOpen,
    setSyncOpen,
    commit,
    syncFromServer,
    openDoc,
    setToast,
  } = useStudio();

  const [busy, setBusy] = useState(false);
  const [pullPreview, setPullPreview] = useState<{
    action: "pull" | "rebind";
    edition?: string;
    editionLabel?: string;
    result: any;
  } | null>(null);
  const [pkgPreview, setPkgPreview] = useState<{ pkg: any; result: any } | null>(null);
  const [yarnCatalog, setYarnCatalog] = useState<{ connected: boolean; manuscripts: any[] }>({
    connected: false,
    manuscripts: [],
  });
  const [reqKind, setReqKind] = useState<"note" | "artwork" | "sequence">("note");
  const [reqBody, setReqBody] = useState("");
  const [copyfitPreview, setCopyfitPreview] = useState<{
    pid: string;
    url?: string;
    affected?: string[];
  } | null>(null);

  useEffect(() => {
    if (!syncOpen) return;
    let active = true;
    api("list_yarnomancy_editions")
      .then((res) => {
        if (active) {
          setYarnCatalog({
            connected: Boolean(res?.connected),
            manuscripts: res?.manuscripts || [],
          });
        }
      })
      .catch(() => {
        if (active) setYarnCatalog({ connected: false, manuscripts: [] });
      });
    return () => {
      active = false;
    };
  }, [syncOpen, book?.sha]);

  if (!syncOpen || !book || !draft) return null;

  const currentManuscript = yarnCatalog.manuscripts.find(
    (m) =>
      (book.manuscript && m.manuscript === book.manuscript) ||
      (m.editions || []).some((ed: any) => ed.id === book.edition),
  );
  const currentEditionInfo = (currentManuscript?.editions || []).find(
    (ed: any) => ed.id === book.edition,
  );
  const switchableEditions: Array<{ id: string; label: string; frozen: boolean; head: number }> =
    currentManuscript
      ? (currentManuscript.editions || [])
          .filter((ed: any) => ed.id !== book.edition)
          .map((ed: any) => ({
            id: ed.id,
            label: ed.name || (ed.frozen ? "Frozen" : "Working"),
            frozen: Boolean(ed.frozen),
            head: Number(ed.head || 0),
          }))
      : yarnCatalog.manuscripts.flatMap((m) =>
          (m.editions || [])
            .filter((ed: any) => ed.id !== book.edition)
            .map((ed: any) => ({
              id: ed.id,
              label: `${m.title} · ${ed.name || (ed.frozen ? "Frozen" : "Working")}`,
              frozen: Boolean(ed.frozen),
              head: Number(ed.head || 0),
            })),
        );
  const hasUpstreamUpdates =
    currentEditionInfo != null &&
    typeof book.head === "number" &&
    Number(currentEditionInfo.head || 0) > Number(book.head);

  const reconciliation: any[] = (draft.reconciliation || []).filter((r: any) => !r.resolved);
  const proposals = Object.entries(draft.proposals || {}) as Array<[string, any]>;
  const pendingSource = Object.entries(draft.pendingSource || {}) as Array<[string, any]>;

  async function ensureClean() {
    if (!useStudio.getState().dirty) return true;
    return await commit("Save before source sync");
  }

  async function reloadAll(successToast?: string) {
    const opened = await send("open_publication");
    const activeBranch = useStudio.getState().branch;
    if (activeBranch) {
      try {
        const st = await send("state", { alternative: activeBranch });
        syncFromServer(st, opened.book);
        if (successToast) setToast(successToast);
        return;
      } catch {
        useStudio.getState().setBranch("", opened.state);
        syncFromServer(opened.state, opened.book);
        setToast(
          successToast
            ? `${successToast} (cleared stale branch "${activeBranch}")`
            : `Cleared stale branch "${activeBranch}" after source update`,
        );
        return;
      }
    }
    syncFromServer(opened.state, opened.book);
    if (successToast) setToast(successToast);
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
      setPullPreview({ action: "pull", result: res });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function previewRebindTo(edition: string, editionLabel: string) {
    if (!edition) return;
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      const res = await send("sync_manuscript", {
        expected: rev,
        action: "rebind",
        edition,
        preview: true,
      });
      setPullPreview({ action: "rebind", edition, editionLabel, result: res });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function acceptYarnSync() {
    if (!pullPreview) return;
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("sync_manuscript", {
        expected: rev,
        action: pullPreview.action,
        ...(pullPreview.edition ? { edition: pullPreview.edition } : {}),
        preview: false,
        stamp: pullPreview.result.source,
      });
      const isRebind = pullPreview.action === "rebind";
      setPullPreview(null);
      await reloadAll(
        isRebind
          ? `Switched publication to ${pullPreview.editionLabel || "selected Yarnomancy edition"}`
          : "Synced latest Yarnomancy snapshot",
      );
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
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("refresh_package", {
        expected: rev,
        package: pkgPreview.pkg,
        preview: false,
        stamp: pkgPreview.result.source,
      });
      setPkgPreview(null);
      await reloadAll("Applied manuscript package refresh");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function resolveFinding(bindingKey: string, targetPart?: string) {
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      const res = await send("resolve_binding", {
        expected: rev,
        binding: bindingKey,
        ...(targetPart ? { part: targetPart } : {}),
      });
      const msg = targetPart
        ? res?.warning
          ? `Migrated binding to ${targetPart} (${res.warning})`
          : `Migrated binding to ${targetPart}`
        : "Reconciliation resolved";
      await reloadAll(msg);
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
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("discard_copyfit", { expected: rev, proposal: pid });
      await reloadAll("Copy-fit proposal withdrawn");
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
      setCopyfitPreview(null);
      await reloadAll("Copy-fit pushed to Yarnomancy & reconciled");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function recordSourceRequest() {
    const body = reqBody.trim();
    if (!body) return;
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      const id = reqKind === "sequence" ? "" : docId || "";
      const target =
        reqKind === "sequence"
          ? { orders: draft.orders, volumes: draft.volumes }
          : reqKind === "artwork"
            ? { ...(id ? { id } : {}), ...(selectedSlot ? { slot: selectedSlot } : {}) }
            : id
              ? { id }
              : {};
      await send("propose_source", {
        expected: rev,
        action: reqKind,
        ...(id ? { id } : {}),
        target,
        body,
      });
      setReqBody("");
      await reloadAll(`Recorded upstream ${reqKind} request`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function withdrawPending(pid: string) {
    setBusy(true);
    try {
      if (!(await ensureClean())) return;
      const rev = useStudio.getState().committed.revision;
      await send("propose_source", { expected: rev, action: "withdraw", proposal: pid });
      await reloadAll("Withdrew pending source request");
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
              {currentManuscript
                ? `${currentManuscript.title} · ${currentEditionInfo?.name || book.editionName || (book.frozen ? "Frozen" : "Working")} (r${book.head ?? 0})`
                : book.edition
                  ? `Yarnomancy · ${book.editionName || book.title}${book.frozen ? " (Frozen)" : ""}`
                  : "Local package"}
              {" · "}
              {String(book.sha || "").slice(0, 10)}
              {hasUpstreamUpdates && (
                <span className="pill-amber" style={{ marginLeft: 6 }}>
                  Yarnomancy at r{currentEditionInfo.head}
                </span>
              )}
            </small>
          </div>
          <div className="row">
            {book.edition && (
              <a
                className="ghost-sm"
                href="https://yarnomancy.ahara.io"
                target="_blank"
                rel="noopener noreferrer"
                title="Open Yarnomancy"
              >
                Yarnomancy <ArrowUpRight />
              </a>
            )}
            <button className="ghost-sm" onClick={() => setSyncOpen(false)}>
              <X />
            </button>
          </div>
        </div>

        {/* 1. Pull / Refresh */}
        <section className="sync-section">
          <small className="section-head">Yarnomancy Sync</small>
          <div className="row wrap-chips">
            {book.edition && (
              <button className="primary" disabled={busy} onClick={previewYarnPull}>
                <RefreshCw />{" "}
                {hasUpstreamUpdates
                  ? `Preview Pull (r${book.head} → r${currentEditionInfo.head})`
                  : "Preview Yarnomancy Pull"}
              </button>
            )}
            <label className="outline upload-chip">
              <FileUp /> Preview Package Refresh (.json)
              <input type="file" accept=".json" hidden onChange={onPackageFile} />
            </label>
          </div>

          {switchableEditions.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <small style={{ display: "block", marginBottom: 4 }}>
                Switch Yarnomancy edition
              </small>
              <div className="row wrap-chips">
                {switchableEditions.map((ed) => (
                  <button
                    key={ed.id}
                    className="outline"
                    disabled={busy}
                    onClick={() => previewRebindTo(ed.id, ed.label)}
                  >
                    {ed.frozen && <Lock />}
                    {ed.label} · r{ed.head}
                  </button>
                ))}
              </div>
            </div>
          )}

          {pullPreview && (
            <div className="impact-box">
              <PreviewSummary
                title={
                  pullPreview.action === "rebind"
                    ? `Switch to ${pullPreview.editionLabel || pullPreview.edition}`
                    : "Pull preview"
                }
                result={pullPreview.result}
              />
              <div className="row">
                <button className="primary" disabled={busy} onClick={acceptYarnSync}>
                  <Check />{" "}
                  {pullPreview.action === "rebind"
                    ? "Accept Rebind"
                    : "Accept Yarnomancy Snapshot"}
                </button>
                <button className="outline" onClick={() => setPullPreview(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {pkgPreview && (
            <div className="impact-box">
              <PreviewSummary title="Package preview" result={pkgPreview.result} />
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
                <small>{item.reason || item.message || item.key}</small>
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
          <div className="sync-card">
            <div
              className="row"
              style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}
            >
              <Segmented
                options={[
                  { value: "note", label: "Note" },
                  { value: "artwork", label: "Artwork" },
                  { value: "sequence", label: "Sequence" },
                ]}
                value={reqKind}
                onChange={setReqKind}
              />
              <small className="muted">
                {reqKind === "sequence"
                  ? "Scope: Publication"
                  : docId
                    ? `Work: ${book.docs?.[docId]?.title || docId}${
                        reqKind === "artwork" && selectedSlot ? ` · ${selectedSlot}` : ""
                      }`
                    : "Scope: Publication"}
              </small>
            </div>
            <textarea
              className="inline-input"
              rows={2}
              style={{ width: "100%", resize: "vertical" }}
              placeholder={
                reqKind === "note"
                  ? "Describe editorial note or passage query for Yarnomancy…"
                  : reqKind === "artwork"
                    ? "Describe artwork request or replacement for Yarnomancy…"
                    : "Describe requested manuscript sequence change for Yarnomancy…"
              }
              value={reqBody}
              onChange={(e) => setReqBody(e.target.value)}
            />
            <div className="row">
              <button
                className="outline"
                disabled={busy || !reqBody.trim()}
                onClick={recordSourceRequest}
              >
                Record request
              </button>
            </div>
          </div>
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
