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
use presswright::{Res, edition, id, key, mcp, merge, normalize_package, valid_name, yarnomancy};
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
    pub yarn_pool: Option<PgPool>,
    pub yarn_bucket: Option<String>,
    pub s3: Option<(aws_sdk_s3::Client, String)>,
    pub lambda: Option<(aws_sdk_lambda::Client, String)>,
    pub origin: Option<HeaderValue>,
    pub bind: Ipv4Addr,
}
pub type Shared = Arc<AppState>;

#[derive(Clone)]
struct Actor {
    account: Option<String>,
    bearer: Option<String>,
}

fn ahara_actor(req: &Request) -> Option<(String, String)> {
    let raw = req.headers().get(header::AUTHORIZATION)?.to_str().ok()?;
    let bearer = raw
        .strip_prefix("Bearer ")
        .or_else(|| raw.strip_prefix("bearer "))
        .unwrap_or(raw)
        .trim();
    if bearer.is_empty() {
        return None;
    }
    let claims: V =
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(bearer.split('.').nth(1)?).ok()?).ok()?;
    let sub = claims["sub"].as_str()?.trim();
    if sub.is_empty() {
        return None;
    }
    let account = claims["username"]
        .as_str()
        .filter(|x| !x.trim().is_empty())
        .unwrap_or(sub)
        .to_owned();
    Some((account, bearer.to_owned()))
}

fn check_scope(a: &V) -> Result<(), String> {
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
    Ok(())
}

fn restore_patch(current: &V, target: &V) -> V {
    let mut out = serde_json::Map::new();
    if let Some(cur) = current.as_object() {
        for k in cur.keys() {
            if !target.as_object().is_some_and(|t| t.contains_key(k)) {
                out.insert(k.clone(), V::Null);
            }
        }
    }
    if let Some(tgt) = target.as_object() {
        for (k, v) in tgt {
            out.insert(k.clone(), v.clone());
        }
    }
    V::Object(out)
}

fn args_digest(op: &str, a: &V) -> String {
    let raw = serde_json::to_vec(&json!([op, a])).unwrap_or_default();
    yarnomancy::hex(&Sha256::digest(raw))
}

fn push_unique_id(out: &mut Vec<String>, candidate: &str) {
    if !candidate.is_empty() && !out.iter().any(|existing| existing == candidate) {
        out.push(candidate.to_owned());
    }
}

fn affected_ids(op: &str, a: &V, before: &V, after: &V, receipt: &V) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(doc_id) = a["id"].as_str() {
        push_unique_id(&mut out, doc_id);
    }
    if !matches!(op, "edit_alternative" | "create_alternative") {
        for change in a["changes"].as_array().into_iter().flatten() {
            if let Some(doc_id) = change["id"].as_str() {
                push_unique_id(&mut out, doc_id);
            }
        }
    }
    if let Some(doc_id) = receipt["migrated"]["id"].as_str() {
        push_unique_id(&mut out, doc_id);
    }
    if before["design"] != after["design"] {
        let mut keys: Vec<&str> = Vec::new();
        for map in [before["design"].as_object(), after["design"].as_object()]
            .into_iter()
            .flatten()
        {
            for key in map.keys() {
                if !keys.contains(&key.as_str()) {
                    keys.push(key.as_str());
                }
            }
        }
        keys.sort_unstable();
        for key in keys {
            if before["design"].get(key) != after["design"].get(key) {
                push_unique_id(&mut out, key);
            }
        }
    }
    if before["orders"] != after["orders"] || (op == "apply_change_set" && a["orders"].is_array()) {
        let pos_in = |orders: &V, target: &str| -> Option<(usize, usize)> {
            orders.as_array().and_then(|vols| {
                vols.iter().enumerate().find_map(|(vi, list)| {
                    list.as_array()
                        .and_then(|arr| arr.iter().position(|x| x == target))
                        .map(|pi| (vi, pi))
                })
            })
        };
        for list in after["orders"]
            .as_array()
            .into_iter()
            .flatten()
            .chain(before["orders"].as_array().into_iter().flatten())
        {
            for item in list.as_array().into_iter().flatten() {
                if let Some(doc_id) = item.as_str()
                    && pos_in(&before["orders"], doc_id) != pos_in(&after["orders"], doc_id)
                {
                    push_unique_id(&mut out, doc_id);
                }
            }
        }
    }
    if before["volumes"] != after["volumes"] {
        let before_vols = before["volumes"].as_array();
        let after_vols = after["volumes"].as_array();
        let count = before_vols
            .map_or(0, Vec::len)
            .max(after_vols.map_or(0, Vec::len));
        for vi in 0..count {
            if before_vols.and_then(|v| v.get(vi)) != after_vols.and_then(|v| v.get(vi)) {
                for doc_id in after["orders"]
                    .get(vi)
                    .and_then(V::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(V::as_str)
                {
                    push_unique_id(&mut out, doc_id);
                }
            }
        }
    }
    out
}

fn advance_current_alternative_bases(s: &mut V, prev_rev: u64, next_rev: u64) {
    if let Some(alts) = s["alternatives"].as_object_mut() {
        for alt in alts.values_mut() {
            if alt["base"].as_u64() == Some(prev_rev) {
                alt["base"] = json!(next_rev);
            }
        }
    }
}

fn normalize_op<'a>(op: &'a str, a: &mut V) -> Result<&'a str, String> {
    Ok(match op {
        "read_edition" => "state",
        "configure_edition" | "define_template" => "apply_change_set",
        "define_style" => {
            let name = key(a, "label")?.to_owned();
            a["settings"] = json!({"paragraphStyles": {(name): a["patch"]}});
            "apply_change_set"
        }
        "apply_template" | "place_note" | "select_artwork" | "move_occurrence" => {
            let mut change = json!({"id": key(a, "id")?});
            if op == "move_occurrence" {
                change["before"] = a["before"].clone();
                change["volume"] = a["volume"].clone();
            } else {
                change["patch"] = match op {
                    "apply_template" => json!({"template": key(a, "label")?}),
                    "place_note" => json!({"notes": {(key(a, "note")?): a["patch"]}}),
                    _ => match a["slot"].as_str().unwrap_or("lead") {
                        "lead" => json!({"image": key(a, "asset")?}),
                        slot => json!({"images": {(slot): key(a, "asset")?}}),
                    },
                };
            }
            a["changes"] = json!([change]);
            "apply_change_set"
        }
        _ => op,
    })
}

