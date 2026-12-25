use anyhow::{Result, ensure};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use presswright::{Res, edition, id, key, merge, normalize_package, valid_name, yarnomancy};
use serde::Deserialize;
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row, types::Json as SqlJson};
use std::{env, net::Ipv4Addr, sync::Arc};
use tower_http::services::ServeDir;

mod alternatives;
mod jobs;
mod objects;
mod store;
mod worker;

pub struct AppState {
    pub pool: PgPool,
    pub s3: Option<(aws_sdk_s3::Client, String)>,
    pub lambda: Option<(aws_sdk_lambda::Client, String)>,
    pub origin: Option<HeaderValue>,
    pub bind: Ipv4Addr,
}
pub type Shared = Arc<AppState>;

#[derive(Clone)]
struct Actor(Option<String>);

fn ahara_account(req: &Request) -> Option<String> {
    let jwt = req.headers().get(header::AUTHORIZATION)?.to_str().ok()?;
    let claims: V =
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(jwt.split('.').nth(1)?).ok()?).ok()?;
    let sub = claims["sub"].as_str()?.trim();
    if sub.is_empty() {
        return None;
    }
    Some(
        claims["username"]
            .as_str()
            .filter(|x| !x.trim().is_empty())
            .unwrap_or(sub)
            .to_owned(),
    )
}

fn catalog() -> V {
    let mut tools = vec![];
    for (name, desc, required) in [
        (
            "studio",
            "Open here. Edition revision, counts, settings and volumes.",
            "",
        ),
        (
            "list_documents",
            "Read ordered summaries. Optional volume 0 or 1 and query.",
            "",
        ),
        (
            "read_document",
            "Source, notes, slots and effective design inputs.",
            "id",
        ),
        (
            "read_review_findings",
            "Threads across accessible publications. Filter by publication, volume, finding, status, id and round.",
            "",
        ),
        (
            "comment_on_layout",
            "Comment on edition or id. target may hold part, through, slot, note, region percentages, quote and proof.",
            "expected body",
        ),
        (
            "reply_to_finding",
            "Answer with latest last token and status open, ready, resolved or rejected. Optional proof URL.",
            "finding last body status",
        ),
        (
            "read_layout",
            "Resolved page commands with source IDs. page is zero based.",
            "id",
        ),
        (
            "render_spread",
            "Render a spread to a PNG. page is zero based. Returns image and proof URL.",
            "id",
        ),
        (
            "render_contact_sheet",
            "Preview document openers. Supply ids, up to 16.",
            "ids",
        ),
        (
            "preflight",
            "Inspect layout issues. Optional id or volume.",
            "",
        ),
        (
            "apply_change_set",
            "Atomic changes array of {id,patch} or {id,before} moves. Optional settings and templates patches. See read_document. preview returns draft without writing.",
            "expected",
        ),
        (
            "restore_document",
            "Restore saved local design from revision.",
            "expected id revision",
        ),
        (
            "export_edition",
            "Export id, ids or volume. format pdf, x4, x1a, idml, handoff or archive.",
            "format",
        ),
        (
            "stage_copyfit",
            "Store proposal against source part without changing prose.",
            "expected id part body",
        ),
        (
            "sync_manuscript",
            "Use configured Yarnomancy API. action pull or push, proposal ID for push.",
            "expected action",
        ),
        (
            "create_publication",
            "Create a new edition from a supplied versioned manuscript package or a configured Yarnomancy edition. Supply package or edition.",
            "",
        ),
        (
            "list_assets",
            "List uploaded asset IDs, formats and renditions in this publication.",
            "",
        ),
        (
            "preview_copyfit",
            "Preview new passage wording in every matching source binding without saving. Returns the selected proof and affected occurrences.",
            "id part body",
        ),
        (
            "compare_composition",
            "Compare a work before and after a change set. Returns two proofs with folios and downstream extent delta.",
            "expected id",
        ),
        (
            "discard_copyfit",
            "Withdraw an unsubmitted proposal.",
            "expected proposal",
        ),
        (
            "read_assignment",
            "Inspect current work, neighbors, unclosed directions, detached bindings and revision before editing.",
            "id",
        ),
        (
            "preview_change_set",
            "Render changes without saving. Supply the same changes, orders, templates or settings as apply_change_set and a focus id.",
            "expected id",
        ),
        (
            "audition_art",
            "Render up to twelve candidate assets in the same frame. Pass slot or omit for opener.",
            "id assets",
        ),
        (
            "refresh_package",
            "Compare a versioned package to the current source, or apply with preview false. Keeps customized print order.",
            "expected package",
        ),
        (
            "resolve_binding",
            "Acknowledge one reconciliation key after inspecting the repaired binding.",
            "expected binding",
        ),
        (
            "register_font",
            "Register an uploaded font asset.",
            "expected asset",
        ),
        (
            "fetch_art",
            "Fetch one referenced asset through the configured Yarnomancy API.",
            "asset",
        ),
        (
            "queue_export",
            "Queue a revision-pinned production job. Inspect it with read_jobs.",
            "expected format",
        ),
        (
            "read_jobs",
            "Inspect production jobs and download receipts.",
            "",
        ),
        (
            "create_alternative",
            "Branch the print design at expected. Optionally include initial changes. Returns alternative ID.",
            "expected label",
        ),
        (
            "edit_alternative",
            "Append an atomic layout change to an alternative, preserving the active design.",
            "expected alternative",
        ),
        (
            "rebase_alternative",
            "Replay the alternative on the current layout. Inspect impact before accepting.",
            "expected alternative",
        ),
        (
            "accept_alternative",
            "Commit alternative as one undoable layout change if the base design still matches.",
            "expected alternative",
        ),
        (
            "discard_alternative",
            "Close an alternative without applying it.",
            "expected alternative",
        ),
        (
            "list_alternatives",
            "Saved print design branches and their edits.",
            "",
        ),
        (
            "layout_impact",
            "Compare physical pages in a saved alternative or proposed changes against the active edition. Optional volume.",
            "expected",
        ),
        (
            "undo_layout",
            "Undo last layout change without rewinding discussion or source.",
            "expected",
        ),
        (
            "redo_layout",
            "Reapply the most recently undone layout edit.",
            "expected",
        ),
        (
            "inspect_typography",
            "Font names, hashes, embedding flags, axes, OpenType tags and positioned glyphs. Optional part or sample body.",
            "id",
        ),
        (
            "inspect_bindings",
            "Find ambiguous or unmatched image and annotation anchors in id or volume. Returns suggested part IDs. Repair with placements.{slot}.anchorPart or notes.{note}.anchorPart.",
            "",
        ),
        (
            "freeze_release",
            "Record supplier label and validation evidence body for a set of completed PDF/X job ids.",
            "expected ids label body",
        ),
        (
            "inspect_output",
            "Rasterize an actual completed job PDF. Supply job, zero based page and action color, gray, proof or separations.",
            "job",
        ),
        (
            "read_edition",
            "Active orders, templates, overrides, review and production settings.",
            "",
        ),
        (
            "configure_edition",
            "Apply settings, optionally preview.",
            "expected settings",
        ),
        (
            "define_template",
            "Merge named templates.",
            "expected templates",
        ),
        (
            "define_style",
            "Save a named paragraph style. Supply label and patch.",
            "expected label patch",
        ),
        (
            "move_occurrence",
            "Supply before (omit for end) and optional destination volume.",
            "expected id",
        ),
        (
            "apply_template",
            "Use named template label on occurrence.",
            "expected id label",
        ),
        (
            "place_note",
            "Merge patch for note.",
            "expected id note patch",
        ),
        (
            "select_artwork",
            "Choose asset for slot, default lead.",
            "expected id asset",
        ),
        (
            "edit_container",
            "Replace nested layer by layer ID with patch fields.",
            "expected id layer patch",
        ),
        (
            "rank_templates",
            "Compose and score named template candidates in assets, respecting prominence and adjacent works.",
            "id assets",
        ),
        (
            "propose_source",
            "Record a pending upstream request. action is note, artwork or sequence. No upstream write.",
            "expected action body",
        ),
        ("read_history", "Recent revisions and labels.", ""),
    ] {
        let mut props =
            json!({"publication": {"type": "string", "description": "Publication ID from studio"}});
        if matches!(name, "create_publication" | "refresh_package") {
            props["package"] = json!({"type": "object"});
            props["edition"] = json!({"type": "string"});
        }
        let mut fields = required.split_whitespace().collect::<Vec<_>>();
        if !matches!(
            name,
            "create_publication" | "studio" | "read_review_findings"
        ) {
            fields.push("publication");
        }
        for k in "id stamp job layer note before operationKey change body status author quote query alternative binding component asset slot part finding last round format action proposal label proof".split_whitespace() {
            props[k] = json!({"type": "string"});
        }
        for k in ["volume", "expected", "revision", "page"] {
            props[k] = json!({"type": "integer"});
        }
        for k in ["settings", "templates", "target", "patch"] {
            props[k] = json!({"type": "object"});
        }
        props["orders"] =
            json!({"type": "array", "items": {"type": "array", "items": {"type": "string"}}});
        for k in ["changes", "ids", "assets", "volumes"] {
            props[k] = json!({"type": "array", "items": {"type": if k != "changes" { "string" } else { "object" }}});
        }
        props["preview"] = json!({"type": "boolean"});
        tools.push(json!({"name": name, "description": desc, "inputSchema": {"type": "object", "properties": props, "required": fields}}));
    }
    json!(tools)
}

