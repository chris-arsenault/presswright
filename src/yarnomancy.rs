use crate::{Res, key};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row, types::Json as SqlJson};
use std::collections::{HashMap, HashSet};
use std::env;
use std::time::Duration;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())
}

fn api_base() -> Result<String, String> {
    let base = env::var("YARN_API")
        .map_err(|_| "Configure YARN_API for Yarnomancy integration".to_string())?
        .trim_end_matches('/')
        .to_string();
    if !(base.starts_with("https://")
        || base.starts_with("http://127.0.0.1:")
        || base.starts_with("http://localhost:"))
    {
        return Err("HTTPS or local YARN_API endpoint required".into());
    }
    Ok(base)
}

fn is_signed_s3(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https" && u.host_str().is_some_and(|h| h.ends_with(".amazonaws.com"))
    })
}

fn resolve_token(bearer: Option<&str>) -> Option<String> {
    if let Some(t) = bearer.map(str::trim).filter(|t| !t.is_empty()) {
        return Some(t.to_string());
    }
    env::var("YARN_TOKEN").ok().filter(|t| !t.is_empty())
}

async fn post_json(route: &str, params: &V, bearer: Option<&str>) -> Res {
    let base = api_base()?;
    let body = serde_json::to_vec(params).map_err(|e| e.to_string())?;
    if body.len() > 768 * 1024 {
        return Err("Yarnomancy JSON request exceeds 768 KiB".into());
    }
    let http = client()?;
    let mut req = http
        .post(format!("{base}/{route}"))
        .header("content-type", "application/json")
        .body(body);
    if let Some(token) = resolve_token(bearer) {
        req = req.bearer_auth(token);
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let mut result: V = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(result["error"]
            .as_str()
            .unwrap_or("Yarnomancy request failed")
            .to_string());
    }
    if let Some(signed) = result["manifest_url"].as_str() {
        if !is_signed_s3(signed) {
            return Err("Expected signed S3 manifest".into());
        }
        let raw = http
            .get(signed)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?
            .bytes()
            .await
            .map_err(|e| e.to_string())?;
        let digest = hex(&Sha256::digest(&raw));
        if result["sha256"].as_str() != Some(digest.as_str()) {
            return Err("Manifest hash mismatch".into());
        }
        result = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    }
    if let Some(err) = result["error"].as_str() {
        return Err(err.to_string());
    }
    Ok(result)
}