async fn run_review_findings(app: &Shared, a: &V) -> Res {
    let rows = sqlx::query(
        "SELECT t.publication, p.head, p.state->'orders', t.finding, t.doc_id, t.status, \
         t.round, t.target, t.current_target, t.original_proof, t.at_rev, t.last_reply, \
         t.unresolved, t.replies \
         FROM pw_threads t \
         JOIN pw_publications p ON p.id = t.publication \
         WHERE ($1::text IS NULL OR t.publication = $1) \
         ORDER BY t.created_at DESC",
    )
    .bind(a["publication"].as_str())
    .fetch_all(&app.pool)
    .await
    .map_err(store::err)?;
    let mut items = vec![];
    for row in rows {
        let pub_id: String = row.get(0);
        let rev: i64 = row.get(1);
        let orders: V = row.get::<SqlJson<V>, _>(2).0;
        let doc_id: String = row.get(4);
        let target: Option<V> = row.get::<Option<SqlJson<V>>, _>(7).map(|x| x.0);
        let mut t = json!({
            "finding": row.get::<String, _>(3),
            "id": doc_id,
            "status": row.get::<String, _>(5),
            "round": row.get::<Option<String>, _>(6),
            "target": target,
            "originalProof": row.get::<Option<String>, _>(9),
            "at": row.get::<i64, _>(10),
            "last": row.get::<String, _>(11),
            "replies": row.get::<SqlJson<V>, _>(13).0
        });
        if let Some(ct) = row.get::<Option<SqlJson<V>>, _>(8) {
            t["currentTarget"] = ct.0;
        }
        if let Some(u) = row.get::<Option<String>, _>(12) {
            t["unresolved"] = json!(u);
        }
        let vol = orders
            .as_array()
            .and_then(|arr| {
                arr.iter()
                    .position(|v| v.as_array().is_some_and(|list| list.contains(&t["id"])))
            })
            .or_else(|| t["target"]["volume"].as_u64().map(|v| v as usize));
        if ["status", "id", "round", "finding"]
            .iter()
            .all(|p| a[*p].is_null() || a[*p] == t[*p])
            && (a["volume"].is_null() || a["volume"] == json!(vol))
        {
            t["publication"] = json!(pub_id);
            t["volume"] = json!(vol);
            t["revision"] = json!(rev);
            items.push(t);
        }
    }
    Ok(json!(items))
}

async fn run_studio_summary(app: &Shared, uid: &str, op: &str) -> Res {
    let r = sqlx::query(
        "SELECT p.title, p.stamp, p.state, b.manuscript->'volumes', \
         (SELECT count(*) FROM pw_threads t WHERE t.publication = p.id AND t.status = 'open'), \
         (SELECT count(*) FROM pw_threads t WHERE t.publication = p.id AND t.status = 'ready') \
         FROM pw_publications p \
         JOIN pw_sources b ON (b.publication, b.stamp) = (p.id, p.stamp) \
         WHERE p.id = $1 AND p.state IS NOT NULL",
    )
    .bind(uid)
    .fetch_optional(&app.pool)
    .await
    .map_err(store::err)?
    .ok_or("Unknown publication")?;
    let mut s: V = r.get::<SqlJson<V>, _>(2).0;
    let labels = if s["volumes"].is_array() {
        s["volumes"].clone()
    } else {
        r.get::<SqlJson<V>, _>(3).0
    };
    if op == "state" {
        s["threads"] = json!(store::load_threads(&app.pool, uid).await?);
        return Ok(s);
    }
    if op == "read_history" {
        return Ok(s["history"].clone());
    }
    Ok(json!({
        "publication": uid,
        "title": r.get::<String, _>(0),
        "source": r.get::<String, _>(1),
        "volumes": labels,
        "reconciliation": s["reconciliation"],
        "revision": s["revision"],
        "settings": s["settings"],
        "proposals": s["proposals"],
        "pendingSource": s["pendingSource"],
        "open": r.get::<i64, _>(4),
        "ready": r.get::<i64, _>(5)
    }))
}

async fn run_fetch_art(app: &Shared, uid: &str, a: &V, source: &V, bearer: Option<&str>) -> Res {
    let docs = &source["docs"];
    let asset = key(a, "asset")?;
    let known_art = docs.as_object().is_some_and(|map| {
        map.values().any(|d| {
            d["art"]
                .as_array()
                .is_some_and(|list| list.contains(&a["asset"]))
        })
    });
    if !valid_name(asset) || !known_art {
        return Err("Unknown source artwork".into());
    }
    let _ = key(source, "edition")?;
    if let Some(yarn) = &app.yarn_pool
        && yarnomancy::read_asset_db(yarn, asset).await?.is_some()
    {
        return Ok(json!({"asset": asset, "added": 0, "shared": true}));
    }
    let (mime, raw) = yarnomancy::fetch_asset(asset, bearer).await?;
    if !matches!(mime.as_str(), "image/jpeg" | "image/png" | "image/webp") {
        return Err("Unsupported image".into());
    }
    let (bytes, object) = objects::encode(app, uid, "assets", raw).await?;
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
    Ok(json!({"asset": asset, "added": added}))
}