fn args_digest(op: &str, a: &V) -> String {
    let raw = serde_json::to_vec(&json!([op, a])).unwrap_or_default();
    yarnomancy::hex(&Sha256::digest(raw))
}

async fn run(app: Shared, op: &str, mut a: V, actor: Actor) -> Res {
    if !a.is_object() {
        return Err("Expected an argument object".into());
    }
    if let Some(account) = actor.0 {
        a["author"] = json!(account);
    }
    let op = match op {
        "read_edition" => "state",
        "configure_edition" | "define_template" => "apply_change_set",
        "define_style" => {
            let name = key(&a, "label")?.to_owned();
            a["settings"] = json!({"paragraphStyles": {(name): a["patch"]}});
            "apply_change_set"
        }
        "apply_template" | "place_note" | "select_artwork" | "move_occurrence" => {
            let mut change = json!({"id": key(&a, "id")?});
            if op == "move_occurrence" {
                change["before"] = a["before"].clone();
                change["volume"] = a["volume"].clone();
            } else {
                change["patch"] = match op {
                    "apply_template" => json!({"template": key(&a, "label")?}),
                    "place_note" => json!({"notes": {(key(&a, "note")?): a["patch"]}}),
                    _ => match a["slot"].as_str().unwrap_or("lead") {
                        "lead" => json!({"image": key(&a, "asset")?}),
                        slot => json!({"images": {(slot): key(&a, "asset")?}}),
                    },
                };
            }
            a["changes"] = json!([change]);
            "apply_change_set"
        }
        _ => op,
    };
    if op == "create_publication" {
        let mut package = a["package"].clone();
        if package.is_null() {
            let edition = key(&a, "edition")?;
            package = yarnomancy::pull(edition).await?;
            package["edition"] = json!(edition);
        }
        return store::create(&app.pool, package).await;
    }
    if op == "studio" && a["publication"].is_null() {
        return store::library(&app.pool).await;
    }
    if op == "read_review_findings" {
        let rows = sqlx::query(
            "SELECT p.id, r.state FROM pw_publications p \
             JOIN pw_revisions r ON (p.id, p.head) = (r.publication, r.rev) \
             WHERE ($1::text IS NULL OR p.id = $1)",
        )
        .bind(a["publication"].as_str())
        .fetch_all(&app.pool)
        .await
        .map_err(store::err)?;
        let mut items = vec![];
        for row in rows {
            let state: V = row.get::<SqlJson<V>, _>(1).0;
            for t in state["threads"].as_array().into_iter().flatten() {
                let vol = state["orders"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .position(|v| v.as_array().unwrap().contains(&t["id"]))
                    .or_else(|| t["target"]["volume"].as_u64().map(|v| v as usize));
                if ["status", "id", "round", "finding"]
                    .iter()
                    .all(|p| a[*p].is_null() || a[*p] == t[*p])
                    && (a["volume"].is_null() || a["volume"] == json!(vol))
                {
                    let mut x = t.clone();
                    x["publication"] = json!(row.get::<String, _>(0));
                    x["volume"] = json!(vol);
                    x["revision"] = state["revision"].clone();
                    items.push(x);
                }
            }
        }
        return Ok(json!(items));
    }
    let uid = key(&a, "publication")?;
    if op == "inspect_output" {
        let _ = key(&a, "job")?;
        return worker::invoke_sync(&app, uid, "inspect_output", a.clone(), None, None).await;
    }
    if op == "read_jobs" {
        return jobs::list(&app.pool, uid).await;
    }
    if a["alternative"].is_string()
        && !matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "read_document"
                | "list_documents"
                | "render_spread"
                | "render_contact_sheet"
                | "preflight"
                | "edit_alternative"
                | "accept_alternative"
                | "discard_alternative"
                | "rebase_alternative"
                | "layout_impact"
                | "audition_art"
                | "state"
        )
    {
        return Err(
            "Use edit_alternative for draft changes. Only the active edition can be exported."
                .into(),
        );
    }
    if op == "state" && a["alternative"].is_string() {
        let (book, mut s) = store::read(&app.pool, uid, None).await?;
        if s["volumes"].is_null() {
            s["volumes"] = book["volumes"].clone();
        }
        return alternatives::open(&app.pool, uid, &s, &book, key(&a, "alternative")?, false).await;
    }
    if op == "queue_export" {
        return jobs::enqueue(app.clone(), uid, &a).await;
    }
    if op == "list_assets" {
        let rows = sqlx::query(
            "SELECT asset, variant, mime FROM pw_assets WHERE publication = $1 ORDER BY asset, variant",
        )
        .bind(uid)
        .fetch_all(&app.pool)
        .await
        .map_err(store::err)?;
        return Ok(json!(
            rows.iter()
                .map(|r| json!({
                    "id": r.get::<String, _>(0),
                    "variant": r.get::<String, _>(1),
                    "mime": r.get::<String, _>(2)
                }))
                .collect::<Vec<_>>()
        ));
    }
    if matches!(op, "studio" | "state" | "read_history") {
        let r = sqlx::query(
            "SELECT p.title, r.stamp, r.state, b.manuscript->'volumes' FROM pw_publications p \
             JOIN pw_revisions r ON (r.publication, r.rev) = (p.id, p.head) \
             JOIN pw_sources b ON (b.publication, b.stamp) = (r.publication, r.stamp) \
             WHERE p.id = $1",
        )
        .bind(uid)
        .fetch_optional(&app.pool)
        .await
        .map_err(store::err)?
        .ok_or("Unknown publication")?;
        let s: V = r.get::<SqlJson<V>, _>(2).0;
        let labels = if s["volumes"].is_array() {
            s["volumes"].clone()
        } else {
            r.get::<SqlJson<V>, _>(3).0
        };
        if op == "state" {
            return Ok(s);
        }
        if op == "read_history" {
            return Ok(s["history"].clone());
        }
        return Ok(json!({
            "publication": uid,
            "title": r.get::<String, _>(0),
            "source": r.get::<String, _>(1),
            "volumes": labels,
            "reconciliation": s["reconciliation"],
            "revision": s["revision"],
            "settings": s["settings"],
            "proposals": s["proposals"],
            "ready": s["threads"].as_array().unwrap().iter().filter(|t| t["status"] == "ready").count(),
            "open": s["threads"].as_array().unwrap().iter().filter(|t| t["status"] == "open").count()
        }));
    }
    let read_rev = if matches!(
        op,
        "read_document"
            | "read_layout"
            | "render_spread"
            | "render_contact_sheet"
            | "preflight"
            | "export_edition"
    ) {
        a["revision"].as_u64()
    } else {
        None
    };
    let (mut source, mut s) = store::read(&app.pool, uid, read_rev).await?;
    if s["volumes"].is_null() {
        s["volumes"] = source["volumes"].clone();
    }
    let rev = s["revision"].as_u64().unwrap();
    if op == "list_alternatives" {
        return Ok(json!({"revision": rev, "alternatives": s["alternatives"]}));
    }
    let mut alt_state = false;
    if let Some(name) = a["alternative"].as_str()
        && matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "read_document"
                | "list_documents"
                | "render_spread"
                | "render_contact_sheet"
                | "preflight"
                | "audition_art"
        )
    {
        s = alternatives::open(&app.pool, uid, &s, &source, name, false).await?;
        alt_state = true;
    }
    let k = a["id"].as_str().unwrap_or("");
    let docs = &source["docs"];
    if !k.is_empty()
        && docs.get(k).is_none()
        && !(op == "render_spread" && a["revision"].is_number())
    {
        return Err("Unknown document".into());
    }
    match op {
        "fetch_art" => {
            let asset = key(&a, "asset")?;
            if !valid_name(asset)
                || !docs
                    .as_object()
                    .unwrap()
                    .values()
                    .any(|d| d["art"].as_array().unwrap().contains(&a["asset"]))
            {
                return Err("Unknown source artwork".into());
            }
            let _ = key(&source, "edition")?;
            let (mime, raw) = yarnomancy::fetch_asset(asset).await?;
            if !matches!(mime.as_str(), "image/jpeg" | "image/png" | "image/webp") {
                return Err("Unsupported image".into());
            }
            let (bytes, object) = objects::encode(&app, uid, "assets", raw).await?;
            let added = sqlx::query(
                "INSERT INTO pw_assets(publication, asset, variant, mime, bytes, object_key) \
                 VALUES($1, $2, 'art', $3, $4, $5) ON CONFLICT DO NOTHING",
            )
            .bind(uid)
            .bind(asset)
            .bind(&mime)
            .bind(bytes)
            .bind(object)
            .execute(&app.pool)
            .await
            .map_err(store::err)?
            .rows_affected();
            return Ok(json!({"asset": asset, "added": added}));
        }
        "preview_copyfit" => {
            let (part, body) = (key(&a, "part")?, key(&a, "body")?);
            let original = docs[k]["parts"]
                .as_array()
                .and_then(|l| l.iter().find(|p| p["id"] == part))
                .ok_or("Unknown part")?;
            let page = original["page_id"]
                .as_str()
                .or(docs[k]["page_id"].as_str())
                .map(String::from);
            let mut affected = vec![];
            for (doc_id, doc) in source["docs"].as_object_mut().unwrap() {
                let same_page = page.is_some() && doc["page_id"] == json!(page);
                for p in doc["parts"].as_array_mut().unwrap() {
                    if p["id"] == part
                        && (doc_id == k
                            || same_page
                            || (page.is_some() && p["page_id"] == json!(page)))
                    {
                        p["body"] = json!(body);
                        affected.push(doc_id.clone());
                    }
                }
            }
            let mut args = a.clone();
            args["preview"] = json!(true);
            let mut proof =
                worker::invoke_sync(&app, uid, "render_spread", args, Some(source), Some(s))
                    .await?;
            proof["affected"] = json!(affected);
            return Ok(proof);
        }
        "read_assignment" => {
            let k = key(&a, "id")?;
            let list = s["orders"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|l| l.as_array().filter(|v| v.contains(&a["id"])))
                .ok_or("Unknown work")?;
            let pos = list.iter().position(|x| x == k).unwrap();
            let threads = s["threads"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|x| {
                    (x["id"] == k || x["id"] == "")
                        && (x["status"] == "open" || x["status"] == "ready")
                })
                .collect::<Vec<_>>();
            return Ok(json!({
                "revision": rev,
                "stamp": source["sha"],
                "design": s["design"][k],
                "template": s["templates"][docs[k]["kind"].as_str().unwrap()],
                "before": pos.checked_sub(1).and_then(|i| list.get(i)),
                "after": list.get(pos + 1),
                "threads": threads,
                "reconciliation": s["reconciliation"],
                "instructions": "Read document and layout. Render draft with preview_change_set. Commit using apply_change_set with expected revision, verify the proof, then reply using the latest thread token."
            }));
        }
        "open_publication" => return Ok(json!({"book": source, "state": s})),
        "book" => return Ok(source),
        "list_documents" => {
            let mut r = vec![];
            for vol in 0..s["orders"].as_array().unwrap().len() {
                if !a["volume"].is_null() && a["volume"] != vol {
                    continue;
                }
                for x in s["orders"][vol].as_array().unwrap() {
                    let d = &docs[x.as_str().unwrap()];
                    if d["title"]
                        .as_str()
                        .unwrap()
                        .to_lowercase()
                        .contains(&a["query"].as_str().unwrap_or("").to_lowercase())
                    {
                        r.push(json!({
                            "id": x,
                            "title": d["title"],
                            "volume": vol,
                            "group": d["group"],
                            "kind": d["kind"],
                            "locked": s["design"][x.as_str().unwrap()]["locked"],
                            "review": s["design"][x.as_str().unwrap()]["review"],
                            "notes": d["notes"].as_array().unwrap().len(),
                            "slots": d["slots"].as_array().unwrap().len()
                        }));
                    }
                }
            }
            return Ok(json!(r));
        }
        "read_document" => {
            return Ok(json!({
                "source": docs[key(&a, "id")?],
                "design": s["design"][k],
                "settings": s["settings"],
                "templates": s["templates"],
                "revision": rev,
                "fields": "font, size, leading, margin, paper, ink, background, template, notes.{noteId}.mode (margin, facing, end, inline, overlay, free, foot, hidden), start (any, continuous, recto, verso), align, grid, indent, gap, extent, placements.{slot}.{wrap,anchorPart,contour,clearance}, normalized contour xy pairs, features, axes, frame.{assetId} or slotFrames.{slotId}.{assetId} with zoom,x,y,hue,brightness,contrast,saturate, image, wrap, height, parts.{partId}.{size,align,tracking,letters}, layers[], locked"
            }));
        }
        "rank_templates"
        | "inspect_typography"
        | "inspect_bindings"
        | "read_layout"
        | "render_spread"
        | "render_contact_sheet"
        | "preflight"
        | "audition_art"
        | "export_edition" => {
            let state_override = if alt_state { Some(s) } else { None };
            let mut args = a.clone();
            args["revision"] = json!(rev);
            return worker::invoke_sync(&app, uid, op, args, None, state_override).await;
        }
        _ => {}
    }
    let token = a["operationKey"].as_str().unwrap_or("").to_owned();
    let digest = args_digest(op, &a);
    if !token.is_empty() && !s["receipts"][&token].is_null() {
        let saved = &s["receipts"][&token];
        let matches = saved["digest"].as_str() == Some(digest.as_str())
            || (saved["args"] == a && saved["operation"] == op);
        if !matches {
            return Err("Operation key reused for different request".into());
        }
        return Ok(saved["result"].clone());
    }
    if op != "reply_to_finding" && a["expected"] != rev {
        return Err(format!("Edition changed. Refresh revision {rev}"));
    }
    let mut original_proof = V::Null;
    if op == "comment_on_layout" && !k.is_empty() {
        let target = &a["target"];
        let reviewed = if let Some(branch) = target["alternative"].as_str() {
            Some(alternatives::open(&app.pool, uid, &s, &source, branch, false).await?)
        } else {
            None
        };
        let args = json!({
            "id": k,
            "page": target["page"].as_u64().unwrap_or(0),
            "target": target,
            "revision": rev
        });
        let proof = worker::invoke_sync(&app, uid, "render_spread", args, None, reviewed).await?;
        original_proof = proof["url"].clone();
    }
    let mut receipt = json!({});
    let mut book = None;
    match op {
        "freeze_release" => {
            let rid = id();
            s["releases"][&rid] = jobs::freeze(&app.pool, uid, &a, &s, &source).await?;
            receipt["release"] = json!(rid);
        }
        "propose_source" => {
            if !matches!(key(&a, "action")?, "note" | "artwork" | "sequence") {
                return Err("Unsupported proposal".into());
            }
            let pid = id();
            s["pendingSource"][&pid] = json!({
                "id": k,
                "action": a["action"],
                "body": key(&a, "body")?,
                "target": a["target"],
                "source": source["sha"],
                "status": "pending",
                "author": a["author"]
            });
            receipt["proposal"] = json!(pid);
        }
        "edit_container" => {
            fn edit(v: &mut V, name: &str, patch: &V) -> bool {
                for item in v.as_array_mut().into_iter().flatten() {
                    if item["id"] == name {
                        merge(item, patch);
                        return true;
                    }
                    if item.get("children").is_some() && edit(&mut item["children"], name, patch) {
                        return true;
                    }
                }
                false
            }
            let mut layers = s["design"][k]["layers"].clone();
            if !edit(&mut layers, key(&a, "layer")?, &a["patch"]) {
                return Err("Unknown local layer".into());
            }
            edition::apply(
                &mut s,
                docs,
                &json!({"changes": [{"id": k, "patch": {"layers": layers}}]}),
            )?;
            if a["preview"] == true {
                return Ok(s);
            }
        }
        "comment_on_layout" | "reply_to_finding" => {
            let last = id();
            if op == "comment_on_layout" && a["target"]["region"].is_array() {
                let coords = a["target"]["region"].as_array().unwrap();
                if coords.len() != 4
                    || coords
                        .iter()
                        .any(|n| n.as_f64().is_none_or(|v| !(0.0..=100.0).contains(&v)))
                {
                    return Err("Region must contain four page percentages".into());
                }
            }
            let ts = s["threads"].as_array_mut().unwrap();
            if op == "comment_on_layout" {
                ts.insert(
                    0,
                    json!({
                        "finding": id(),
                        "id": k,
                        "round": a["round"],
                        "target": a["target"],
                        "originalProof": original_proof,
                        "at": rev,
                        "replies": [],
                        "status": "open"
                    }),
                );
            }
            let t = if op == "comment_on_layout" {
                &mut ts[0]
            } else {
                let t = ts
                    .iter_mut()
                    .find(|t| t["finding"] == a["finding"])
                    .ok_or("Unknown finding")?;
                if t["last"] != a["last"] {
                    return Err("New reply. Read the thread again.".into());
                }
                let state = key(&a, "status")?;
                if !["resolved", "ready", "rejected", "open"].contains(&state) {
                    return Err("Invalid status".into());
                }
                t["status"] = json!(state);
                t
            };
            t["last"] = json!(last);
            let status = t["status"].clone();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64;
            t["replies"].as_array_mut().unwrap().push(json!({
                "id": last,
                "timestamp": now,
                "author": a["author"].as_str().unwrap_or("Agent"),
                "body": key(&a, "body")?,
                "proof": a["proof"],
                "change": a["change"],
                "status": status,
                "at": rev
            }));
            receipt = json!({"last": last, "finding": t["finding"]});
        }
        "create_alternative" => {
            let name = id();
            let step = alternatives::patch(&a);
            let mut test = s.clone();
            edition::apply(&mut test, docs, &step)?;
            s["alternatives"][&name] = json!({
                "base": rev,
                "label": key(&a, "label")?,
                "author": a["author"],
                "steps": if step == json!({}) { json!([]) } else { json!([step]) }
            });
            receipt = json!({"alternative": name});
        }
        "edit_alternative"
        | "rebase_alternative"
        | "accept_alternative"
        | "discard_alternative" => {
            let name = key(&a, "alternative")?;
            if op == "rebase_alternative" {
                if s["alternatives"].get(name).is_none() {
                    return Err("Unknown alternative".into());
                }
                s["alternatives"][name]["base"] = json!(rev);
            }
            if op != "discard_alternative" {
                let mut proposal = alternatives::open(
                    &app.pool,
                    uid,
                    &s,
                    &source,
                    name,
                    op == "accept_alternative",
                )
                .await?;
                if op == "edit_alternative" {
                    let step = alternatives::patch(&a);
                    edition::apply(&mut proposal, docs, &step)?;
                    s["alternatives"][name]["steps"]
                        .as_array_mut()
                        .unwrap()
                        .push(step);
                }
                if op == "accept_alternative" {
                    alternatives::copy_layout(&mut s, &proposal);
                }
            }
            if matches!(op, "discard_alternative" | "accept_alternative") {
                s["alternatives"]
                    .as_object_mut()
                    .and_then(|m| m.remove(name))
                    .ok_or("Unknown alternative")?;
            }
            receipt = json!({"alternative": name});
        }
        "undo_layout" | "redo_layout" => {
            receipt =
                alternatives::restore(&app.pool, uid, &mut s, &source, op == "undo_layout").await?;
        }
        "layout_impact" => {
            let mut draft = if let Some(name) = a["alternative"].as_str() {
                alternatives::open(&app.pool, uid, &s, &source, name, false).await?
            } else {
                s.clone()
            };
            edition::apply(&mut draft, docs, &a)?;
            let mut input = a.clone();
            input["baseline"] = json!({});
            alternatives::copy_layout(&mut input["baseline"], &s);
            return worker::invoke_sync(&app, uid, op, input, None, Some(draft)).await;
        }
        "compare_composition" => {
            let mut draft = s.clone();
            edition::apply(&mut draft, docs, &a)?;
            let mut before = a.clone();
            before["preview"] = json!(false);
            before["revision"] = json!(rev);
            let mut after = a.clone();
            after["preview"] = json!(true);
            after["revision"] = json!(rev);
            let mut old =
                worker::invoke_sync(&app, uid, "render_spread", before, None, None).await?;
            let mut new =
                worker::invoke_sync(&app, uid, "render_spread", after, None, Some(draft)).await?;
            let png = old.as_object_mut().unwrap().remove("png");
            let png2 = new.as_object_mut().unwrap().remove("png");
            return Ok(json!({
                "delta": new["total"].as_i64().unwrap() - old["total"].as_i64().unwrap(),
                "before": old,
                "after": new,
                "png": png,
                "png2": png2
            }));
        }
        "apply_change_set" | "preview_change_set" => {
            if let Some(ids) = a["ids"].as_array()
                && (a["settings"].is_object()
                    || a["templates"].is_object()
                    || a["orders"].is_array()
                    || a["volumes"].is_array()
                    || a["changes"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|change| !ids.contains(&change["id"])))
            {
                return Err("Change extends outside declared occurrence scope".into());
            }
            edition::apply(&mut s, docs, &a)?;
            if op == "preview_change_set" {
                let mut args = a.clone();
                args["preview"] = json!(true);
                args["revision"] = json!(rev);
                return worker::invoke_sync(&app, uid, op, args, None, Some(s)).await;
            }
            if a["preview"] == true {
                return Ok(s);
            }
        }
        "resolve_binding" => {
            let item = s["reconciliation"]
                .as_array_mut()
                .and_then(|items| items.iter_mut().find(|x| x["key"] == a["binding"]))
                .ok_or("Unknown binding")?;
            item["resolved"] = json!(true);
        }
        "refresh_package" => {
            let b = normalize_package(a["package"].clone())?;
            if source["edition"] != b["edition"] {
                return Err("Source edition differs".into());
            }
            if b["sha"] == source["sha"] && b != source {
                return Err("Source stamp already used".into());
            }
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, &s);
            receipt = edition::reconcile(&source, &b, &mut s);
            if a["preview"] != false {
                let preview = worker::invoke_sync(
                    &app,
                    uid,
                    "layout_impact",
                    json!({"baseline": baseline, "original": source}),
                    Some(b),
                    Some(s),
                )
                .await;
                match preview {
                    Ok(impact) => receipt["impact"] = impact,
                    Err(err) => receipt["impactError"] = json!(err),
                }
                return Ok(receipt);
            }
            if a["stamp"].is_string() && a["stamp"] != b["sha"] {
                return Err("Source advanced after preview".into());
            }
            book = Some(b);
        }
        "register_font" => {
            let name = key(&a, "asset")?;
            if !name.to_lowercase().ends_with(".ttf") && !name.to_lowercase().ends_with(".otf") {
                return Err("Select a TTF or OTF".into());
            }
            sqlx::query(
                "SELECT 1 FROM pw_assets WHERE publication = $1 AND asset = $2 AND variant = 'font'",
            )
            .bind(uid)
            .bind(name)
            .fetch_one(&app.pool)
            .await
            .map_err(store::err)?;
            if !s["fonts"].is_array() {
                s["fonts"] = json!([]);
            }
            if !s["fonts"].as_array().unwrap().contains(&a["asset"]) {
                s["fonts"].as_array_mut().unwrap().push(json!(name));
            }
        }
        "restore_document" => {
            let doc_key = key(&a, "id")?;
            let r = a["revision"].as_u64().ok_or("revision required")?;
            if s["design"][doc_key]["locked"] == true {
                return Err("Unlock before restoring".into());
            }
            let (_, old) = store::read(&app.pool, uid, Some(r)).await?;
            s["design"][doc_key] = old["design"][doc_key].clone();
        }
        "discard_copyfit" => {
            s["proposals"]
                .as_object_mut()
                .unwrap()
                .remove(key(&a, "proposal")?)
                .ok_or("Unknown proposal")?;
        }
        "stage_copyfit" => {
            let part = docs[k]["parts"]
                .as_array()
                .ok_or("Select a document")?
                .iter()
                .find(|p| p["id"] == a["part"])
                .ok_or("Unknown passage")?;
            let proposal = id();
            receipt["proposal"] = json!(proposal);
            s["proposals"][proposal] =
                json!({"id": k, "source": source["sha"], "part": part, "body": key(&a, "body")?});
        }
        "sync_manuscript" => {
            let act = key(&a, "action")?;
            let edition_id = key(&source, "edition")?;
            if act == "push" && a["preview"] == true {
                return Err("Use stage_copyfit to preview edits".into());
            }
            let mut b = if act == "push" {
                let p = key(&a, "proposal")?;
                if s["proposals"][p]["source"] != source["sha"] {
                    return Err("Outdated proposal".into());
                }
                let proposal = s["proposals"][p].clone();
                s["proposals"].as_object_mut().unwrap().remove(p);
                let pulled = yarnomancy::push(
                    edition_id,
                    key(&source, "sha")?,
                    &proposal,
                    a["author"].as_str().unwrap_or("editor"),
                )
                .await?;
                let normalized = normalize_package(pulled)?;
                let doc = key(&proposal, "id")?;
                if !normalized["docs"][doc]["parts"]
                    .as_array()
                    .is_some_and(|parts| {
                        parts.iter().any(|part| {
                            part["id"] == proposal["part"]["id"]
                                && part["page_id"] == proposal["part"]["page_id"]
                                && part["body"] == proposal["body"]
                        })
                    })
                {
                    return Err("Write outcome unknown. Pull and compare before retry".into());
                }
                s["syncReceipts"][p] = json!({
                    "source": normalized["sha"],
                    "part": proposal["part"]["id"],
                    "page": proposal["part"]["page_id"],
                    "head": normalized["head"]
                });
                normalized
            } else if act == "pull" {
                normalize_package(yarnomancy::pull(edition_id).await?)?
            } else {
                return Err("Invalid sync action".into());
            };
            b["edition"] = source["edition"].clone();
            if b["sha"] == source["sha"] && b != source {
                return Err("Source changed without a new version".into());
            }
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, &s);
            receipt = edition::reconcile(&source, &b, &mut s);
            if a["preview"] == true {
                let preview = worker::invoke_sync(
                    &app,
                    uid,
                    "layout_impact",
                    json!({"baseline": baseline, "original": source}),
                    Some(b),
                    Some(s),
                )
                .await;
                match preview {
                    Ok(impact) => receipt["impact"] = impact,
                    Err(err) => receipt["impactError"] = json!(err),
                }
                return Ok(receipt);
            }
            if a["stamp"].is_string() && a["stamp"] != b["sha"] {
                return Err("Source advanced after preview".into());
            }
            book = Some(b);
        }
        _ => return Err("Unknown operation".into()),
    }
    if matches!(
        op,
        "accept_alternative" | "edit_container" | "apply_change_set" | "restore_document"
    ) {
        alternatives::record(&mut s, rev);
    }
    if book.is_some() {
        s["undo"] = json!([]);
        s["redo"] = json!([]);
    }
    s["revision"] = json!(rev + 1);
    s["history"].as_array_mut().unwrap().insert(
        0,
        json!({
            "revision": rev + 1,
            "author": a["author"],
            "label": a["label"].as_str().unwrap_or(op),
            "id": k
        }),
    );
    s["history"].as_array_mut().unwrap().truncate(120);
    receipt["publication"] = json!(uid);
    receipt["revision"] = json!(rev + 1);
    if !token.is_empty() {
        if !s["receipts"].is_object() {
            s["receipts"] = json!({});
        }
        if !s["receiptOrder"].is_array() {
            s["receiptOrder"] = json!([]);
        }
        s["receipts"][&token] = json!({"digest": digest, "operation": op, "result": receipt});
        let mut expired = Vec::new();
        {
            let order = s["receiptOrder"].as_array_mut().unwrap();
            order.push(json!(token));
            while order.len() > 64 {
                if let Some(old) = order.remove(0).as_str() {
                    expired.push(old.to_string());
                }
            }
        }
        for old in expired {
            s["receipts"].as_object_mut().unwrap().remove(&old);
        }
    }
    store::save(
        &app.pool,
        uid,
        book.as_ref().unwrap_or(&source),
        &s,
        rev,
        book.is_some(),
    )
    .await?;
    Ok(receipt)
}

