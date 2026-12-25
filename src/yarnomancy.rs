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
        if parts.is_empty() && slots.is_empty() {
            continue;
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
        let title = page["title"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| (!parent_title.is_empty()).then_some(parent_title))
            .unwrap_or(kind);
        let heading = page["heading"]
            .as_str()
            .or_else(|| page["fields"]["heading"].as_str())
            .filter(|s| !s.is_empty() && *s != title);
        let group_id = place["parent"].as_str().unwrap_or("");
        let structure = page["fields"]["structure"].as_str().unwrap_or("work");
        let form = page["fields"]["form"].as_str().unwrap_or("prose");
        let mut index_terms: Vec<V> = vec![json!(title)];
        for list_key in ["aliases", "tags"] {
            for item in page[list_key].as_array().into_iter().flatten() {
                if let Some(s) = item.as_str().filter(|s| !s.is_empty()) {
                    index_terms.push(json!(s));
                }
            }
        }
        ordered_ids.push(oid.to_string());
        let mut doc_obj = json!({
            "id": oid,
            "placement_id": oid,
            "page_id": page["id"],
            "group": parent_title,
            "group_id": group_id,
            "title": title,
            "kind": kind,
            "structure": structure,
            "form": form,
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
        docs.insert(oid.to_string(), doc_obj);
    }
    let docs_val = V::Object(docs);
    let stamp_input = serde_json::to_vec(&json!([e["id"], e["head"], docs_val, ordered_ids]))
        .map_err(|err| err.to_string())?;
    let stamp = hex(&Sha256::digest(&stamp_input));
    let (orders, volumes) = if let Some(vols) = book["volumes"].as_array()
        && !vols.is_empty()
        && vols
            .iter()
            .all(|v| v["order"].is_array() && v["title"].is_string())
    {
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
            for doc_id in &ordered_ids {
                if !assigned.contains(doc_id.as_str()) {
                    last.push(json!(doc_id));
                }
            }
            (json!(vo), json!(vt))
        } else {
            (json!([ordered_ids]), json!([e["title"]]))
        }
    } else {
        (json!([ordered_ids]), json!([e["title"]]))
    };
    Ok(json!({
        "edition": e["id"],
        "head": e["head"],
        "title": e["title"],
        "sha": stamp,
        "frozen": e["frozen"],
        "docs": docs_val,
        "orders": orders,
        "volumes": volumes
    }))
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