async fn run_preview_copyfit(app: &Shared, uid: &str, a: &V, k: &str, mut source: V, s: V) -> Res {
    let (part, body) = (key(a, "part")?, key(a, "body")?);
    let original = source["docs"][k]["parts"]
        .as_array()
        .and_then(|l| l.iter().find(|p| p["id"] == part))
        .ok_or("Unknown part")?;
    let page = original["page_id"]
        .as_str()
        .or(source["docs"][k]["page_id"].as_str())
        .map(String::from);
    let mut affected = vec![];
    if let Some(map) = source["docs"].as_object_mut() {
        for (doc_id, doc) in map {
            let same_page = page.is_some() && doc["page_id"] == json!(page);
            if let Some(parts) = doc["parts"].as_array_mut() {
                for p in parts {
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
        }
    }
    let mut args = a.clone();
    args["preview"] = json!(true);
    let mut proof =
        worker::invoke_sync(app, uid, "render_spread", args, Some(source), Some(s)).await?;
    proof["affected"] = json!(affected);
    Ok(proof)
}

fn run_list_documents(a: &V, docs: &V, s: &V) -> Res {
    let mut r = vec![];
    let orders = s["orders"].as_array().ok_or("Missing orders")?;
    let needle = a["query"].as_str().unwrap_or("").to_lowercase();
    for (vol, list) in orders.iter().enumerate() {
        if !a["volume"].is_null() && a["volume"] != vol {
            continue;
        }
        for x in list.as_array().into_iter().flatten() {
            let Some(doc_id) = x.as_str() else { continue };
            let d = &docs[doc_id];
            let title = d["title"].as_str().unwrap_or("");
            if title.to_lowercase().contains(&needle) {
                r.push(json!({
                    "id": x,
                    "title": d["title"],
                    "volume": vol,
                    "group": d["group"],
                    "kind": d["kind"],
                    "locked": s["design"][doc_id]["locked"],
                    "review": s["design"][doc_id]["review"],
                    "notes": d["notes"].as_array().map_or(0, Vec::len),
                    "slots": d["slots"].as_array().map_or(0, Vec::len)
                }));
            }
        }
    }
    Ok(json!(r))
}

struct OpCtx<'a> {
    app: &'a Shared,
    uid: &'a str,
    op: &'a str,
    a: &'a V,
    rev: u64,
    bearer: Option<&'a str>,
}

async fn try_read_op(
    ctx: &OpCtx<'_>,
    source: &V,
    s: &V,
    alt_state: bool,
) -> Result<Option<V>, String> {
    let (app, uid, op, a, rev, bearer) = (ctx.app, ctx.uid, ctx.op, ctx.a, ctx.rev, ctx.bearer);
    let k = a["id"].as_str().unwrap_or("");
    let docs = &source["docs"];
    let res = match op {
        "fetch_art" => run_fetch_art(app, uid, a, source, bearer).await?,
        "preview_copyfit" => run_preview_copyfit(app, uid, a, k, source.clone(), s.clone()).await?,
        "read_assignment" => {
            let k = key(a, "id")?;
            let list = s["orders"]
                .as_array()
                .and_then(|orders| {
                    orders
                        .iter()
                        .find_map(|l| l.as_array().filter(|v| v.contains(&a["id"])))
                })
                .ok_or("Unknown work")?;
            let pos = list.iter().position(|x| x == k).ok_or("Unknown work")?;
            let threads: Vec<&V> = s["threads"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|x| {
                    (x["id"] == k || x["id"] == "")
                        && (x["status"] == "open" || x["status"] == "ready")
                })
                .collect();
            let kind = docs[k]["kind"].as_str().unwrap_or("prose");
            let tpl_key = s["design"][k]["template"].as_str().unwrap_or(kind);
            json!({
                "revision": rev,
                "stamp": source["sha"],
                "design": s["design"][k],
                "template": s["templates"][tpl_key],
                "before": pos.checked_sub(1).and_then(|i| list.get(i)),
                "after": list.get(pos + 1),
                "threads": threads,
                "reconciliation": s["reconciliation"],
                "instructions": "Read document and layout. Render draft with preview_change_set. Commit using apply_change_set with expected revision, verify the proof, then reply using the latest thread token."
            })
        }
        "open_publication" => json!({"book": source, "state": s}),
        "book" => source.clone(),
        "list_documents" => run_list_documents(a, docs, s)?,
        "read_document" => json!({
            "source": docs[key(a, "id")?],
            "design": s["design"][k],
            "settings": s["settings"],
            "templates": s["templates"],
            "revision": rev
        }),
        "rank_templates"
        | "inspect_typography"
        | "inspect_bindings"
        | "inspect_asset"
        | "read_layout"
        | "render_spread"
        | "render_contact_sheet"
        | "preflight"
        | "audition_art"
        | "export_edition" => {
            let state_override = if alt_state { Some(s.clone()) } else { None };
            let mut args = a.clone();
            args["revision"] = json!(rev);
            worker::invoke_sync(app, uid, op, args, None, state_override).await?
        }
        _ => return Ok(None),
    };
    Ok(Some(res))
}

async fn run_comment_on_layout(
    ctx: &OpCtx<'_>,
    source: &V,
    s: &V,
    k: &str,
    idem: Option<(&str, &str, &str)>,
) -> Res {
    let (app, uid, a, rev) = (ctx.app, ctx.uid, ctx.a, ctx.rev);
    if a["target"]["region"].is_array() {
        let coords = a["target"]["region"].as_array().ok_or("Invalid region")?;
        if coords.len() != 4
            || coords
                .iter()
                .any(|n| n.as_f64().is_none_or(|v| !(0.0..=100.0).contains(&v)))
        {
            return Err("Region must contain four page percentages".into());
        }
    }
    let original_proof = if !k.is_empty() {
        let target = &a["target"];
        let reviewed = if let Some(branch) = target["alternative"].as_str() {
            Some(alternatives::open(&app.pool, uid, s, source, branch, false).await?)
        } else {
            None
        };
        let args = json!({
            "id": k,
            "page": target["page"].as_u64().unwrap_or(0),
            "target": target,
            "revision": rev
        });
        let proof = worker::invoke_sync(app, uid, "render_spread", args, None, reviewed).await?;
        proof["url"].as_str().map(str::to_owned)
    } else {
        None
    };
    store::create_thread(
        &app.pool,
        uid,
        k,
        rev as i64,
        a["round"].as_str(),
        &a["target"],
        original_proof.as_deref(),
        a["author"].as_str().unwrap_or("Reviewer"),
        key(a, "body")?,
        idem,
    )
    .await
}

async fn run_compare_composition(
    app: &Shared,
    uid: &str,
    a: &V,
    source: &V,
    s: &V,
    rev: u64,
) -> Res {
    check_scope(a)?;
    let mut draft = s.clone();
    edition::apply(&mut draft, &source["docs"], a)?;
    let mut before = a.clone();
    before["preview"] = json!(false);
    before["revision"] = json!(rev);
    let mut after = a.clone();
    after["preview"] = json!(true);
    after["revision"] = json!(rev);
    let (mut old, mut new) = tokio::try_join!(
        worker::invoke_sync(app, uid, "render_spread", before, None, None),
        worker::invoke_sync(app, uid, "render_spread", after, None, Some(draft))
    )?;
    let png = old.as_object_mut().and_then(|o| o.remove("png"));
    let png2 = new.as_object_mut().and_then(|o| o.remove("png"));
    let moved_volume = old["volume"] != new["volume"];
    let delta = if moved_volume {
        0
    } else {
        new["total"].as_i64().unwrap_or(0) - old["total"].as_i64().unwrap_or(0)
    };
    let mut changed_regions = vec![];
    if old["bindings"] != new["bindings"] {
        for page in new["bindings"].as_array().into_iter().flatten() {
            changed_regions.push(json!({
                "folio": page["folio"],
                "count": page["objects"].as_array().map_or(0, Vec::len)
            }));
        }
    }
    Ok(json!({
        "delta": delta,
        "movedVolume": moved_volume,
        "changedRegions": changed_regions,
        "before": old,
        "after": new,
        "png": png,
        "png2": png2
    }))
}

fn run_resolve_binding(a: &V, docs: &V, s: &mut V, receipt: &mut V) -> Result<(), String> {
    let item_clone = s["reconciliation"]
        .as_array()
        .and_then(|items| items.iter().find(|x| x["key"] == a["binding"]))
        .cloned()
        .ok_or("Unknown binding")?;
    if let Some(target_part) = a["part"].as_str() {
        let from_part = item_clone["from"]
            .as_str()
            .filter(|p| !p.is_empty())
            .ok_or("This reconciliation finding has no source passage to migrate")?;
        let doc_id = item_clone["id"]
            .as_str()
            .filter(|d| !d.is_empty())
            .ok_or("This reconciliation finding has no target work")?;
        if s["design"][doc_id]["locked"] == true {
            return Err("Unlock before migrating bindings".into());
        }
        let valid = docs[doc_id]["parts"]
            .as_array()
            .is_some_and(|arr| arr.iter().any(|p| p["id"] == target_part));
        if !valid {
            return Err("Unknown target passage for migration".into());
        }
        if let Some(candidates) = item_clone["candidates"].as_array()
            && !candidates.is_empty()
            && !candidates.iter().any(|c| c == target_part)
        {
            receipt["warning"] = json!(format!(
                "Target passage {target_part} was not listed among lineage candidates"
            ));
        }
        let local = &mut s["design"][doc_id];
        if from_part != target_part
            && let Some(old_ov) = local["parts"]
                .as_object_mut()
                .and_then(|m| m.remove(from_part))
        {
            merge(&mut local["parts"][target_part], &old_ov);
        }
        for kind in ["notes", "placements"] {
            for entry in local[kind]
                .as_object_mut()
                .into_iter()
                .flatten()
                .map(|(_, v)| v)
            {
                if entry["anchorPart"] == from_part {
                    entry["anchorPart"] = json!(target_part);
                }
            }
        }
        receipt["migrated"] = json!({"id": doc_id, "from": from_part, "to": target_part});
    }
    if let Some(item) = s["reconciliation"]
        .as_array_mut()
        .and_then(|items| items.iter_mut().find(|x| x["key"] == a["binding"]))
    {
        item["resolved"] = json!(true);
    }
    Ok(())
}

async fn run_sync_manuscript(
    app: &Shared,
    uid: &str,
    a: &V,
    source: &V,
    s: &mut V,
    bearer: Option<&str>,
) -> Result<(V, Option<V>, bool), String> {
    let act = key(a, "action")?;
    if act == "push" && a["preview"] == true {
        return Err("Use stage_copyfit to preview edits".into());
    }
    let target_edition = if act == "rebind" {
        key(a, "edition")?.to_string()
    } else {
        key(source, "edition")?.to_string()
    };
    let mut b = if act == "push" {
        let p = key(a, "proposal")?;
        if s["proposals"][p]["source"] != source["sha"] {
            return Err("Outdated proposal".into());
        }
        let proposal = s["proposals"][p].clone();
        if let Some(map) = s["proposals"].as_object_mut() {
            map.remove(p);
        }
        let pulled = if let Some(yarn) = &app.yarn_pool {
            yarnomancy::push_db(yarn, &target_edition, key(source, "sha")?, &proposal).await?
        } else {
            yarnomancy::push(
                &target_edition,
                key(source, "sha")?,
                &proposal,
                a["author"].as_str().unwrap_or("editor"),
                bearer,
            )
            .await?
        };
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
    } else if act == "pull" || act == "rebind" {
        let pulled = if let Some(yarn) = &app.yarn_pool {
            yarnomancy::pull_db(yarn, &target_edition).await?
        } else {
            yarnomancy::pull(&target_edition, bearer).await?
        };
        normalize_package(pulled)?
    } else {
        return Err("Invalid sync action".into());
    };
    if b["edition"].as_str().is_none_or(str::is_empty) {
        b["edition"] = json!(target_edition);
    }
    if b["sha"] == source["sha"] && b != *source {
        return Err("Source changed without a new version".into());
    }
    let mut baseline = json!({});
    alternatives::copy_layout(&mut baseline, s);
    let mut receipt = edition::reconcile(source, &b, s);
    if a["preview"] == true {
        let preview = worker::invoke_sync(
            app,
            uid,
            "layout_impact",
            json!({"baseline": baseline, "original": source}),
            Some(b),
            Some(s.clone()),
        )
        .await;
        match preview {
            Ok(impact) => receipt["impact"] = impact,
            Err(err) => receipt["impactError"] = json!(err),
        }
        return Ok((receipt, None, true));
    }
    if a["stamp"].is_string() && a["stamp"] != b["sha"] {
        return Err("Source advanced after preview".into());
    }
    Ok((receipt, Some(b), false))
}

async fn run_alternative_op(
    app: &Shared,
    uid: &str,
    op: &str,
    a: &V,
    source: &V,
    s: &mut V,
    rev: u64,
) -> Res {
    let name = key(a, "alternative")?;
    if op == "rebase_alternative" {
        if s["alternatives"].get(name).is_none() {
            return Err("Unknown alternative".into());
        }
        s["alternatives"][name]["base"] = json!(rev);
    }
    if op != "discard_alternative" {
        let mut proposal =
            alternatives::open(&app.pool, uid, s, source, name, op == "accept_alternative").await?;
        if op == "edit_alternative" {
            let step = alternatives::patch(a);
            edition::apply(&mut proposal, &source["docs"], &step)?;
            s["alternatives"][name]["steps"]
                .as_array_mut()
                .ok_or("Corrupt alternative steps")?
                .push(step);
        }
        if op == "accept_alternative" {
            alternatives::copy_layout(s, &proposal);
        }
    }
    if matches!(op, "discard_alternative" | "accept_alternative") {
        s["alternatives"]
            .as_object_mut()
            .and_then(|m| m.remove(name))
            .ok_or("Unknown alternative")?;
    }
    Ok(json!({"alternative": name}))
}

async fn run_mutation(
    ctx: &OpCtx<'_>,
    source: &V,
    s: &mut V,
) -> Result<(V, Option<V>, Option<V>), String> {
    let (app, uid, op, a, rev, bearer) = (ctx.app, ctx.uid, ctx.op, ctx.a, ctx.rev, ctx.bearer);
    let k = a["id"].as_str().unwrap_or("");
    let docs = &source["docs"];
    let mut receipt = json!({});
    let mut book = None;
    match op {
        "freeze_release" => {
            let rid = id();
            s["releases"][&rid] = jobs::freeze(&app.pool, uid, a, s, source).await?;
            receipt["release"] = json!(rid);
        }
        "propose_source" => {
            let act = key(a, "action")?;
            if act == "withdraw" {
                let pid = key(a, "proposal")?;
                s["pendingSource"]
                    .as_object_mut()
                    .and_then(|m| m.remove(pid))
                    .ok_or("Unknown proposal")?;
                receipt["withdrawn"] = json!(pid);
            } else {
                if !matches!(act, "note" | "artwork" | "sequence") {
                    return Err("Unsupported proposal".into());
                }
                let pid = id();
                s["pendingSource"][&pid] = json!({
                    "id": k,
                    "action": a["action"],
                    "body": key(a, "body")?,
                    "target": a["target"],
                    "source": source["sha"],
                    "status": "pending",
                    "author": a["author"]
                });
                receipt["proposal"] = json!(pid);
            }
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
            if !edit(&mut layers, key(a, "layer")?, &a["patch"]) {
                return Err("Unknown local layer".into());
            }
            edition::apply(
                s,
                docs,
                &json!({"changes": [{"id": k, "patch": {"layers": layers}}]}),
            )?;
            if a["preview"] == true {
                return Ok((json!({}), None, Some(s.clone())));
            }
        }
        "create_alternative" => {
            let name = id();
            let step = alternatives::patch(a);
            let mut test = s.clone();
            edition::apply(&mut test, docs, &step)?;
            s["alternatives"][&name] = json!({
                "base": rev,
                "label": key(a, "label")?,
                "author": a["author"],
                "steps": if step == json!({}) { json!([]) } else { json!([step]) }
            });
            receipt = json!({"alternative": name});
        }
        "edit_alternative"
        | "rebase_alternative"
        | "accept_alternative"
        | "discard_alternative" => {
            receipt = run_alternative_op(app, uid, op, a, source, s, rev).await?;
        }
        "undo_layout" | "redo_layout" => {
            receipt = alternatives::restore(&app.pool, uid, s, source, op == "undo_layout").await?;
        }
        "layout_impact" => {
            let mut draft = if let Some(name) = a["alternative"].as_str() {
                alternatives::open(&app.pool, uid, s, source, name, false).await?
            } else {
                s.clone()
            };
            edition::apply(&mut draft, docs, a)?;
            let mut input = a.clone();
            input["baseline"] = json!({});
            alternatives::copy_layout(&mut input["baseline"], s);
            let res = worker::invoke_sync(app, uid, op, input, None, Some(draft)).await?;
            return Ok((json!({}), None, Some(res)));
        }
        "compare_composition" => {
            let res = run_compare_composition(app, uid, a, source, s, rev).await?;
            return Ok((json!({}), None, Some(res)));
        }
        "apply_change_set" | "preview_change_set" => {
            check_scope(a)?;
            edition::apply(s, docs, a)?;
            if op == "preview_change_set" {
                let mut args = a.clone();
                args["preview"] = json!(true);
                args["revision"] = json!(rev);
                let res = worker::invoke_sync(app, uid, op, args, None, Some(s.clone())).await?;
                return Ok((json!({}), None, Some(res)));
            }
            if a["preview"] == true {
                return Ok((json!({}), None, Some(s.clone())));
            }
        }
        "resolve_binding" => run_resolve_binding(a, docs, s, &mut receipt)?,
        "refresh_package" => {
            let b = normalize_package(a["package"].clone())?;
            if source["edition"] != b["edition"] {
                return Err("Source edition differs".into());
            }
            if b["sha"] == source["sha"] && b != *source {
                return Err("Source stamp already used".into());
            }
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, s);
            receipt = edition::reconcile(source, &b, s);
            if a["preview"] != false {
                let preview = worker::invoke_sync(
                    app,
                    uid,
                    "layout_impact",
                    json!({"baseline": baseline, "original": source}),
                    Some(b),
                    Some(s.clone()),
                )
                .await;
                match preview {
                    Ok(impact) => receipt["impact"] = impact,
                    Err(err) => receipt["impactError"] = json!(err),
                }
                return Ok((json!({}), None, Some(receipt)));
            }
            if a["stamp"].is_string() && a["stamp"] != b["sha"] {
                return Err("Source advanced after preview".into());
            }
            book = Some(b);
        }
        "register_font" => {
            let name = key(a, "asset")?;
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
            if let Some(fonts) = s["fonts"].as_array_mut()
                && !fonts.contains(&a["asset"])
            {
                fonts.push(json!(name));
            }
        }
        "restore_document" => {
            let doc_key = key(a, "id")?;
            let r = a["revision"].as_u64().ok_or("revision required")?;
            if s["design"][doc_key]["locked"] == true {
                return Err("Unlock before restoring".into());
            }
            let (_, old) = store::read(&app.pool, uid, Some(r)).await?;
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, s);
            let patch = restore_patch(&s["design"][doc_key], &old["design"][doc_key]);
            edition::apply(
                s,
                docs,
                &json!({"changes": [{"id": doc_key, "patch": patch}]}),
            )?;
            if let Ok(impact) = worker::invoke_sync(
                app,
                uid,
                "layout_impact",
                json!({"baseline": baseline}),
                None,
                Some(s.clone()),
            )
            .await
            {
                receipt["impact"] = impact;
            }
            receipt["restoredFrom"] = json!(r);
        }
        "discard_copyfit" => {
            s["proposals"]
                .as_object_mut()
                .ok_or("No proposals")?
                .remove(key(a, "proposal")?)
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
                json!({"id": k, "source": source["sha"], "part": part, "body": key(a, "body")?});
        }
        "sync_manuscript" => {
            let (sync_receipt, sync_book, early) =
                run_sync_manuscript(app, uid, a, source, s, bearer).await?;
            if early {
                return Ok((json!({}), None, Some(sync_receipt)));
            }
            receipt = sync_receipt;
            book = sync_book;
        }
        _ => return Err("Unknown operation".into()),
    }
    Ok((receipt, book, None))
}