#[derive(Deserialize)]
struct StageQuery {
    path: String,
    mime: String,
    bytes: usize,
    token: Option<String>,
}

fn parse_media_path(path: &str) -> Option<(String, String, String)> {
    let rest = path.strip_prefix("/media/")?;
    let mut parts = rest.splitn(3, '/');
    let uid = parts.next()?;
    let variant = parts.next()?;
    let asset = parts.next()?;
    if uid.is_empty()
        || !uid.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
        || !matches!(variant, "art" | "proxy" | "font")
        || asset.is_empty()
        || asset.contains("..")
        || asset.contains('/')
        || !valid_name(asset)
    {
        return None;
    }
    Some((uid.to_string(), variant.to_string(), asset.to_string()))
}

fn valid_uuid(s: &str) -> bool {
    s.len() == 36 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

async fn stage(
    State(app): State<Shared>,
    Extension(actor): Extension<Actor>,
    Query(q): Query<StageQuery>,
) -> Response {
    let Some((uid, variant, asset)) = parse_media_path(&q.path) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if q.bytes == 0
        || q.bytes > 48_000_000
        || !matches!(
            q.mime.as_str(),
            "font/otf" | "font/ttf" | "image/jpeg" | "image/png" | "image/webp"
        )
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let owner = actor.0.as_deref().unwrap_or("local");
    if let Some(token) = q.token {
        if !valid_uuid(&token) {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let s3_key = format!("staging/{owner}/{token}");
        let Ok(raw) = objects::get_temp(&app, &s3_key, &q.mime, 48_000_000).await else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        if raw.len() != q.bytes {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let status = store::ingest_asset(&app, &uid, &variant, &asset, &q.mime, raw).await;
        if status.is_success() {
            objects::delete_temp(&app, &s3_key).await;
        }
        return status.into_response();
    }
    let token = id();
    let s3_key = format!("staging/{owner}/{token}");
    match objects::presign_put(&app, &s3_key, &q.mime, Some(q.bytes as i64)).await {
        Ok(url) => (
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({"url": url, "token": token})),
        )
            .into_response(),
        Err(_) => StatusCode::BAD_REQUEST.into_response(),
    }
}

async fn manifest(State(app): State<Shared>, Extension(actor): Extension<Actor>) -> Response {
    let owner = actor.0.as_deref().unwrap_or("local");
    let token = id();
    let s3_key = format!("staging/{owner}/{token}");
    match objects::presign_put(&app, &s3_key, "application/json", None).await {
        Ok(url) => (
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({"url": url, "token": token})),
        )
            .into_response(),
        Err(_) => StatusCode::BAD_REQUEST.into_response(),
    }
}

async fn maybe_offload(app: &AppState, actor: &Actor, value: V, mcp: bool) -> Response {
    let bytes = serde_json::to_vec(&value).unwrap_or_default();
    if app.origin.is_some() && app.s3.is_some() && bytes.len() >= 700 * 1024 {
        let owner = actor.0.as_deref().unwrap_or("local");
        let s3_key = format!("staging/{owner}/{}", id());
        if objects::put_temp(app, &s3_key, "application/json", bytes)
            .await
            .is_ok()
            && let Ok(transfer) = objects::presign_get(app, &s3_key, "application/json").await
        {
            if mcp {
                let text = value["result"]["content"]
                    .as_array()
                    .and_then(|arr| arr.iter().find(|x| x["type"] == "text"))
                    .and_then(|x| x["text"].as_str());
                let summary = match text {
                    Some(t) if t.len() < 512 * 1024 => t,
                    _ => "Large operation result",
                };
                return (
                    [(header::CACHE_CONTROL, "no-store")],
                    Json(json!({
                        "id": value["id"],
                        "jsonrpc": "2.0",
                        "result": {
                            "content": [
                                {"type": "text", "text": summary},
                                {"type": "resource_link", "uri": transfer, "name": "Result", "mimeType": "application/json"}
                            ]
                        }
                    })),
                )
                    .into_response();
            }
            return (
                [(header::CACHE_CONTROL, "no-store")],
                Json(json!({"presswrightTransfer": transfer})),
            )
                .into_response();
        }
        return StatusCode::BAD_GATEWAY.into_response();
    }
    ([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

async fn api(
    State(app): State<Shared>,
    Path(op): Path<String>,
    Extension(actor): Extension<Actor>,
    Json(mut a): Json<V>,
) -> Response {
    if let Some(token) = a["presswrightManifest"].as_str().map(str::to_owned) {
        if !valid_uuid(&token) {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({"error": "Invalid manifest token"})),
            )
                .into_response();
        }
        let owner = actor.0.as_deref().unwrap_or("local");
        let s3_key = format!("staging/{owner}/{token}");
        let raw = match objects::get_temp(&app, &s3_key, "application/json", 48_000_000).await {
            Ok(data) => {
                objects::delete_temp(&app, &s3_key).await;
                data
            }
            Err(e) => {
                return (StatusCode::BAD_REQUEST, Json(json!({"error": e}))).into_response();
            }
        };
        a = match serde_json::from_slice(&raw) {
            Ok(v) => v,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({"error": e.to_string()})),
                )
                    .into_response();
            }
        };
    }
    match run(app.clone(), &op, a, actor.clone()).await {
        Ok(v) => maybe_offload(&app, &actor, v, false).await,
        Err(e) => (StatusCode::CONFLICT, Json(json!({"error": e}))).into_response(),
    }
}