pub async fn fetch_asset(asset: &str, bearer: Option<&str>) -> Result<(String, Vec<u8>), String> {
    let base = api_base()?;
    let root = base.strip_suffix("/api").unwrap_or(&base);
    let http = client()?;
    let url = format!("{root}/assets/{}", encode_segment(asset));
    let mut req = http.get(url);
    if let Some(token) = resolve_token(bearer) {
        req = req.bearer_auth(token);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let mime = content_type(resp.headers());
    if mime == "application/json" {
        let body: V = resp.json().await.map_err(|e| e.to_string())?;
        let signed = key(&body, "url")?;
        if !is_signed_s3(signed) {
            return Err("Expected signed S3 asset URL".into());
        }
        // Presigned requests must not carry the upstream bearer token.
        let art = http
            .get(signed)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let art_mime = content_type(art.headers());
        let bytes = art.bytes().await.map_err(|e| e.to_string())?.to_vec();
        return Ok((art_mime, bytes));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
    Ok((mime, bytes))
}

pub async fn list_editions_db(yarn: &PgPool, pw: &PgPool) -> Res {
    let rows = sqlx::query(
        "SELECT e.id, e.product, e.name, e.frozen, e.head, \
                p.title, p.world, w.title AS world_title, \
                (SELECT count(*)::bigint FROM placement pl \
                 JOIN document d ON d.edition = e.id AND d.id = pl.page \
                 WHERE pl.edition = e.id AND NOT d.removed \
                   AND pl.mode <> 'unplaced' \
                   AND d.kind NOT IN ('Arc', 'Thread', 'Event', 'Experience', 'Gameplay')) AS works, \
                (SELECT d.cover FROM placement pl \
                 JOIN document d ON d.edition = e.id AND d.id = pl.page \
                 WHERE pl.edition = e.id AND NOT d.removed \
                   AND pl.mode <> 'unplaced' \
                   AND d.cover IS NOT NULL AND d.cover <> '' \
                 ORDER BY pl.ordinal LIMIT 1) AS cover \
         FROM edition e \
         JOIN product p ON e.product = p.id \
         JOIN world w ON p.world = w.id \
         WHERE NOT p.removed \
         ORDER BY w.title, p.title, e.frozen, e.name",
    )
    .fetch_all(yarn)
    .await
    .map_err(|e| format!("Failed reading Yarnomancy catalog: {e}"))?;

    let linked_rows = sqlx::query(
        "SELECT p.id, p.title, p.head, b.manuscript->>'edition', \
                CASE WHEN (b.manuscript->>'head') ~ '^[0-9]+$' \
                     THEN (b.manuscript->>'head')::bigint END \
         FROM pw_publications p \
         JOIN pw_sources b ON (b.publication, b.stamp) = (p.id, p.stamp) \
         WHERE p.state IS NOT NULL AND b.manuscript->>'edition' IS NOT NULL \
         ORDER BY p.created_at DESC",
    )
    .fetch_all(pw)
    .await
    .map_err(|e| format!("Failed reading Presswright links: {e}"))?;

    let mut linked: HashMap<String, (String, String, i64, Option<i64>)> = HashMap::new();
    for r in linked_rows {
        let ed: String = r.get(3);
        linked
            .entry(ed)
            .or_insert_with(|| (r.get(0), r.get(1), r.get(2), r.get(4)));
    }

    let mut order: Vec<String> = Vec::new();
    let mut by_product: HashMap<String, V> = HashMap::new();
    for r in rows {
        let ed_id: String = r.get(0);
        let product: String = r.get(1);
        let ed_name: String = r.get(2);
        let frozen: bool = r.get(3);
        let head: i64 = r.get(4);
        let title: String = r.get(5);
        let world: String = r.get(6);
        let world_title: String = r.get(7);
        let works: i64 = r.get(8);
        let cover: Option<String> = r.get(9);
        let link = linked.get(&ed_id);
        let synced_head = link.and_then(|x| x.3);
        let entry = by_product.entry(product.clone()).or_insert_with(|| {
            order.push(product.clone());
            json!({
                "manuscript": product,
                "title": title,
                "world": world,
                "worldTitle": world_title,
                "cover": cover,
                "editions": []
            })
        });
        if entry["cover"].is_null()
            && let Some(c) = &cover
        {
            entry["cover"] = json!(c);
        }
        entry["editions"].as_array_mut().unwrap().push(json!({
            "id": ed_id,
            "name": ed_name,
            "frozen": frozen,
            "head": head,
            "works": works,
            "cover": cover,
            "publication": link.map(|x| &x.0),
            "publicationTitle": link.map(|x| &x.1),
            "publicationRev": link.map(|x| x.2),
            "syncedHead": synced_head,
            "hasUpdates": synced_head.is_some_and(|sh| head > sh)
        }));
    }

    let manuscripts: Vec<V> = order
        .into_iter()
        .filter_map(|k| by_product.remove(&k))
        .collect();
    Ok(json!({ "connected": true, "manuscripts": manuscripts }))
}

pub async fn pull_db(yarn: &PgPool, edition_id: &str) -> Res {
    let ed_row = sqlx::query(
        "SELECT e.id, e.product, e.name, e.frozen, e.head, p.title, p.world, e.pinned \
         FROM edition e \
         JOIN product p ON e.product = p.id \
         WHERE e.id = $1 OR (e.product = $1 AND NOT e.frozen) \
         ORDER BY (e.id = $1) DESC \
         LIMIT 1",
    )
    .bind(edition_id)
    .fetch_optional(yarn)
    .await
    .map_err(|e| format!("Failed reading Yarnomancy edition: {e}"))?
    .ok_or_else(|| format!("Unknown Yarnomancy edition {edition_id}"))?;

    let eid: String = ed_row.get(0);
    let product: String = ed_row.get(1);
    let ed_name: String = ed_row.get(2);
    let frozen: bool = ed_row.get(3);
    let head: i64 = ed_row.get(4);
    let title: String = ed_row.get(5);
    let world: String = ed_row.get(6);
    let pinned: Option<SqlJson<V>> = ed_row.get(7);

    let order_rows: Vec<SqlJson<V>> = sqlx::query_scalar(
        "SELECT jsonb_build_object(\
           'id', id, 'page', page, 'parent', coalesce(parent, ''), \
           'stage', coalesce(stage, ''), 'mode', mode, 'guard', guard, 'game', game\
         ) FROM placement WHERE edition = $1 ORDER BY ordinal",
    )
    .bind(&eid)
    .fetch_all(yarn)
    .await
    .map_err(|e| format!("Failed reading Yarnomancy placements: {e}"))?;
    let order: Vec<V> = order_rows.into_iter().map(|x| x.0).collect();

    let page_rows: Vec<SqlJson<V>> = sqlx::query_scalar(
        "SELECT (to_jsonb(d) - 'key' - 'edition') || jsonb_build_object(\
           'cover', coalesce(d.cover, ''), \
           'links', coalesce((\
             SELECT jsonb_agg(to_jsonb(l) - 'document' ORDER BY verb, target) \
             FROM document_link l WHERE l.document = d.key\
           ), '[]'::jsonb)\
         ) FROM document d WHERE d.edition = $1 ORDER BY d.title, d.id",
    )
    .bind(&eid)
    .fetch_all(yarn)
    .await
    .map_err(|e| format!("Failed reading Yarnomancy pages: {e}"))?;
    let pages: Vec<V> = page_rows.into_iter().map(|x| x.0).collect();

    let library: V = if frozen && let Some(p) = pinned {
        p.0
    } else {
        let scopes = vec![
            "*".to_string(),
            format!("world={world}"),
            format!("product={product}"),
        ];
        let lib_rows: Vec<SqlJson<V>> = sqlx::query_scalar(
            "SELECT (to_jsonb(d) - 'key' - 'edition') || jsonb_build_object(\
               'cover', coalesce(d.cover, ''), \
               'links', coalesce((\
                 SELECT jsonb_agg(to_jsonb(l) - 'document' ORDER BY verb, target) \
                 FROM document_link l WHERE l.document = d.key\
               ), '[]'::jsonb)\
             ) FROM document d \
             WHERE d.edition IS NULL AND NOT d.removed AND d.scopes && $1 \
             ORDER BY d.title, d.id",
        )
        .bind(&scopes)
        .fetch_all(yarn)
        .await
        .map_err(|e| format!("Failed reading Yarnomancy library: {e}"))?;
        json!(lib_rows.into_iter().map(|x| x.0).collect::<Vec<_>>())
    };

    package(&json!({
        "edition": {
            "id": eid,
            "product": product,
            "name": ed_name,
            "head": head,
            "title": title,
            "frozen": frozen
        },
        "book": {
            "order": order,
            "pages": pages,
            "library": library
        }
    }))
}

pub async fn push_db(yarn: &PgPool, edition_id: &str, source: &str, proposal: &V) -> Res {
    let mut b = pull_db(yarn, edition_id).await?;
    let doc_id = key(proposal, "id")?;
    let target_part_id = key(&proposal["part"], "id")?;
    let new_body = key(proposal, "body")?;
    if b["sha"].as_str() != Some(source) {
        let current = b["docs"][doc_id]["parts"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if current.iter().any(|x| {
            x["id"] == target_part_id
                && x["page_id"] == proposal["part"]["page_id"]
                && x["body"] == new_body
        }) {
            return Ok(b);
        }
        return Err("Source changed. Pull and compare before retrying".into());
    }
    if b["frozen"] == true {
        return Err("Refresh or select a working edition first".into());
    }
    let part = b["docs"][doc_id]["parts"]
        .as_array()
        .and_then(|arr| arr.iter().find(|x| x["id"] == target_part_id))
        .ok_or("Unknown passage")?;
    if part != &proposal["part"] {
        return Err("Passage or binding changed".into());
    }
    let page_id = key(part, "page_id")?;
    let expected_head = b["head"].as_i64().ok_or("Missing edition head")?;
    let real_edition = key(&b, "edition")?.to_string();

    let mut tx = yarn
        .begin()
        .await
        .map_err(|e| format!("Yarnomancy transaction failed: {e}"))?;
    let ed_row = sqlx::query("SELECT frozen, head FROM edition WHERE id = $1 FOR UPDATE")
        .bind(&real_edition)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| format!("Failed locking Yarnomancy edition: {e}"))?
        .ok_or("Unknown Yarnomancy edition")?;
    if ed_row.get::<bool, _>(0) {
        return Err("Refresh or select a working edition first".into());
    }
    let current_head: i64 = ed_row.get(1);
    if current_head != expected_head {
        return Err("Source changed. Pull and compare before retrying".into());
    }
    let doc_row = sqlx::query(
        "SELECT key, version, parts FROM document WHERE edition = $1 AND id = $2 FOR UPDATE",
    )
    .bind(&real_edition)
    .bind(page_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| format!("Failed locking Yarnomancy page: {e}"))?
    .ok_or("Unknown Yarnomancy page")?;
    let doc_key: i64 = doc_row.get(0);
    let doc_ver: i64 = doc_row.get(1);
    if doc_ver > expected_head {
        return Err("Source changed. Pull and compare before retrying".into());
    }
    let mut parts_val: V = doc_row.get::<SqlJson<V>, _>(2).0;
    let slot = parts_val
        .as_array_mut()
        .and_then(|arr| arr.iter_mut().find(|x| x["id"] == target_part_id))
        .ok_or("Unknown passage")?;
    if slot["body"] != part["body"] {
        return Err("Passage or binding changed".into());
    }
    slot["body"] = json!(new_body);
    let rev: i64 = sqlx::query_scalar("SELECT nextval('edit_token')")
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| format!("Failed advancing Yarnomancy edit token: {e}"))?;
    sqlx::query("UPDATE document SET version = $1, parts = $2 WHERE key = $3")
        .bind(rev)
        .bind(SqlJson(&parts_val))
        .bind(doc_key)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed updating Yarnomancy passage: {e}"))?;
    sqlx::query("UPDATE edition SET head = $1 WHERE id = $2")
        .bind(rev)
        .bind(&real_edition)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed advancing Yarnomancy edition head: {e}"))?;
    tx.commit()
        .await
        .map_err(|e| format!("Failed committing Yarnomancy update: {e}"))?;

    b = pull_db(yarn, &real_edition).await?;
    Ok(b)
}

pub async fn read_asset_db(
    yarn: &PgPool,
    asset_id: &str,
) -> Result<Option<(String, Option<Vec<u8>>, String)>, String> {
    let row = sqlx::query("SELECT mime, bytes, coalesce(key, id) FROM asset WHERE id = $1")
        .bind(asset_id)
        .fetch_optional(yarn)
        .await
        .map_err(|e| format!("Failed reading Yarnomancy asset: {e}"))?;
    Ok(row.map(|r| (r.get(0), r.get(1), r.get(2))))
}

pub async fn list_shared_assets_db(
    yarn: &PgPool,
    ids: &[String],
) -> Result<Vec<(String, String)>, String> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = sqlx::query("SELECT id, mime FROM asset WHERE id = ANY($1) ORDER BY id")
        .bind(ids)
        .fetch_all(yarn)
        .await
        .map_err(|e| format!("Failed listing Yarnomancy assets: {e}"))?;
    Ok(rows.into_iter().map(|r| (r.get(0), r.get(1))).collect())
}