async fn run_list_assets(app: &Shared, uid: &str) -> Res {
    let rows = sqlx::query(
        "SELECT asset, variant, mime FROM pw_assets WHERE publication = $1 ORDER BY asset, variant",
    )
    .bind(uid)
    .fetch_all(&app.pool)
    .await
    .map_err(store::err)?;
    let mut items: Vec<V> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>(0),
                "variant": r.get::<String, _>(1),
                "mime": r.get::<String, _>(2)
            })
        })
        .collect();
    if let Some(yarn) = &app.yarn_pool
        && let Ok((source, _)) = store::read(&app.pool, uid, None).await
    {
        let mut seen: std::collections::HashSet<String> = rows
            .iter()
            .filter(|r| r.get::<String, _>(1) == "art")
            .map(|r| r.get::<String, _>(0))
            .collect();
        let mut wanted = Vec::new();
        for doc in source["docs"]
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
        {
            for art in doc["art"].as_array().into_iter().flatten() {
                if let Some(id) = art.as_str()
                    && seen.insert(id.to_owned())
                {
                    wanted.push(id.to_owned());
                }
            }
        }
        for (id, mime) in yarnomancy::list_shared_assets_db(yarn, &wanted).await? {
            items.push(json!({
                "id": id,
                "variant": "art",
                "mime": mime,
                "shared": true
            }));
        }
    }
    Ok(json!(items))
}