async fn mcp(
    State(app): State<Shared>,
    Extension(actor): Extension<Actor>,
    Json(q): Json<V>,
) -> Response {
    if q.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }
    let r = match q["method"].as_str().unwrap_or("") {
        "initialize" => json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "Presswright", "version": "0.1.0"}
        }),
        "tools/list" => json!({"tools": catalog()}),
        "ping" => json!({}),
        "tools/call" => {
            let p = &q["params"];
            match run(
                app.clone(),
                p["name"].as_str().unwrap_or(""),
                p["arguments"].clone(),
                actor.clone(),
            )
            .await
            {
                Ok(mut v) => {
                    let images =
                        ["png", "png2"].map(|key| v.as_object_mut().and_then(|o| o.remove(key)));
                    let mut content = vec![json!({"type": "text", "text": v.to_string()})];
                    for data in images.into_iter().flatten() {
                        content
                            .push(json!({"type": "image", "mimeType": "image/png", "data": data}));
                    }
                    json!({"content": content})
                }
                Err(e) => json!({"isError": true, "content": [{"type": "text", "text": e}]}),
            }
        }
        _ => {
            return Json(json!({
                "jsonrpc": "2.0",
                "id": q["id"],
                "error": {"code": -32601, "message": "Unknown method"}
            }))
            .into_response();
        }
    };
    maybe_offload(
        &app,
        &actor,
        json!({"jsonrpc": "2.0", "id": q["id"], "result": r}),
        true,
    )
    .await
}

