import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  GitBranch,
  GitCompare,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { Segmented } from "./Scrubber";

export function ReviewPanel() {
  const { book, draft, branch, docId, openDoc, syncFromServer, setToast } = useStudio();
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [replyFor, setReplyFor] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [replyStatus, setReplyStatus] = useState<"open" | "ready" | "resolved" | "rejected">("open");
  const [newBody, setNewBody] = useState("");

  const threads: any[] = draft?.threads || [];
  const visible = threads.filter((t) =>
    filter === "open" ? t.status === "open" || t.status === "ready" : true,
  );

  async function postGeneral() {
    if (!newBody.trim()) return;
    try {
      await send("comment_on_layout", { id: docId, body: newBody.trim() });
      syncFromServer(await send("state", branch ? { alternative: branch } : {}));
      setNewBody("");
      setToast("Review direction posted");
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function sendReply(thread: any) {
    if (!replyBody.trim()) return;
    try {
      await send("reply_to_finding", {
        finding: thread.finding,
        last: thread.last,
        body: replyBody.trim(),
        status: replyStatus,
      });
      syncFromServer(await send("state", branch ? { alternative: branch } : {}));
      setReplyBody("");
      setReplyFor("");
      setToast(`Thread marked ${replyStatus}`);
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  return (
    <div className="panel-stack">
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: "open", label: `Open (${threads.filter((t) => t.status === "open" || t.status === "ready").length})` },
          { value: "all", label: `All (${threads.length})` },
        ]}
      />

      <div className="quick-comment">
        <textarea
          rows={2}
          placeholder="Add review direction for current work… (Alt+drag on canvas to pin a region)"
          value={newBody}
          onChange={(e) => setNewBody(e.target.value)}
        />
        <button className="primary" disabled={!newBody.trim()} onClick={postGeneral}>
          <Send /> Post direction
        </button>
      </div>

      {!visible.length && (
        <p className="empty">No {filter === "open" ? "open" : ""} review threads.</p>
      )}

      {visible.map((t) => {
        const tg = t.currentTarget || t.target;
        return (
          <div key={t.finding} className={`thread-card status-${t.status}`}>
            <div className="row">
              <button
                className="ghost-sm"
                onClick={() => t.id && openDoc(t.id, tg?.page ?? 0)}
              >
                <MessageSquare /> {book.docs[t.id]?.title || "Publication"}
                {tg?.page != null ? ` · p.${tg.page + 1}` : ""}
              </button>
              <em className={`badge ${t.status}`}>
                {t.round ? `${t.round} · ` : ""}
                {t.status}
              </em>
            </div>

            {t.unresolved && (
              <div className="warn-line">
                <AlertTriangle /> Anchor needs attention: {t.unresolved}
              </div>
            )}

            {t.originalProof && (
              <div className="proof-thumb">
                <MediaImg src={t.originalProof} />
              </div>
            )}

            <div className="replies">
              {(t.replies || []).map((r: any) => (
                <div key={r.id} className="reply">
                  <strong>
                    {r.author}
                    {r.timestamp ? ` · ${new Date(r.timestamp).toLocaleDateString()}` : ""}
                  </strong>
                  <p>{r.body}</p>
                  {r.change && (
                    <small className="change-tag">
                      Change: {typeof r.change === "string" ? r.change : JSON.stringify(r.change)}
                    </small>
                  )}
                  {r.proof && (
                    <div className="proof-thumb">
                      <MediaImg src={r.proof} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {replyFor === t.finding ? (
              <div className="reply-box">
                <textarea
                  rows={2}
                  autoFocus
                  placeholder="Write reply…"
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                />
                <Segmented
                  value={replyStatus}
                  onChange={setReplyStatus}
                  options={[
                    { value: "open", label: "Open" },
                    { value: "ready", label: "Ready" },
                    { value: "resolved", label: "Resolved" },
                    { value: "rejected", label: "Reject" },
                  ]}
                />
                <div className="row">
                  <button className="outline" onClick={() => setReplyFor("")}>
                    Cancel
                  </button>
                  <button className="primary" onClick={() => sendReply(t)}>
                    Send
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="outline"
                onClick={() => {
                  setReplyFor(t.finding);
                  setReplyStatus(t.status === "open" ? "resolved" : "open");
                }}
              >
                Reply
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function HistoryPanel({ compareExpanded = false }: { compareExpanded?: boolean }) {
  const {
    book,
    committed,
    draft,
    branch,
    docId,
    dirty,
    openDoc,
    setBranch,
    syncFromServer,
    setToast,
  } = useStudio();
  const [newAltName, setNewAltName] = useState("");
  const [impact, setImpact] = useState<any>(null);
  const [visualCompare, setVisualCompare] = useState<{ before?: string; after?: string; delta?: number } | null>(null);
  const [busy, setBusy] = useState(false);

  async function createAlt() {
    if (!newAltName.trim()) return;
    try {
      const r = await send("create_alternative", {
        expected: committed.revision,
        label: newAltName.trim(),
      });
      const fresh = await send("state", { alternative: r.alternative });
      setBranch(r.alternative, fresh);
      setNewAltName("");
      setToast("Created design alternative");
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function switchAlt(name: string) {
    if (dirty) {
      setToast("Save or discard uncommitted edits before switching branches");
      return;
    }
    try {
      const fresh = await send("state", name ? { alternative: name } : {});
      setBranch(name, fresh);
      setImpact(null);
      setVisualCompare(null);
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function runServerAction(op: string, extra: Record<string, any> = {}) {
    setBusy(true);
    try {
      const res = await send(op, { expected: committed.revision, ...extra });
      const fresh = await send(
        "state",
        op === "accept_alternative" || op === "discard_alternative"
          ? {}
          : branch
            ? { alternative: branch }
            : {},
      );
      if (op === "accept_alternative" || op === "discard_alternative") {
        setBranch("", fresh);
      } else {
        syncFromServer(fresh);
      }
      setToast(`${op.replace(/_/g, " ")} complete`);
      return res;
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function runVisualCompare(altName: string) {
    if (!docId) return;
    setBusy(true);
    try {
      const [imp, beforeRender, afterRender] = await Promise.all([
        send("layout_impact", { expected: committed.revision, alternative: altName }),
        send("render_spread", { id: docId, page: 0 }),
        send("render_spread", { id: docId, page: 0, alternative: altName }),
      ]);
      setImpact(imp);
      setVisualCompare({
        before: beforeRender.url,
        after: afterRender.url,
        delta: (afterRender.total || 0) - (beforeRender.total || 0),
      });
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  const altInfo = branch ? draft.alternatives?.[branch] : null;
  const needsRebase = altInfo && altInfo.base < committed.revision;

  return (
    <div className="panel-stack">
      <small className="section-head">Design alternatives</small>
      {!branch ? (
        <>
          <div className="row">
            <input
              className="inline-input"
              placeholder="New alternative name…"
              value={newAltName}
              onChange={(e) => setNewAltName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && createAlt()}
            />
            <button className="primary" disabled={!newAltName.trim()} onClick={createAlt}>
              <GitBranch /> Branch
            </button>
          </div>
          {Object.entries(draft.alternatives || {}).map(([key, alt]: any) => (
            <div key={key} className="row alt-row">
              <button className="ghost-sm" onClick={() => switchAlt(key)}>
                <GitBranch /> {alt.label} · base r{alt.base}
              </button>
              <div className="row">
                <button
                  className="ghost-sm"
                  title="Compare spreads & impact"
                  onClick={() => runVisualCompare(key)}
                >
                  <GitCompare />
                </button>
                <button
                  className="ghost-sm"
                  title="Discard alternative"
                  onClick={() => runServerAction("discard_alternative", { alternative: key })}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          ))}
        </>
      ) : (
        <div className="branch-box">
          <strong>
            Alternative: {altInfo?.label} (base r{altInfo?.base})
          </strong>
          {needsRebase && (
            <div className="warn-line">
              <AlertTriangle /> Active edition advanced to r{committed.revision}. Rebase before applying.
            </div>
          )}
          <div className="row wrap-chips">
            <button className="outline" onClick={() => switchAlt("")}>
              Return to active
            </button>
            <button
              className="outline"
              disabled={busy}
              onClick={() => runVisualCompare(branch)}
            >
              <GitCompare /> Compare spreads
            </button>
            <button
              className={needsRebase ? "primary" : "outline"}
              disabled={busy}
              onClick={() => runServerAction("rebase_alternative", { alternative: branch })}
            >
              <RefreshCw /> Rebase
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => runServerAction("accept_alternative", { alternative: branch })}
            >
              <Check /> Apply
            </button>
          </div>
        </div>
      )}

      {impact && (
        <div className="impact-box">
          <div className="row">
            <strong>{impact.changes?.length || 0} works affected</strong>
            <small>
              Pages: {impact.before?.join("/")} → {impact.after?.join("/")}
            </small>
          </div>
          {(impact.changes || []).map((c: any) => (
            <button
              key={c.id}
              className="impact-row"
              onClick={() => openDoc(c.id)}
            >
              <strong>{book.docs?.[c.id]?.title || c.id}</strong>
              <small>{(c.reasons || []).join(" · ")}</small>
            </button>
          ))}
        </div>
      )}

      {visualCompare && (
        <div className={compareExpanded ? "ab-grid" : "panel-stack"}>
          {visualCompare.before && (
            <div className="compare-pane">
              <small>Active edition (before)</small>
              <MediaImg src={visualCompare.before} />
            </div>
          )}
          {visualCompare.after && (
            <div className="compare-pane">
              <small>
                Alternative (after · delta {visualCompare.delta! >= 0 ? "+" : ""}
                {visualCompare.delta} pp)
              </small>
              <MediaImg src={visualCompare.after} />
            </div>
          )}
        </div>
      )}

      {!compareExpanded && (
        <>
          <small className="section-head">Saved checkpoints</small>
          <div className="row">
            <button
              className="outline"
              disabled={!draft.undo?.length || busy}
              onClick={() => runServerAction("undo_layout")}
            >
              <RotateCcw /> Undo commit
            </button>
            <button
              className="outline"
              disabled={!draft.redo?.length || busy}
              onClick={() => runServerAction("redo_layout")}
            >
              Redo commit
            </button>
          </div>
          <div className="history-list">
            {(draft.history || []).slice(0, 20).map((entry: any) => (
              <div key={entry.revision} className="row history-row">
                <span>
                  <strong>r{entry.revision}</strong> · {entry.label}
                </span>
                {entry.id === docId && (
                  <button
                    className="ghost-sm"
                    onClick={() =>
                      runServerAction("restore_document", { id: docId, revision: entry.revision })
                    }
                  >
                    Restore work
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