async fn try_quick_pub_op(app: &Shared, uid: &str, op: &str, a: &V) -> Result<Option<V>, String> {
    if op == "delete_publication" {
        let (title, keys) = store::delete_publication(&app.pool, uid).await?;
        let removed_objects = keys.len();
        for k in keys {
            objects::delete_temp(app, &k).await;
        }
        return Ok(Some(json!({
            "deleted": uid,
            "title": title,
            "removedObjects": removed_objects
        })));
    }
    if op == "inspect_output" {
        let _ = key(a, "job")?;
        return Ok(Some(
            worker::invoke_sync(app, uid, "inspect_output", a.clone(), None, None).await?,
        ));
    }
    if op == "read_jobs" {
        return Ok(Some(jobs::list(&app.pool, uid).await?));
    }
    if a["alternative"].is_string()
        && !matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "inspect_asset"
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
        return Ok(Some(
            alternatives::open(&app.pool, uid, &s, &book, key(a, "alternative")?, false).await?,
        ));
    }
    if op == "queue_export" {
        return Ok(Some(jobs::enqueue(app.clone(), uid, a).await?));
    }
    if op == "list_assets" {
        return Ok(Some(run_list_assets(app, uid).await?));
    }
    if matches!(op, "studio" | "state" | "read_history") {
        return Ok(Some(run_studio_summary(app, uid, op).await?));
    }
    Ok(None)
}