async fn check(State(app): State<Shared>, mut req: Request, next: Next) -> Response {
    if req.uri().path() == "/health" {
        return next.run(req).await;
    }
    if let Some(origin) = &app.origin {
        // The shared ALB validates web, agent, and API-key JWTs before invoking Lambda.
        let mut response = if let Some(account) = ahara_account(&req) {
            req.extensions_mut().insert(Actor(Some(account)));
            next.run(req).await
        } else {
            StatusCode::UNAUTHORIZED.into_response()
        };
        response
            .headers_mut()
            .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
        return response;
    }
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    let name = host.split(':').next().unwrap_or_default();
    if !(name.parse::<Ipv4Addr>() == Ok(app.bind)
        || (app.bind.is_loopback() && name == "localhost"))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    req.extensions_mut().insert(Actor(None));
    next.run(req).await
}

#[tokio::main]
async fn main() -> Result<()> {
    let lambda = env::var_os("AWS_LAMBDA_RUNTIME_API").is_some();
    let origin = if lambda {
        Some(env::var("APP_BASE_URL")?.parse()?)
    } else {
        None
    };
    let pool = store::connect(lambda).await?;
    let aws_cfg =
        if env::var_os("ASSET_BUCKET").is_some() || env::var_os("WORKER_FUNCTION").is_some() {
            Some(aws_config::load_defaults(aws_config::BehaviorVersion::latest()).await)
        } else {
            None
        };
    let s3 = if let Ok(bucket) = env::var("ASSET_BUCKET") {
        Some((aws_sdk_s3::Client::new(aws_cfg.as_ref().unwrap()), bucket))
    } else {
        ensure!(!lambda, "Lambda requires ASSET_BUCKET");
        None
    };
    let worker_lambda = if let Ok(name) = env::var("WORKER_FUNCTION") {
        Some((aws_sdk_lambda::Client::new(aws_cfg.as_ref().unwrap()), name))
    } else {
        ensure!(!lambda, "Lambda requires WORKER_FUNCTION");
        None
    };
    let bind: Ipv4Addr = env::var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1".into())
        .parse()?;
    ensure!(
        bind.is_loopback() || bind.is_private(),
        "Bind to a private LAN or loopback address"
    );
    let state = Arc::new(AppState {
        pool,
        s3,
        lambda: worker_lambda,
        origin,
        bind,
    });
    let router = Router::new()
        .route("/api/{op}", post(api))
        .route("/mcp", post(mcp))
        .route("/stage", post(stage))
        .route("/manifest", post(manifest))
        .route("/health", get(|| async { "ok" }))
        .route(
            "/media/{uid}/{variant}/{asset}",
            get(store::asset).put(store::upload),
        )
        .route("/proofs/{filename}", get(store::proof))
        .layer(DefaultBodyLimit::max(if lambda {
            950 * 1024
        } else {
            48_000_000
        }))
        .route_layer(middleware::from_fn_with_state(state.clone(), check))
        .with_state(state);
    if lambda {
        lambda_http::run(router)
            .await
            .map_err(|e| anyhow::anyhow!(e.to_string()))?;
    } else {
        let port: u16 = env::var("PORT").unwrap_or_else(|_| "3610".into()).parse()?;
        let listener = tokio::net::TcpListener::bind((bind, port)).await?;
        println!("Presswright http://{}", listener.local_addr()?);
        axum::serve(listener, router.fallback_service(ServeDir::new("dist"))).await?;
    }
    Ok(())
}
