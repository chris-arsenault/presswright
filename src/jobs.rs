use crate::{AppState, store, worker};
use presswright::{Res, id, key};
use serde_json::{Value as V, json};
use sqlx::{PgPool, Row, types::Json};
use std::collections::HashSet;
use std::sync::Arc;

pub async fn enqueue(app: Arc<AppState>, uid: &str, a: &V) -> Res {
    let job = id();
    if let Some(token) = a["operationKey"].as_str()
        && let Some(row) = sqlx::query(
            "SELECT id, request FROM pw_jobs WHERE publication = $1 AND request->>'operationKey' = $2",
        )
        .bind(uid)
        .bind(token)
        .fetch_optional(&app.pool)
        .await
        .map_err(store::err)?
    {
        let existing_req: Json<V> = row.get(1);
        if &existing_req.0 != a {
            return Err("Job key already in use".into());
        }
        return Ok(json!({"job": row.get::<String, _>(0), "revision": a["expected"]}));
    }
    if !matches!(
        key(a, "format")?,
        "pdf" | "handoff" | "archive" | "idml" | "x4" | "x1a"
    ) {
        return Err("Invalid format".into());
    }
    let rev = a["expected"].as_i64().ok_or("Expected revision required")?;
    let res = sqlx::query(
        "INSERT INTO pw_jobs(id, publication, rev, request) SELECT $1, id, head, $2 FROM pw_publications WHERE id = $3 AND head = $4",
    )
    .bind(&job)
    .bind(Json(a))
    .bind(uid)
    .bind(rev)
    .execute(&app.pool)
    .await
    .map_err(store::err)?;
    if res.rows_affected() == 0 {
        return Err("Stale revision".into());
    }
    if let Err(err) =
        worker::dispatch_job(app.clone(), job.clone(), uid.to_string(), rev, a.clone()).await
    {
        let _ = sqlx::query(
            "UPDATE pw_jobs SET status = 'failed', result = $2, finished_at = now() WHERE id = $1",
        )
        .bind(&job)
        .bind(Json(json!({"error": err})))
        .execute(&app.pool)
        .await;
        return Err(err);
    }
    Ok(json!({"job": job, "revision": rev}))
}

pub async fn list(pool: &PgPool, uid: &str) -> Res {
    let rows = sqlx::query(
        "SELECT id, rev, status, request->>'format', result, created_at::text, request FROM pw_jobs WHERE publication = $1 ORDER BY created_at DESC LIMIT 32",
    )
    .bind(uid)
    .fetch_all(pool)
    .await
    .map_err(store::err)?;
    Ok(json!(
        rows.iter()
            .map(|row| {
                let result: Option<Json<V>> = row.get(4);
                let request: Json<V> = row.get(6);
                json!({
                    "request": request.0,
                    "job": row.get::<String, _>(0),
                    "revision": row.get::<i64, _>(1),
                    "status": row.get::<String, _>(2),
                    "format": row.get::<String, _>(3),
                    "result": result.map(|r| r.0),
                    "created": row.get::<String, _>(5)
                })
            })
            .collect::<Vec<_>>()
    ))
}

pub async fn freeze(pool: &PgPool, uid: &str, a: &V, s: &V, source: &V) -> Res {
    let mut items = vec![];
    let mut seen_jobs = HashSet::new();
    let mut interiors = HashSet::new();
    let mut ends = HashSet::new();
    let mut masks = HashSet::new();
    let mut covers = HashSet::new();
    let count = s["orders"].as_array().ok_or("Missing orders")?.len();
    let rev = s["revision"].as_i64().ok_or("Missing revision")?;
    for job in a["ids"].as_array().ok_or("Supply output job IDs")? {
        let name = job.as_str().ok_or("Invalid job ID")?;
        if !seen_jobs.insert(name.to_string()) {
            continue;
        }
        let row = sqlx::query(
            "SELECT request, result FROM pw_jobs WHERE id = $1 AND publication = $2 AND rev = $3 AND status = 'complete'",
        )
        .bind(name)
        .bind(uid)
        .bind(rev)
        .fetch_optional(pool)
        .await
        .map_err(store::err)?
        .ok_or("Every output must be complete at the requested revision")?;
        let request: V = row.get::<Json<V>, _>(0).0;
        let output: V = row.get::<Json<V>, _>(1).0;
        let v = request["volume"].as_u64().unwrap_or(0) as usize;
        if v >= count || request["id"].is_string() || request["ids"].is_array() {
            return Err("Use whole-volume outputs".into());
        }
        let component = request["component"].as_str().unwrap_or("interior");
        let sha256 = key(&output, "sha256")?;
        if component == "mask" && request["format"].as_str().unwrap_or("pdf") == "pdf" {
            masks.insert(v);
        }
        if matches!(request["format"].as_str(), Some("x4" | "x1a")) {
            key(&output, "profileHash")?;
            if component == "interior" {
                interiors.insert(v);
            }
            if component == "endpaper" {
                ends.insert(v);
            }
            if component == "cover" {
                covers.insert(v);
            }
        }
        items.push(json!({
            "job": name,
            "volume": v,
            "request": request,
            "ink": output["ink"],
            "profileHash": output["profileHash"],
            "sha256": sha256,
            "url": output["url"],
            "pages": output["pages"]
        }));
    }
    for v in 0..count {
        if !interiors.contains(&v) {
            return Err(format!("Missing PDF/X interior for volume {}", v + 1));
        }
        let spec = &s["settings"]["covers"][v.to_string()];
        if spec["endAsset"].is_string() && !ends.contains(&v) {
            return Err("Missing endpaper job".into());
        }
        if spec["spot"].as_str().is_some_and(|name| !name.is_empty()) && !masks.contains(&v) {
            return Err("Missing finishing plate".into());
        }
        if spec["spine"].as_f64().is_some_and(|w| w > 0.0)
            && (!covers.contains(&v) || !spec["confirmation"].is_object())
        {
            return Err("Confirm cover and include its PDF/X job".into());
        }
    }
    if s["threads"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|t| t["status"] == "open" || t["status"] == "ready")
    {
        return Err("Finish open reviews first".into());
    }
    let asset_rows = sqlx::query(
        "SELECT asset, variant, bytes, object_key FROM pw_assets WHERE publication = $1 ORDER BY asset, variant",
    )
    .bind(uid)
    .fetch_all(pool)
    .await
    .map_err(store::err)?;
    let mut font_hashes = serde_json::Map::new();
    let mut image_hashes = serde_json::Map::new();
    for r in asset_rows {
        let name: String = r.get(0);
        let variant: String = r.get(1);
        let bytes: Vec<u8> = r.get(2);
        let obj_key: Option<String> = r.get(3);
        let digest = obj_key
            .as_deref()
            .and_then(|k| k.rsplit('/').next())
            .map(str::to_owned)
            .unwrap_or_else(|| {
                use sha2::{Digest, Sha256};
                presswright::yarnomancy::hex(&Sha256::digest(&bytes))
            });
        if variant == "font" {
            font_hashes.insert(name, json!(digest));
        } else if variant == "art" {
            image_hashes.insert(name, json!(digest));
        }
    }
    Ok(json!({
        "revision": s["revision"],
        "source": source["sha"],
        "supplier": key(a, "label")?,
        "author": a["author"],
        "evidence": key(a, "body")?,
        "fontHashes": font_hashes,
        "imageHashes": image_hashes,
        "outputs": items
    }))
}