async fn finalize_mutation(
    ctx: &OpCtx<'_>,
    source: &V,
    mut s: V,
    before_layout: &V,
    mut receipt: V,
    book: Option<V>,
    idem: Option<(&str, &str, &str)>,
) -> Res {
    let (app, uid, op, a, rev) = (ctx.app, ctx.uid, ctx.op, ctx.a, ctx.rev);
    let k = a["id"].as_str().unwrap_or("");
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
    if book.is_none() && alternatives::same(before_layout, &s) {
        advance_current_alternative_bases(&mut s, rev, rev + 1);
    }
    let changed_ids = affected_ids(op, a, before_layout, &s, &receipt);
    let entry_id = if !k.is_empty() {
        k.to_owned()
    } else if changed_ids.len() == 1 {
        changed_ids[0].clone()
    } else {
        String::new()
    };
    s["revision"] = json!(rev + 1);
    if !s["history"].is_array() {
        s["history"] = json!([]);
    }
    if let Some(history) = s["history"].as_array_mut() {
        history.insert(
            0,
            json!({
                "revision": rev + 1,
                "author": a["author"],
                "label": a["label"].as_str().unwrap_or(op),
                "id": entry_id,
                "ids": changed_ids
            }),
        );
        history.truncate(store::MAX_CHECKPOINTS as usize);
    }
    receipt["publication"] = json!(uid);
    receipt["revision"] = json!(rev + 1);
    let pruned_keys = store::save(
        &app.pool,
        uid,
        book.as_ref().unwrap_or(source),
        &s,
        rev,
        book.is_some(),
        idem.map(|(tok, op_name, dig)| (tok, op_name, dig, &receipt)),
    )
    .await?;
    for key in pruned_keys {
        objects::delete_temp(app, &key).await;
    }
    Ok(receipt)
}

