import React, { useState } from "react";
import { Check, GitBranch, MessageSquare, RotateCcw, Send, Trash2 } from "lucide-react";
import { send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { Segmented } from "./Scrubber";

export function ReviewPanel() {
  const { book, draft, docId, openDoc, syncFromServer, setToast } = useStudio();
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
      syncFromServer(await send("state"));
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
      syncFromServer(await send("state"));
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
          placeholder="Leave direction for agent (or Alt+drag on spread to pin a region)…"
          value={newBody}
          onChange={(e) => setNewBody(e.target.value)}
        />
        <button className="primary" disabled={!newBody.trim()} onClick={postGeneral}>
          <Send /> Post
        </button>
      </div>

      {visible.map((t) => (
        <div key={t.finding} className={`thread-card status-${t.status}`}>
          <div className="row">
            <button className="ghost-sm" onClick={() => t.id && openDoc(t.id)}>
              <MessageSquare /> {book.docs[t.id]?.title || "Edition"}
            </button>
            <em className={`badge-${t.status}`}>{t.status}</em>
          </div>
          {t.originalProof && (
            <div className="thread-proof">
              <MediaImg src={t.originalProof} />
            </div>
          )}
          {(t.replies || []).map((r: any) => (
            <div key={r.id} className="reply-line">
              <strong>{r.author}</strong>
              <p>{r.body}</p>
              {r.proof && (
                <div className="thread-proof">
                  <MediaImg src={r.proof} />
                </div>
              )}
            </div>
          ))}
          {replyFor === t.finding ? (
            <div className="reply-box">
              <textarea
                autoFocus
                rows={2}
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
                  { value: "resolved", label: "Resolve" },
                  { value: "rejected", label: "Reject" },
                ]}
              />
              <div className="row">
                <button className="outline" onClick={() => setReplyFor("")}>
                  Cancel
                </button>
                <button className="primary" onClick={() => sendReply(t)}>
                  Reply
                </button>
              </div>
            </div>
          ) : (
            <button className="ghost-sm" onClick={() => setReplyFor(t.finding)}>
              Reply
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function HistoryPanel() {
  const { committed, draft, branch, docId, dirty, setBranch, syncFromServer, setToast } = useStudio();
  const [newAltName, setNewAltName] = useState("");
  const [impact, setImpact] = useState<any>(null);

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
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function runServerAction(op: string, extra: Record<string, any> = {}) {
    try {
      const res = await send(op, { expected: committed.revision, ...extra });
      const fresh = await send("state", op === "accept_alternative" || op === "discard_alternative" ? {} : branch ? { alternative: branch } : {});
      if (op === "accept_alternative" || op === "discard_alternative") {
        setBranch("", fresh);
      } else {
        syncFromServer(fresh);
      }
      setToast(`${op.replace(/_/g, " ")} complete`);
      return res;
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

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
                <GitBranch /> {alt.label} · r{alt.base}
              </button>
              <button
                className="ghost-sm"
                title="Discard alternative"
                onClick={() => runServerAction("discard_alternative", { alternative: key })}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </>
      ) : (
        <div className="branch-box">
          <strong>Alternative: {draft.alternatives?.[branch]?.label}</strong>
          <div className="row">
            <button className="outline" onClick={() => switchAlt("")}>
              Return to active
            </button>
            <button
              className="outline"
              onClick={async () => {
                try {
                  setImpact(await send("layout_impact", { expected: committed.revision, alternative: branch }));
                } catch (err: any) {
                  setToast(err.message || String(err));
                }
              }}
            >
              Impact
            </button>
            <button
              className="primary"
              onClick={() => runServerAction("accept_alternative", { alternative: branch })}
            >
              <Check /> Apply
            </button>
          </div>
          {impact && (
            <div className="impact-box">
              <small>{impact.changes?.length || 0} works affected</small>
              <p>
                Pages: {impact.before?.join("/")} → {impact.after?.join("/")}
              </p>
            </div>
          )}
        </div>
      )}

      <small className="section-head">Saved checkpoints</small>
      <div className="row">
        <button
          className="outline"
          disabled={!draft.undo?.length}
          onClick={() => runServerAction("undo_layout")}
        >
          <RotateCcw /> Undo commit
        </button>
        <button
          className="outline"
          disabled={!draft.redo?.length}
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
    </div>
  );
}