pub async fn pull(edition: &str, bearer: Option<&str>) -> Res {
    let op = env::var("YARN_EXPORT_OP").unwrap_or_else(|_| "read_edition".to_string());
    let result = post_json(&op, &json!({"edition": edition}), bearer).await?;
    if op == "read_edition" {
        package(&result)
    } else {
        Ok(result)
    }
}

pub async fn push(
    edition: &str,
    source: &str,
    proposal: &V,
    actor: &str,
    bearer: Option<&str>,
) -> Res {
    let mut b = pull(edition, bearer).await?;
    let doc_id = key(proposal, "id")?;
    let target_part_id = key(&proposal["part"], "id")?;
    let new_body = key(proposal, "body")?;
    if b["sha"].as_str() != Some(source) {
        let current = b["docs"][doc_id]["parts"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if current.iter().any(|x| {
            x["id"] == target_part_id
                && x["page_id"] == proposal["part"]["page_id"]
                && x["body"] == new_body
        }) {
            return Ok(b);
        }
        return Err("Source changed. Pull and compare before retrying".into());
    }
    if b["frozen"] == true {
        return Err("Refresh or select a working edition first".into());
    }
    let part = b["docs"][doc_id]["parts"]
        .as_array()
        .and_then(|arr| arr.iter().find(|x| x["id"] == target_part_id))
        .ok_or("Unknown passage")?;
    if part != &proposal["part"] {
        return Err("Passage or binding changed".into());
    }
    let mut full = part["source_part"].clone();
    if full["id"] != part["id"] || full["body"] != part["body"] {
        return Err("Invalid source binding".into());
    }
    full["body"] = json!(new_body);
    let summary = format!(
        "Presswright copy fit by {}",
        if actor.is_empty() { "editor" } else { actor }
    );
    post_json(
        "revise_passage",
        &json!({
            "edition": edition,
            "expected": b["head"],
            "page_id": part["page_id"],
            "part": full,
            "summary": summary
        }),
        bearer,
    )
    .await?;
    b = pull(edition, bearer).await?;
    if !b["docs"][doc_id]["parts"].as_array().is_some_and(|arr| {
        arr.iter()
            .any(|x| x["id"] == target_part_id && x["body"] == new_body)
    }) {
        return Err("Refresh and check receipt before retrying".into());
    }
    Ok(b)
}

fn project_page_parts(page: &V) -> (Vec<V>, Vec<V>, Vec<V>, Vec<String>) {
    let mut parts: Vec<V> = Vec::new();
    let mut notes: Vec<V> = Vec::new();
    let mut slots: Vec<V> = Vec::new();
    let mut art: Vec<String> = Vec::new();
    let page_candidates = collect_candidates(&page["candidates"]);
    if let Some(cover) = page["cover"].as_str().filter(|s| !s.is_empty()) {
        art.push(cover.to_string());
        let mut lead = json!({"id": "lead", "asset": cover, "role": "opener"});
        if !page_candidates.is_empty() {
            lead["candidates"] = json!(&page_candidates);
        }
        copy_slot_metadata(&mut lead, page);
        slots.push(lead);
    }
    art.extend(page_candidates);
    for part in page["parts"].as_array().into_iter().flatten() {
        let pkind = part["kind"].as_str().unwrap_or("");
        if pkind == "annotation" {
            let anchor = part["anchor"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| part["passage"].as_str().filter(|s| !s.is_empty()))
                .or_else(|| part["id"].as_str())
                .unwrap_or("");
            let mut note_obj = json!({
                "id": part["id"],
                "text": part["body"],
                "anchor": anchor,
                "part_id": part["passage"],
                "display": part["display"],
                "category": part["category"]
            });
            if non_empty(&part["source_id"]) {
                note_obj["source_id"] = part["source_id"].clone();
            }
            if part["references"].is_array() {
                note_obj["references"] = part["references"].clone();
            }
            notes.push(note_obj);
        } else if matches!(pkind, "image" | "panel")
            && let Some(asset) = part["art"].as_str().filter(|s| !s.is_empty())
        {
            art.push(asset.to_string());
            let role = part["treatment"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(if parts.is_empty() { "opener" } else { "inline" });
            let prev_part_id = parts.last().and_then(|p| p["id"].as_str()).unwrap_or("");
            let mut slot = json!({
                "id": part["id"],
                "asset": asset,
                "role": role,
                "caption": part["caption"].as_str().unwrap_or(""),
                "part_id": prev_part_id
            });
            let cands = collect_candidates(&part["candidates"]);
            if !cands.is_empty() {
                slot["candidates"] = json!(cands);
            }
            if non_empty(&part["source_id"]) {
                slot["source_id"] = part["source_id"].clone();
            }
            copy_media_metadata(&mut slot, part);
            if role == "opener" && !slots.iter().any(|x| x["role"] == "opener") {
                slots.insert(0, slot);
            } else {
                slots.push(slot);
            }
        } else if !matches!(
            pkind,
            "annotation"
                | "image"
                | "panel"
                | "note"
                | "beat"
                | "requirement"
                | "unit"
                | "screen"
                | "slot"
        ) && part["body"].as_str().is_some_and(|b| !b.is_empty())
        {
            let mut part_obj = json!({
                "id": part["id"],
                "body": part["body"],
                "page_id": page["id"],
                "kind": pkind,
                "source_part": part
            });
            if non_empty(&part["source_id"]) {
                part_obj["source_id"] = part["source_id"].clone();
            }
            if part["references"].is_array() {
                part_obj["references"] = part["references"].clone();
            }
            copy_media_metadata(&mut part_obj, part);
            parts.push(part_obj);
        }
    }
    let mut seen_art = HashSet::new();
    for part in page["parts"].as_array().into_iter().flatten() {
        for cand in part["candidates"].as_array().into_iter().flatten() {
            if let Some(c) = cand.as_str().filter(|s| !s.is_empty()) {
                art.push(c.to_string());
            }
        }
    }
    art.retain(|a| seen_art.insert(a.clone()));
    (parts, notes, slots, art)
}

fn project_place(
    place: &V,
    pages: &HashMap<&str, &V>,
    places: &HashMap<&str, &V>,
) -> Option<(String, V)> {
    if place["mode"].as_str() == Some("unplaced") {
        return None;
    }
    let oid = place["id"].as_str()?;
    let page_id = place["page"].as_str()?;
    let page = *pages.get(page_id)?;
    let kind = page["kind"].as_str().unwrap_or("");
    if page["removed"] == true
        || matches!(kind, "Arc" | "Thread" | "Event" | "Experience" | "Gameplay")
    {
        return None;
    }
    let (parts, notes, slots, art) = project_page_parts(page);
    if parts.is_empty() && slots.is_empty() {
        return None;
    }
    let parent_title = place["parent"]
        .as_str()
        .and_then(|pid| places.get(pid))
        .and_then(|p| p["page"].as_str())
        .and_then(|pid| pages.get(pid))
        .and_then(|p| p["title"].as_str())
        .unwrap_or("");
    let title = page["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| (!parent_title.is_empty()).then_some(parent_title))
        .unwrap_or(kind);
    let heading = page["heading"]
        .as_str()
        .or_else(|| page["fields"]["heading"].as_str())
        .filter(|s| !s.is_empty() && *s != title);
    let mut index_terms: Vec<V> = vec![json!(title)];
    for list_key in ["aliases", "tags"] {
        for item in page[list_key].as_array().into_iter().flatten() {
            if let Some(s) = item.as_str().filter(|s| !s.is_empty()) {
                index_terms.push(json!(s));
            }
        }
    }
    let mut doc_obj = json!({
        "id": oid,
        "placement_id": oid,
        "page_id": page["id"],
        "group": parent_title,
        "group_id": place["parent"].as_str().unwrap_or(""),
        "title": title,
        "kind": kind,
        "structure": page["fields"]["structure"].as_str().unwrap_or("work"),
        "form": page["fields"]["form"].as_str().unwrap_or("prose"),
        "parts": parts,
        "notes": notes,
        "slots": slots,
        "art": art,
        "indexTerms": index_terms
    });
    if let Some(h) = heading {
        doc_obj["heading"] = json!(h);
    }
    if page["lineage"].is_array() {
        doc_obj["lineage"] = page["lineage"].clone();
    }
    if non_empty(&page["source_id"]) {
        doc_obj["source_id"] = page["source_id"].clone();
    } else if non_empty(&place["source_id"]) {
        doc_obj["source_id"] = place["source_id"].clone();
    }
    if page["references"].is_array() {
        doc_obj["references"] = page["references"].clone();
    }
    copy_media_metadata(&mut doc_obj, page);
    Some((oid.to_string(), doc_obj))
}

fn resolve_volumes(book: &V, e: &V, docs_val: &V, ordered_ids: &[String]) -> (V, V) {
    let Some(vols) = book["volumes"].as_array() else {
        return (json!([ordered_ids]), json!([e["title"]]));
    };
    if vols.is_empty()
        || !vols
            .iter()
            .all(|v| v["order"].is_array() && v["title"].is_string())
    {
        return (json!([ordered_ids]), json!([e["title"]]));
    }
    let mut vo: Vec<Vec<V>> = vec![];
    let mut vt: Vec<V> = vec![];
    let mut assigned: HashSet<&str> = HashSet::new();
    for v in vols {
        let list: Vec<V> = v["order"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|x| {
                x.as_str()
                    .is_some_and(|id| docs_val.get(id).is_some() && assigned.insert(id))
            })
            .cloned()
            .collect();
        if !list.is_empty() {
            vo.push(list);
            vt.push(v["title"].clone());
        }
    }
    if let Some(last) = vo.last_mut() {
        for doc_id in ordered_ids {
            if !assigned.contains(doc_id.as_str()) {
                last.push(json!(doc_id));
            }
        }
        (json!(vo), json!(vt))
    } else {
        (json!([ordered_ids]), json!([e["title"]]))
    }
}

pub fn package(response: &V) -> Res {
    let e = &response["edition"];
    let book = &response["book"];
    let mut pages: HashMap<&str, &V> = HashMap::new();
    for list in [book["pages"].as_array(), book["library"].as_array()]
        .into_iter()
        .flatten()
    {
        for p in list {
            if let Some(pid) = p["id"].as_str() {
                pages.insert(pid, p);
            }
        }
    }
    let order = book["order"].as_array().ok_or("Missing book order")?;
    let mut places: HashMap<&str, &V> = HashMap::new();
    for o in order {
        if let Some(oid) = o["id"].as_str() {
            places.insert(oid, o);
        }
    }
    let mut docs = serde_json::Map::new();
    let mut ordered_ids = Vec::new();
    for place in order {
        if let Some((oid, doc_obj)) = project_place(place, &pages, &places) {
            ordered_ids.push(oid.clone());
            docs.insert(oid, doc_obj);
        }
    }
    let docs_val = V::Object(docs);
    let stamp_input = serde_json::to_vec(&json!([e["id"], e["head"], docs_val, ordered_ids]))
        .map_err(|err| err.to_string())?;
    let stamp = hex(&Sha256::digest(&stamp_input));
    let (orders, volumes) = resolve_volumes(book, e, &docs_val, &ordered_ids);
    let mut pkg = json!({
        "edition": e["id"],
        "head": e["head"],
        "title": e["title"],
        "sha": stamp,
        "frozen": e["frozen"],
        "docs": docs_val,
        "orders": orders,
        "volumes": volumes
    });
    if non_empty(&e["product"]) {
        pkg["manuscript"] = e["product"].clone();
    }
    if non_empty(&e["name"]) {
        pkg["editionName"] = e["name"].clone();
    }
    Ok(pkg)
}

fn non_empty(v: &V) -> bool {
    match v {
        V::Null => false,
        V::String(s) => !s.is_empty(),
        V::Array(a) => !a.is_empty(),
        V::Object(m) => !m.is_empty(),
        _ => true,
    }
}

fn collect_candidates(v: &V) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for cand in v.as_array().into_iter().flatten() {
        if let Some(c) = cand.as_str().filter(|s| !s.is_empty())
            && seen.insert(c)
        {
            out.push(c.to_string());
        }
    }
    out
}

fn copy_slot_metadata(target: &mut V, src: &V) {
    for field in ["rendition", "renditions", "aspect", "protectedAreas"] {
        if non_empty(&src[field]) {
            target[field] = src[field].clone();
        }
    }
}

fn copy_media_metadata(target: &mut V, src: &V) {
    copy_slot_metadata(target, src);
    if non_empty(&src["metadata"]) {
        target["metadata"] = src["metadata"].clone();
    }
}

fn content_type(headers: &reqwest::header::HeaderMap) -> String {
    headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

fn encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_projects_yarnomancy_edition() {
        let resp = json!({
            "edition": {"id": "ed1", "head": 3, "title": "My Edition", "frozen": false},
            "book": {
                "order": [{"id": "pl1", "page": "pg1"}],
                "pages": [{
                    "id": "pg1",
                    "title": "Opening",
                    "kind": "Scene",
                    "parts": [
                        {"id": "pt1", "kind": "paragraph", "body": "Once upon a time."},
                        {"id": "an1", "kind": "annotation", "passage": "pt1", "body": "Note text."}
                    ]
                }],
                "library": []
            }
        });
        let pkg = package(&resp).expect("valid package");
        assert_eq!(pkg["title"], json!("My Edition"));
        assert_eq!(pkg["orders"], json!([["pl1"]]));
        assert_eq!(pkg["docs"]["pl1"]["parts"].as_array().unwrap().len(), 1);
        assert_eq!(pkg["docs"]["pl1"]["notes"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn package_preserves_slot_candidates_metadata_and_partial_volumes() {
        let resp = json!({
            "edition": {"id": "ed2", "head": 7, "title": "Collected Works", "frozen": false},
            "book": {
                "order": [
                    {"id": "pl1", "page": "pg1"},
                    {"id": "pl2", "page": "pg2"},
                    {"id": "pl3", "page": "pg3"}
                ],
                "volumes": [
                    {"title": "Volume I", "order": ["pl1"]},
                    {"title": "Volume II", "order": ["pl2"]}
                ],
                "pages": [
                    {
                        "id": "pg1",
                        "source_id": "src-pg1",
                        "title": "Scene One",
                        "kind": "Scene",
                        "cover": "cover-main.png",
                        "candidates": ["cover-alt-1.png", "cover-alt-2.png"],
                        "aspect": 1.5,
                        "protectedAreas": [[0.1, 0.2, 0.3, 0.4]],
                        "renditions": {"lead": {"cover-main.png": "cover-main-print.tif"}},
                        "parts": [
                            {
                                "id": "pt1",
                                "source_id": "src-pt1",
                                "kind": "paragraph",
                                "body": "Opening lines.",
                                "references": [{"id": "pl2", "label": "See Scene Two", "kind": "crossref"}]
                            },
                            {
                                "id": "img1",
                                "source_id": "src-img1",
                                "kind": "image",
                                "art": "plate-a.png",
                                "candidates": ["plate-b.png", "plate-c.png"],
                                "aspect": 0.75,
                                "rendition": "plate-a-cmyk.tif",
                                "protectedAreas": [[0.25, 0.25, 0.5, 0.5]]
                            }
                        ]
                    },
                    {
                        "id": "pg2",
                        "title": "Scene Two",
                        "kind": "Scene",
                        "parts": [{"id": "pt2", "kind": "paragraph", "body": "Middle lines."}]
                    },
                    {
                        "id": "pg3",
                        "title": "Epilogue",
                        "kind": "Scene",
                        "parts": [{"id": "pt3", "kind": "paragraph", "body": "Closing lines."}]
                    }
                ],
                "library": []
            }
        });
        let pkg = package(&resp).expect("valid package");
        let norm = crate::normalize_package(pkg.clone())
            .expect("partial book.volumes must normalize without unassigned-doc error");
        assert_eq!(norm["orders"], json!([["pl1"], ["pl2", "pl3"]]));
        assert_eq!(norm["volumes"], json!(["Volume I", "Volume II"]));

        let d1 = &norm["docs"]["pl1"];
        assert_eq!(d1["source_id"], json!("src-pg1"));
        assert_eq!(d1["aspect"], json!(1.5));
        assert_eq!(d1["protectedAreas"], json!([[0.1, 0.2, 0.3, 0.4]]));
        assert_eq!(
            d1["renditions"]["lead"]["cover-main.png"],
            json!("cover-main-print.tif")
        );

        let slots = d1["slots"].as_array().unwrap();
        assert_eq!(slots[0]["id"], json!("lead"));
        assert_eq!(
            slots[0]["candidates"],
            json!(["cover-alt-1.png", "cover-alt-2.png"])
        );
        assert_eq!(slots[0]["aspect"], json!(1.5));
        assert_eq!(slots[0]["protectedAreas"], json!([[0.1, 0.2, 0.3, 0.4]]));

        assert_eq!(slots[1]["id"], json!("img1"));
        assert_eq!(slots[1]["source_id"], json!("src-img1"));
        assert_eq!(
            slots[1]["candidates"],
            json!(["plate-b.png", "plate-c.png"])
        );
        assert_eq!(slots[1]["aspect"], json!(0.75));
        assert_eq!(slots[1]["rendition"], json!("plate-a-cmyk.tif"));
        assert_eq!(slots[1]["protectedAreas"], json!([[0.25, 0.25, 0.5, 0.5]]));

        assert_eq!(d1["parts"][0]["source_id"], json!("src-pt1"));
        assert_eq!(
            d1["parts"][0]["references"],
            json!([{"id": "pl2", "label": "See Scene Two", "kind": "crossref"}])
        );

        let art = d1["art"].as_array().unwrap();
        for expected in [
            "cover-main.png",
            "cover-alt-1.png",
            "cover-alt-2.png",
            "plate-a.png",
            "plate-b.png",
            "plate-c.png",
        ] {
            assert!(
                art.iter().any(|x| x == expected),
                "missing {expected} in doc.art"
            );
        }
    }
}