async fn run_create_publication(app: &Shared, a: &V, bearer: Option<&str>) -> Res {
    let mut package = a["package"].clone();
    if package.is_null() {
        let edition = key(a, "edition")?;
        if a["openExisting"] == true
            && let Some(existing) = store::find_publication_by_edition(&app.pool, edition).await?
        {
            return Ok(json!({"publication": existing, "existing": true}));
        }
        package = if let Some(yarn) = &app.yarn_pool {
            yarnomancy::pull_db(yarn, edition).await?
        } else {
            yarnomancy::pull(edition, bearer).await?
        };
        if package["edition"].as_str().is_none_or(str::is_empty) {
            package["edition"] = json!(edition);
        }
    }
    store::create(&app.pool, package).await
}

async fn run(app: Shared, op: &str, mut a: V, actor: Actor) -> Res {
    if !a.is_object() {
        return Err("Expected an argument object".into());
    }
    let bearer = actor.bearer.clone();
    if let Some(account) = actor.account {
        a["author"] = json!(account);
    }
    let op = normalize_op(op, &mut a)?;
    if op == "list_yarnomancy_editions" {
        let Some(yarn) = &app.yarn_pool else {
            return Ok(json!({"connected": false, "manuscripts": []}));
        };
        return yarnomancy::list_editions_db(yarn, &app.pool).await;
    }
    if op == "create_publication" {
        return run_create_publication(&app, &a, bearer.as_deref()).await;
    }
    if op == "studio" && a["publication"].is_null() {
        return store::library(&app.pool).await;
    }
    if op == "read_review_findings" {
        return run_review_findings(&app, &a).await;
    }
    let uid = key(&a, "publication")?;
    if let Some(res) = try_quick_pub_op(&app, uid, op, &a).await? {
        return Ok(res);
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
    let (source, mut s) = store::read(&app.pool, uid, read_rev).await?;
    if s["volumes"].is_null() {
        s["volumes"] = source["volumes"].clone();
    }
    let rev = s["revision"].as_u64().ok_or("Corrupt edition revision")?;
    if op == "list_alternatives" {
        let mut alts = s["alternatives"].clone();
        if let Some(map) = alts.as_object_mut() {
            for alt in map.values_mut() {
                let stale = alt["base"].as_u64().is_some_and(|b| b < rev);
                alt["needsRebase"] = json!(stale);
            }
        }
        return Ok(json!({"revision": rev, "alternatives": alts}));
    }
    let mut alt_state = false;
    if let Some(name) = a["alternative"].as_str()
        && matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "inspect_asset"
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
    if !k.is_empty()
        && source["docs"].get(k).is_none()
        && !(op == "render_spread" && a["revision"].is_number())
    {
        return Err("Unknown document".into());
    }
    let ctx = OpCtx {
        app: &app,
        uid,
        op,
        a: &a,
        rev,
        bearer: bearer.as_deref(),
    };
    if let Some(res) = try_read_op(&ctx, &source, &s, alt_state).await? {
        return Ok(res);
    }

    let token = a["operationKey"].as_str().unwrap_or("").to_owned();
    let digest = args_digest(op, &a);
    if !token.is_empty()
        && let Some(cached) = store::lookup_receipt(&app.pool, uid, &token, op, &digest).await?
    {
        return Ok(cached);
    }

    let idem = (!token.is_empty()).then_some((token.as_str(), op, digest.as_str()));
    if op == "comment_on_layout" {
        return run_comment_on_layout(&ctx, &source, &s, k, idem).await;
    }
    if op == "reply_to_finding" {
        return store::reply_thread(
            &app.pool,
            uid,
            key(&a, "finding")?,
            key(&a, "last")?,
            key(&a, "status")?,
            a["author"].as_str().unwrap_or("Agent"),
            key(&a, "body")?,
            &a["proof"],
            &a["change"],
            rev as i64,
            idem,
        )
        .await;
    }

    if a["expected"] != rev {
        return Err(format!("Edition changed. Refresh revision {rev}"));
    }

    let mut before_layout = json!({});
    alternatives::copy_layout(&mut before_layout, &s);
    let (receipt, book, early) = run_mutation(&ctx, &source, &mut s).await?;
    if let Some(res) = early {
        return Ok(res);
    }
    finalize_mutation(&ctx, &source, s, &before_layout, receipt, book, idem).await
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
    let owner = actor.account.as_deref().unwrap_or("local");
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
    let owner = actor.account.as_deref().unwrap_or("local");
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
        let owner = actor.account.as_deref().unwrap_or("local");
        let s3_key = format!("staging/{owner}/{}", id());
        if objects::put_temp(app, &s3_key, "application/json", bytes)
            .await
            .is_ok()
            && let Ok(transfer) = objects::presign_get(app, &s3_key, "application/json").await
        {
            if mcp {
                let items = value["result"]["content"].as_array();
                let text = items
                    .and_then(|arr| arr.iter().find(|x| x["type"] == "text"))
                    .and_then(|x| x["text"].as_str());
                let summary = match text {
                    Some(t) if t.len() < 512 * 1024 => t,
                    _ => "Large operation result",
                };
                let first = json!({"type": "text", "text": summary});
                let mut kept_bytes = serde_json::to_vec(&first).map_or(summary.len(), |v| v.len());
                let mut content = vec![first];
                for block in items.into_iter().flatten() {
                    if block["type"] == "image"
                        && let Some(data) = block["data"].as_str()
                        && data.len() < 500 * 1024
                        && kept_bytes + data.len() < 600 * 1024
                    {
                        kept_bytes += data.len();
                        content.push(block.clone());
                    }
                }
                content.push(json!({
                    "type": "resource_link",
                    "uri": transfer,
                    "name": "Result",
                    "mimeType": "application/json"
                }));
                return (
                    [(header::CACHE_CONTROL, "no-store")],
                    Json(json!({
                        "id": value["id"],
                        "jsonrpc": "2.0",
                        "result": {
                            "content": content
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
        let owner = actor.account.as_deref().unwrap_or("local");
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

async fn mcp_handler(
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
        "tools/list" => json!({"tools": mcp::catalog()}),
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
                    let extra_images = v.as_object_mut().and_then(|o| o.remove("images"));
                    let mut content = vec![json!({"type": "text", "text": v.to_string()})];
                    for data in images.into_iter().flatten() {
                        content
                            .push(json!({"type": "image", "mimeType": "image/png", "data": data}));
                    }
                    for data in extra_images
                        .as_ref()
                        .and_then(|x| x.as_array())
                        .into_iter()
                        .flatten()
                    {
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
        let mut response = if let Some((account, bearer)) = ahara_actor(&req) {
            req.extensions_mut().insert(Actor {
                account: Some(account),
                bearer: Some(bearer),
            });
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
    let bearer = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .map(|raw| {
            raw.strip_prefix("Bearer ")
                .or_else(|| raw.strip_prefix("bearer "))
                .unwrap_or(raw)
                .trim()
                .to_owned()
        })
        .filter(|t| !t.is_empty());
    req.extensions_mut().insert(Actor {
        account: None,
        bearer,
    });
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
    let yarn_pool = store::connect_yarn(lambda).await?;
    let yarn_bucket = env::var("YARN_ASSET_BUCKET")
        .ok()
        .filter(|s| !s.trim().is_empty());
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
        yarn_pool,
        yarn_bucket,
        s3,
        lambda: worker_lambda,
        origin,
        bind,
    });
    let router = Router::new()
        .route("/api/stage", post(stage))
        .route("/api/manifest", post(manifest))
        .route("/api/{op}", post(api))
        .route("/mcp", post(mcp_handler))
        .route("/stage", post(stage))
        .route("/manifest", post(manifest))
        .route("/health", get(|| async { "ok" }))
        .route("/media/yarn/{asset}", get(store::yarn_asset))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affected_ids_collects_changes_deduped_in_order() {
        let before = json!({
            "orders": [["w1", "w2", "w3"]],
            "volumes": ["Volume I"],
            "design": {"w1": {}, "w2": {}}
        });
        let after = json!({
            "orders": [["w1", "w2", "w3"]],
            "volumes": ["Volume I"],
            "design": {"w1": {"zoom": 1.2}, "w2": {"zoom": 1.1}}
        });
        let args = json!({
            "changes": [
                {"id": "w2", "patch": {"zoom": 1.1}},
                {"id": "w1", "patch": {"zoom": 1.2}},
                {"id": "w2", "patch": {"zoom": 1.1}}
            ]
        });
        assert_eq!(
            affected_ids("apply_change_set", &args, &before, &after, &json!({})),
            vec!["w2".to_string(), "w1".to_string()]
        );
        // Branch-only alternative edits must not attach active work IDs to active history entries.
        assert!(affected_ids("edit_alternative", &args, &before, &before, &json!({})).is_empty());
        assert!(affected_ids("create_alternative", &args, &before, &before, &json!({})).is_empty());
    }

    #[test]
    fn affected_ids_detects_order_and_volume_and_design_diffs() {
        let before = json!({
            "orders": [["w1", "w2"], ["w3"]],
            "volumes": ["Vol I", "Vol II"],
            "design": {"w1": {}, "w3": {}}
        });
        let after = json!({
            "orders": [["w2", "w1"], ["w3"]],
            "volumes": ["Vol I", "Vol II Revised"],
            "design": {"w1": {}, "w3": {"template": "plate"}}
        });
        assert_eq!(
            affected_ids(
                "accept_alternative",
                &json!({}),
                &before,
                &after,
                &json!({})
            ),
            vec!["w3".to_string(), "w2".to_string(), "w1".to_string()]
        );
    }

    #[test]
    fn advance_bases_keeps_current_and_peer_branches_fresh_without_hiding_stale() {
        let mut s = json!({
            "alternatives": {
                "edited": {"base": 5, "label": "Edited", "steps": []},
                "peer": {"base": 5, "label": "Peer", "steps": []},
                "stale": {"base": 3, "label": "Stale", "steps": []}
            }
        });
        advance_current_alternative_bases(&mut s, 5, 6);
        assert_eq!(s["alternatives"]["edited"]["base"], json!(6));
        assert_eq!(s["alternatives"]["peer"]["base"], json!(6));
        assert_eq!(s["alternatives"]["stale"]["base"], json!(3));
    }
}
