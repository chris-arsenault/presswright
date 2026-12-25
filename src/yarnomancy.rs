use crate::{Res, key};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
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

async fn post_json(route: &str, params: &V) -> Res {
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
    if let Ok(token) = env::var("YARN_TOKEN")
        && !token.is_empty()
    {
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

pub async fn fetch_asset(asset: &str) -> Result<(String, Vec<u8>), String> {
    let base = api_base()?;
    let root = base.strip_suffix("/api").unwrap_or(&base);
    let http = client()?;
    let url = format!("{root}/assets/{}", encode_segment(asset));
    let mut req = http.get(url);
    if let Ok(token) = env::var("YARN_TOKEN")
        && !token.is_empty()
    {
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

pub async fn pull(edition: &str) -> Res {
    let op = env::var("YARN_EXPORT_OP").unwrap_or_else(|_| "read_edition".to_string());
    let result = post_json(&op, &json!({"edition": edition})).await?;
    if op == "read_edition" {
        package(&result)
    } else {
        Ok(result)
    }
}

pub async fn push(edition: &str, source: &str, proposal: &V, actor: &str) -> Res {
    let mut b = pull(edition).await?;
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
    )
    .await?;
    b = pull(edition).await?;
    if !b["docs"][doc_id]["parts"].as_array().is_some_and(|arr| {
        arr.iter()
            .any(|x| x["id"] == target_part_id && x["body"] == new_body)
    }) {
        return Err("Refresh and check receipt before retrying".into());
    }
    Ok(b)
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
        let Some(oid) = place["id"].as_str() else {
            continue;
        };
        let Some(page_id) = place["page"].as_str() else {
            continue;
        };
        let Some(page) = pages.get(page_id) else {
            continue;
        };
        let kind = page["kind"].as_str().unwrap_or("");
        if page["removed"] == true || matches!(kind, "Arc" | "Thread" | "Event" | "Experience") {
            continue;
        }
        let parent_title = place["parent"]
            .as_str()
            .and_then(|pid| places.get(pid))
            .and_then(|p| p["page"].as_str())
            .and_then(|pid| pages.get(pid))
            .and_then(|p| p["title"].as_str())
            .unwrap_or("");
        let mut parts: Vec<V> = Vec::new();
        let mut notes: Vec<V> = Vec::new();
        let mut slots: Vec<V> = Vec::new();
        let mut art: Vec<String> = Vec::new();
        if let Some(cover) = page["cover"].as_str().filter(|s| !s.is_empty()) {
            art.push(cover.to_string());
            slots.push(json!({"id": "lead", "asset": cover, "role": "opener"}));
        }
        for part in page["parts"].as_array().into_iter().flatten() {
            let pkind = part["kind"].as_str().unwrap_or("");
            if pkind == "annotation" {
                let anchor = part["anchor"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| part["passage"].as_str().filter(|s| !s.is_empty()))
                    .or_else(|| part["id"].as_str())
                    .unwrap_or("");
                notes.push(json!({
                    "id": part["id"],
                    "text": part["body"],
                    "anchor": anchor,
                    "part_id": part["passage"],
                    "display": part["display"],
                    "category": part["category"]
                }));
            } else if matches!(pkind, "image" | "panel")
                && let Some(asset) = part["art"].as_str().filter(|s| !s.is_empty())
            {
                art.push(asset.to_string());
                let role = part["treatment"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(if parts.is_empty() { "opener" } else { "inline" });
                let prev_part_id = parts.last().and_then(|p| p["id"].as_str()).unwrap_or("");
                let slot = json!({
                    "id": part["id"],
                    "asset": asset,
                    "role": role,
                    "caption": part["caption"].as_str().unwrap_or(""),
                    "part_id": prev_part_id
                });
                if role == "opener" && !slots.iter().any(|x| x["role"] == "opener") {
                    slots.insert(0, slot);
                } else {
                    slots.push(slot);
                }
            } else if matches!(
                pkind,
                "paragraph"
                    | "heading"
                    | "line"
                    | "action"
                    | "briefing"
                    | "objective"
                    | "aftermath"
                    | "outcome"
                    | "transition"
            ) && part["body"].as_str().is_some_and(|b| !b.is_empty())
            {
                parts.push(json!({
                    "id": part["id"],
                    "body": part["body"],
                    "page_id": page["id"],
                    "kind": pkind,
                    "source_part": part
                }));
            }
        }
        if parts.is_empty() && slots.is_empty() {
            continue;
        }
        let mut seen_art = HashSet::new();
        art.retain(|a| seen_art.insert(a.clone()));
        let title = page["title"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| (!parent_title.is_empty()).then_some(parent_title))
            .unwrap_or(kind);
        let structure = page["fields"]["structure"].as_str().unwrap_or("work");
        let form = page["fields"]["form"].as_str().unwrap_or("prose");
        ordered_ids.push(oid.to_string());
        docs.insert(
            oid.to_string(),
            json!({
                "id": oid,
                "placement_id": oid,
                "page_id": page["id"],
                "group": parent_title,
                "title": title,
                "kind": kind,
                "structure": structure,
                "form": form,
                "parts": parts,
                "notes": notes,
                "slots": slots,
                "art": art
            }),
        );
    }
    let docs_val = V::Object(docs);
    let stamp_input = serde_json::to_vec(&json!([e["id"], e["head"], docs_val, ordered_ids]))
        .map_err(|err| err.to_string())?;
    let stamp = hex(&Sha256::digest(&stamp_input));
    Ok(json!({
        "edition": e["id"],
        "head": e["head"],
        "title": e["title"],
        "sha": stamp,
        "frozen": e["frozen"],
        "docs": docs_val,
        "orders": [ordered_ids],
        "volumes": [e["title"]]
    }))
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
}
