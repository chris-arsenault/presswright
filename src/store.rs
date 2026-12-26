use crate::{Shared, objects};
use anyhow::Result;
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
};
use presswright::{Res, id, key, normalize_package, valid_name};
use serde_json::{Value as V, json};
use sqlx::{
    PgPool, Row,
    postgres::{PgConnectOptions, PgPoolOptions, PgSslMode},
    query, query_scalar,
    types::Json,
};
use std::collections::HashSet;
use std::env;

const RDS_CA_BUNDLE: &[u8] = include_bytes!("../certs/rds-global-bundle.pem");
pub const MAX_CHECKPOINTS: i64 = 20;
const MAX_PROOFS: i64 = 24;
const MAX_JOBS: i64 = 32;
const MAX_RECEIPTS: i64 = 64;

pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub async fn connect(lambda: bool) -> Result<PgPool> {
    let pool = if lambda && env::var_os("DATABASE_URL").is_none() {
        let options = PgConnectOptions::new()
            .host(&env::var("DB_HOST")?)
            .port(env::var("DB_PORT")?.parse()?)
            .database(&env::var("DB_NAME")?)
            .username(&env::var("DB_USERNAME")?)
            .password(&env::var("DB_PASSWORD")?)
            .ssl_mode(PgSslMode::VerifyFull)
            .ssl_root_cert_from_pem(RDS_CA_BUNDLE.to_vec());
        PgPoolOptions::new()
            .max_connections(4)
            .connect_with(options)
            .await?
    } else {
        let pool = PgPoolOptions::new()
            .max_connections(8)
            .connect(&env::var("DATABASE_URL")?)
            .await?;
        let mut tx = pool.begin().await?;
        query("SELECT pg_advisory_xact_lock(7104821)")
            .execute(&mut *tx)
            .await?;
        if env::var("PRESS_MIGRATE").as_deref() == Ok("1")
            || !query_scalar::<_, bool>("SELECT to_regclass('pw_publications') IS NOT NULL")
                .fetch_one(&mut *tx)
                .await?
        {
            for sql in [
                include_str!("../db/migrations/002.sql"),
                include_str!("../db/migrations/003.sql"),
                include_str!("../db/migrations/004.sql"),
                include_str!("../db/migrations/005.sql"),
            ] {
                sqlx::raw_sql(sql).execute(&mut *tx).await?;
            }
        } else if !query_scalar::<_, bool>("SELECT to_regclass('pw_threads') IS NOT NULL")
            .fetch_one(&mut *tx)
            .await?
        {
            sqlx::raw_sql(include_str!("../db/migrations/005.sql"))
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        pool
    };
    query("SELECT head FROM pw_publications LIMIT 0")
        .execute(&pool)
        .await?;
    Ok(pool)
}

pub async fn connect_yarn(lambda: bool) -> Result<Option<PgPool>> {
    if let Ok(url) = env::var("YARN_DATABASE_URL")
        && !url.trim().is_empty()
    {
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await?;
        return Ok(Some(pool));
    }
    let Ok(db_name) = env::var("YARN_DB_NAME") else {
        return Ok(None);
    };
    if db_name.trim().is_empty() {
        return Ok(None);
    }
    let host = env::var("YARN_DB_HOST").or_else(|_| env::var("DB_HOST"))?;
    let port: u16 = env::var("YARN_DB_PORT")
        .or_else(|_| env::var("DB_PORT"))?
        .parse()?;
    let username = env::var("YARN_DB_USERNAME")?;
    let password = env::var("YARN_DB_PASSWORD")?;
    let mut options = PgConnectOptions::new()
        .host(&host)
        .port(port)
        .database(&db_name)
        .username(&username)
        .password(&password);
    if lambda {
        options = options
            .ssl_mode(PgSslMode::VerifyFull)
            .ssl_root_cert_from_pem(RDS_CA_BUNDLE.to_vec());
    }
    let pool = PgPoolOptions::new()
        .max_connections(3)
        .connect_with(options)
        .await?;
    Ok(Some(pool))
}

pub async fn delete_publication(pool: &PgPool, uid: &str) -> Result<(String, Vec<String>), String> {
    let mut tx = pool.begin().await.map_err(err)?;
    let title: String = query_scalar("SELECT title FROM pw_publications WHERE id = $1 FOR UPDATE")
        .bind(uid)
        .fetch_optional(&mut *tx)
        .await
        .map_err(err)?
        .ok_or("Unknown publication")?;

    let prefix = format!("presswright/{uid}/");
    let proof_keys: Vec<Option<String>> =
        query_scalar("SELECT object_key FROM pw_proofs WHERE publication = $1")
            .bind(uid)
            .fetch_all(&mut *tx)
            .await
            .map_err(err)?;
    let asset_keys: Vec<Option<String>> =
        query_scalar("SELECT object_key FROM pw_assets WHERE publication = $1")
            .bind(uid)
            .fetch_all(&mut *tx)
            .await
            .map_err(err)?;

    for sql in [
        "DELETE FROM pw_jobs WHERE publication = $1",
        "DELETE FROM pw_proofs WHERE publication = $1",
        "DELETE FROM pw_revisions WHERE publication = $1",
        "DELETE FROM pw_assets WHERE publication = $1",
        "DELETE FROM pw_sources WHERE publication = $1",
        "DELETE FROM pw_threads WHERE publication = $1",
        "DELETE FROM pw_receipts WHERE publication = $1",
        "DELETE FROM pw_publications WHERE id = $1",
    ] {
        query(sql).bind(uid).execute(&mut *tx).await.map_err(err)?;
    }
    tx.commit().await.map_err(err)?;

    let mut seen = HashSet::new();
    let keys: Vec<String> = proof_keys
        .into_iter()
        .chain(asset_keys)
        .flatten()
        .filter(|k| k.starts_with(&prefix) && seen.insert(k.clone()))
        .collect();
    Ok((title, keys))
}

pub async fn find_publication_by_edition(
    pool: &PgPool,
    edition_id: &str,
) -> Result<Option<String>, String> {
    query_scalar::<_, String>(
        "SELECT p.id FROM pw_publications p \
         JOIN pw_sources b ON (b.publication, b.stamp) = (p.id, p.stamp) \
         WHERE p.state IS NOT NULL AND b.manuscript->>'edition' = $1 \
         ORDER BY p.created_at DESC LIMIT 1",
    )
    .bind(edition_id)
    .fetch_optional(pool)
    .await
    .map_err(err)
}

pub async fn library(pool: &PgPool) -> Res {
    let rows = sqlx::query(
        "SELECT p.id, p.title, p.head, p.stamp, jsonb_array_length(p.state->'orders'), \
         (SELECT count(*) FROM pw_threads t WHERE t.publication = p.id AND t.status = 'open'), \
         (SELECT count(*) FROM pw_threads t WHERE t.publication = p.id AND t.status = 'ready') \
         FROM pw_publications p \
         WHERE p.state IS NOT NULL \
         ORDER BY p.created_at DESC",
    )
    .fetch_all(pool)
    .await
    .map_err(err)?;
    Ok(json!({
        "publications": rows.iter().map(|r| json!({
            "publication": r.get::<String, _>(0),
            "title": r.get::<String, _>(1),
            "revision": r.get::<i64, _>(2),
            "source": r.get::<String, _>(3),
            "volumeCount": r.get::<i32, _>(4),
            "open": r.get::<i64, _>(5),
            "ready": r.get::<i64, _>(6)
        })).collect::<Vec<_>>()
    }))
}

pub async fn create(pool: &PgPool, b: V) -> Res {
    let b = normalize_package(b)?;
    let uid = id();
    let stamp = key(&b, "sha")?;
    let title = key(&b, "title")?;
    let state = json!({
        "revision": 0,
        "design": {},
        "templates": {},
        "settings": {},
        "orders": b["orders"],
        "volumes": b["volumes"],
        "history": [],
        "proposals": {}
    });
    let mut tx = pool.begin().await.map_err(err)?;
    query("INSERT INTO pw_publications(id, title, head, stamp, state) VALUES($1, $2, 0, $3, $4)")
        .bind(&uid)
        .bind(title)
        .bind(stamp)
        .bind(Json(&state))
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    query("INSERT INTO pw_sources VALUES($1, $2, $3)")
        .bind(&uid)
        .bind(stamp)
        .bind(Json(&b))
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    query("INSERT INTO pw_revisions(publication, rev, stamp, state) VALUES($1, 0, $2, $3)")
        .bind(&uid)
        .bind(stamp)
        .bind(Json(&state))
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    tx.commit().await.map_err(err)?;
    Ok(json!({"publication": uid, "revision": 0}))
}

pub async fn load_threads(pool: &PgPool, uid: &str) -> Result<Vec<V>, String> {
    let rows = sqlx::query(
        "SELECT finding, doc_id, status, round, target, current_target, original_proof, \
         at_rev, last_reply, unresolved, replies \
         FROM pw_threads WHERE publication = $1 ORDER BY created_at DESC",
    )
    .bind(uid)
    .fetch_all(pool)
    .await
    .map_err(err)?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let mut obj = json!({
                "finding": r.get::<String, _>(0),
                "id": r.get::<String, _>(1),
                "status": r.get::<String, _>(2),
                "round": r.get::<Option<String>, _>(3),
                "target": r.get::<Option<Json<V>>, _>(4).map(|x| x.0),
                "originalProof": r.get::<Option<String>, _>(6),
                "at": r.get::<i64, _>(7),
                "last": r.get::<String, _>(8),
                "replies": r.get::<Json<V>, _>(10).0
            });
            if let Some(ct) = r.get::<Option<Json<V>>, _>(5) {
                obj["currentTarget"] = ct.0;
            }
            if let Some(u) = r.get::<Option<String>, _>(9) {
                obj["unresolved"] = json!(u);
            }
            obj
        })
        .collect())
}

pub async fn read(pool: &PgPool, uid: &str, r: Option<u64>) -> Result<(V, V), String> {
    let (book, mut state) = if let Some(rev) = r {
        let row = sqlx::query(
            "SELECT b.manuscript, r.state FROM pw_revisions r \
             JOIN pw_sources b ON (r.publication, r.stamp) = (b.publication, b.stamp) \
             WHERE r.publication = $1 AND r.rev = $2",
        )
        .bind(uid)
        .bind(rev as i64)
        .fetch_optional(pool)
        .await
        .map_err(err)?
        .ok_or("Publication or revision unavailable")?;
        (row.get::<Json<V>, _>(0).0, row.get::<Json<V>, _>(1).0)
    } else {
        let row = sqlx::query(
            "SELECT b.manuscript, p.state FROM pw_publications p \
             JOIN pw_sources b ON (p.id, p.stamp) = (b.publication, b.stamp) \
             WHERE p.id = $1 AND p.state IS NOT NULL",
        )
        .bind(uid)
        .fetch_optional(pool)
        .await
        .map_err(err)?
        .ok_or("Publication or revision unavailable")?;
        (row.get::<Json<V>, _>(0).0, row.get::<Json<V>, _>(1).0)
    };
    state["threads"] = json!(load_threads(pool, uid).await?);
    Ok((book, state))
}

fn strip_transient(s: &V) -> V {
    let mut clean = s.clone();
    if let Some(obj) = clean.as_object_mut() {
        obj.remove("threads");
        obj.remove("receipts");
        obj.remove("receiptOrder");
    }
    clean
}

fn protected_revisions(s: &V, head: i64) -> Vec<i64> {
    let mut keep = HashSet::new();
    keep.insert(head);
    for key_name in ["undo", "redo"] {
        for rev in s[key_name].as_array().into_iter().flatten() {
            if let Some(n) = rev.as_i64() {
                keep.insert(n);
            }
        }
    }
    for (_, alt) in s["alternatives"].as_object().into_iter().flatten() {
        if let Some(base) = alt["base"].as_i64() {
            keep.insert(base);
        }
    }
    for (_, rel) in s["releases"].as_object().into_iter().flatten() {
        if let Some(rev) = rel["revision"].as_i64() {
            keep.insert(rev);
        }
    }
    keep.into_iter().collect()
}

fn pinned_proofs(s: &V) -> Vec<String> {
    let mut keep = HashSet::new();
    for (_, rel) in s["releases"].as_object().into_iter().flatten() {
        for out in rel["outputs"].as_array().into_iter().flatten() {
            if let Some(url) = out["url"].as_str()
                && let Some(name) = url.strip_prefix("/proofs/")
            {
                keep.insert(name.to_owned());
            }
        }
    }
    keep.into_iter().collect()
}

fn pinned_jobs(s: &V) -> Vec<String> {
    let mut keep = HashSet::new();
    for (_, rel) in s["releases"].as_object().into_iter().flatten() {
        for out in rel["outputs"].as_array().into_iter().flatten() {
            if let Some(job_id) = out["job"].as_str() {
                keep.insert(job_id.to_owned());
            }
        }
    }
    keep.into_iter().collect()
}

pub async fn save(
    pool: &PgPool,
    uid: &str,
    b: &V,
    s: &V,
    previous: u64,
    source_changed: bool,
    receipt: Option<(&str, &str, &str, &V)>,
) -> Result<Vec<String>, String> {
    let mut tx = pool.begin().await.map_err(err)?;
    let rev = previous as i64;
    let next_rev = rev + 1;
    let stamp = key(b, "sha")?;
    let title = key(b, "title")?;
    let persisted = strip_transient(s);

    if source_changed {
        let inserted = query("INSERT INTO pw_sources VALUES($1, $2, $3) ON CONFLICT DO NOTHING")
            .bind(uid)
            .bind(stamp)
            .bind(Json(b))
            .execute(&mut *tx)
            .await
            .map_err(err)?;
        if inserted.rows_affected() == 0 {
            let old: Json<V> = query_scalar(
                "SELECT manuscript FROM pw_sources WHERE publication = $1 AND stamp = $2",
            )
            .bind(uid)
            .bind(stamp)
            .fetch_one(&mut *tx)
            .await
            .map_err(err)?;
            if &old.0 != b {
                return Err("Source version already identifies another manuscript snapshot".into());
            }
        }
    }

    let updated = query(
        "UPDATE pw_publications SET head = $2, title = $3, stamp = $4, state = $5 \
         WHERE id = $1 AND head = $6",
    )
    .bind(uid)
    .bind(next_rev)
    .bind(title)
    .bind(stamp)
    .bind(Json(&persisted))
    .bind(rev)
    .execute(&mut *tx)
    .await
    .map_err(err)?;
    if updated.rows_affected() != 1 {
        return Err("Stale edition. Refresh and retry.".into());
    }

    query("INSERT INTO pw_revisions(publication, rev, stamp, state) VALUES($1, $2, $3, $4)")
        .bind(uid)
        .bind(next_rev)
        .bind(stamp)
        .bind(Json(&persisted))
        .execute(&mut *tx)
        .await
        .map_err(err)?;

    if source_changed {
        for t in s["threads"].as_array().into_iter().flatten() {
            if let Some(finding) = t["finding"].as_str() {
                let ct = t.get("currentTarget").filter(|v| !v.is_null()).cloned();
                let unresolved = t["unresolved"].as_str().map(str::to_owned);
                query(
                    "UPDATE pw_threads SET current_target = $2, unresolved = $3, updated_at = now() \
                     WHERE publication = $1 AND finding = $4",
                )
                .bind(uid)
                .bind(ct.map(Json))
                .bind(unresolved)
                .bind(finding)
                .execute(&mut *tx)
                .await
                .map_err(err)?;
            }
        }
    }

    // Prune old completed/failed jobs beyond the bounded window before proofs and revisions
    // so ancient finished jobs do not pin pw_proofs and pw_revisions forever.
    let release_jobs = pinned_jobs(&persisted);
    query(
        "DELETE FROM pw_jobs j \
         WHERE j.publication = $1 \
           AND j.status IN ('complete', 'failed') \
           AND NOT (j.id = ANY($2)) \
           AND j.id NOT IN ( \
             SELECT id FROM pw_jobs WHERE publication = $1 ORDER BY created_at DESC LIMIT $3 \
           )",
    )
    .bind(uid)
    .bind(&release_jobs)
    .bind(MAX_JOBS)
    .execute(&mut *tx)
    .await
    .map_err(err)?;

    // Prune unpinned transient proofs next so old render_spread calls do not pin pw_revisions forever.
    let release_proofs = pinned_proofs(&persisted);
    let deleted_keys: Vec<Option<String>> = query_scalar(
        "DELETE FROM pw_proofs p \
         WHERE p.publication = $1 \
           AND NOT (p.filename = ANY($2)) \
           AND p.filename NOT IN ( \
             SELECT filename FROM pw_proofs WHERE publication = $1 ORDER BY created_at DESC LIMIT $3 \
           ) \
           AND NOT EXISTS ( \
             SELECT 1 FROM pw_jobs j \
             WHERE j.publication = p.publication \
               AND j.result->>'url' = '/proofs/' || p.filename \
           ) \
           AND NOT EXISTS ( \
             SELECT 1 FROM pw_threads t \
             WHERE t.publication = p.publication \
               AND ( \
                 t.original_proof = '/proofs/' || p.filename \
                 OR EXISTS ( \
                   SELECT 1 FROM jsonb_array_elements(t.replies) r \
                   WHERE r->>'proof' = '/proofs/' || p.filename \
                 ) \
               ) \
           ) \
         RETURNING object_key",
    )
    .bind(uid)
    .bind(&release_proofs)
    .bind(MAX_PROOFS)
    .fetch_all(&mut *tx)
    .await
    .map_err(err)?;
    let candidate_keys: Vec<String> = deleted_keys
        .into_iter()
        .flatten()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let pruned_keys: Vec<String> = if candidate_keys.is_empty() {
        vec![]
    } else {
        query_scalar(
            "SELECT k FROM unnest($1::text[]) AS k \
             WHERE NOT EXISTS ( \
               SELECT 1 FROM pw_proofs p \
               WHERE p.publication = $2 AND p.object_key = k \
             )",
        )
        .bind(&candidate_keys)
        .bind(uid)
        .fetch_all(&mut *tx)
        .await
        .map_err(err)?
    };

    // Prune unreferenced old checkpoints beyond the bounded window so revisions never grow endlessly.
    let keep = protected_revisions(&persisted, next_rev);
    query(
        "DELETE FROM pw_revisions r \
         WHERE r.publication = $1 \
           AND NOT (r.rev = ANY($2)) \
           AND r.rev NOT IN ( \
             SELECT rev FROM pw_revisions WHERE publication = $1 ORDER BY rev DESC LIMIT $3 \
           ) \
           AND NOT EXISTS (SELECT 1 FROM pw_jobs j WHERE j.publication = r.publication AND j.rev = r.rev) \
           AND NOT EXISTS (SELECT 1 FROM pw_proofs p WHERE p.publication = r.publication AND p.rev = r.rev)",
    )
    .bind(uid)
    .bind(&keep)
    .bind(MAX_CHECKPOINTS)
    .execute(&mut *tx)
    .await
    .map_err(err)?;

    if let Some((token, op, digest, res)) = receipt
        && !token.is_empty()
    {
        write_receipt_tx(&mut tx, uid, token, op, digest, res).await?;
    }

    tx.commit().await.map_err(err)?;
    Ok(pruned_keys)
}

async fn write_receipt_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    uid: &str,
    token: &str,
    op: &str,
    digest: &str,
    result: &V,
) -> Result<(), String> {
    query(
        "INSERT INTO pw_receipts(publication, token, operation, digest, result) \
         VALUES($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
    )
    .bind(uid)
    .bind(token)
    .bind(op)
    .bind(digest)
    .bind(Json(result))
    .execute(&mut **tx)
    .await
    .map_err(err)?;
    query(
        "DELETE FROM pw_receipts \
         WHERE publication = $1 \
           AND token NOT IN ( \
             SELECT token FROM pw_receipts WHERE publication = $1 ORDER BY created_at DESC LIMIT $2 \
           )",
    )
    .bind(uid)
    .bind(MAX_RECEIPTS)
    .execute(&mut **tx)
    .await
    .map_err(err)?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn create_thread(
    pool: &PgPool,
    uid: &str,
    doc_id: &str,
    rev: i64,
    round: Option<&str>,
    target: &V,
    original_proof: Option<&str>,
    author: &str,
    body: &str,
    receipt_meta: Option<(&str, &str, &str)>,
) -> Res {
    let finding = id();
    let last = id();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(err)?
        .as_millis() as u64;
    let replies = json!([{
        "id": last,
        "timestamp": now,
        "author": author,
        "body": body,
        "proof": V::Null,
        "change": V::Null,
        "status": "open",
        "at": rev
    }]);
    let mut tx = pool.begin().await.map_err(err)?;
    query(
        "INSERT INTO pw_threads \
         (finding, publication, doc_id, status, round, target, original_proof, at_rev, last_reply, replies) \
         VALUES($1, $2, $3, 'open', $4, $5, $6, $7, $8, $9)",
    )
    .bind(&finding)
    .bind(uid)
    .bind(doc_id)
    .bind(round)
    .bind((!target.is_null()).then_some(Json(target)))
    .bind(original_proof)
    .bind(rev)
    .bind(&last)
    .bind(Json(&replies))
    .execute(&mut *tx)
    .await
    .map_err(err)?;
    let out = json!({
        "publication": uid,
        "revision": rev,
        "finding": finding,
        "last": last
    });
    if let Some((token, op, digest)) = receipt_meta
        && !token.is_empty()
    {
        write_receipt_tx(&mut tx, uid, token, op, digest, &out).await?;
    }
    tx.commit().await.map_err(err)?;
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
pub async fn reply_thread(
    pool: &PgPool,
    uid: &str,
    finding: &str,
    expected_last: &str,
    status: &str,
    author: &str,
    body: &str,
    proof: &V,
    change: &V,
    rev: i64,
    receipt_meta: Option<(&str, &str, &str)>,
) -> Res {
    if !["resolved", "ready", "rejected", "open"].contains(&status) {
        return Err("Invalid status".into());
    }
    let last = id();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(err)?
        .as_millis() as u64;
    let entry = json!([{
        "id": last,
        "timestamp": now,
        "author": author,
        "body": body,
        "proof": proof,
        "change": change,
        "status": status,
        "at": rev
    }]);
    let mut tx = pool.begin().await.map_err(err)?;
    let exists: bool = query_scalar(
        "SELECT EXISTS(SELECT 1 FROM pw_threads WHERE publication = $1 AND finding = $2)",
    )
    .bind(uid)
    .bind(finding)
    .fetch_one(&mut *tx)
    .await
    .map_err(err)?;
    if !exists {
        return Err("Unknown finding".into());
    }
    let res = query(
        "UPDATE pw_threads \
         SET status = $3, last_reply = $4, replies = replies || $5::jsonb, updated_at = now() \
         WHERE publication = $1 AND finding = $2 AND last_reply = $6",
    )
    .bind(uid)
    .bind(finding)
    .bind(status)
    .bind(&last)
    .bind(Json(&entry))
    .bind(expected_last)
    .execute(&mut *tx)
    .await
    .map_err(err)?;
    if res.rows_affected() != 1 {
        return Err("New reply. Read the thread again.".into());
    }
    let out = json!({
        "publication": uid,
        "revision": rev,
        "finding": finding,
        "last": last
    });
    if let Some((token, op, digest)) = receipt_meta
        && !token.is_empty()
    {
        write_receipt_tx(&mut tx, uid, token, op, digest, &out).await?;
    }
    tx.commit().await.map_err(err)?;
    Ok(out)
}

pub async fn lookup_receipt(
    pool: &PgPool,
    uid: &str,
    token: &str,
    op: &str,
    digest: &str,
) -> Result<Option<V>, String> {
    let row = sqlx::query(
        "SELECT operation, digest, result FROM pw_receipts WHERE publication = $1 AND token = $2",
    )
    .bind(uid)
    .bind(token)
    .fetch_optional(pool)
    .await
    .map_err(err)?;
    let Some(row) = row else { return Ok(None) };
    let saved_op: String = row.get(0);
    let saved_digest: String = row.get(1);
    if saved_op != op || saved_digest != digest {
        return Err("Operation key reused for different request".into());
    }
    Ok(Some(row.get::<Json<V>, _>(2).0))
}

pub async fn ingest_asset(
    app: &crate::AppState,
    uid: &str,
    variant: &str,
    asset: &str,
    mime: &str,
    raw: Vec<u8>,
) -> StatusCode {
    if !valid_name(asset)
        || raw.is_empty()
        || !matches!(
            (variant, mime),
            ("art" | "proxy", "image/jpeg" | "image/png" | "image/webp")
                | ("font", "font/ttf" | "font/otf")
        )
    {
        return StatusCode::BAD_REQUEST;
    }
    let Ok((bytes, object)) = objects::encode(app, uid, "assets", raw).await else {
        return StatusCode::BAD_GATEWAY;
    };
    match query(
        "INSERT INTO pw_assets(publication, asset, variant, mime, bytes, object_key) \
         VALUES($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
    )
    .bind(uid)
    .bind(asset)
    .bind(variant)
    .bind(mime)
    .bind(bytes)
    .bind(object)
    .execute(&app.pool)
    .await
    {
        Ok(res) if res.rows_affected() == 1 => StatusCode::CREATED,
        Ok(_) => StatusCode::CONFLICT,
        Err(_) => StatusCode::BAD_REQUEST,
    }
}

pub async fn upload(
    State(app): State<Shared>,
    Path((uid, variant, asset)): Path<(String, String, String)>,
    headers: HeaderMap,
    bytes: Bytes,
) -> StatusCode {
    let mime = headers
        .get("content-type")
        .and_then(|x| x.to_str().ok())
        .unwrap_or("");
    ingest_asset(&app, &uid, &variant, &asset, mime, bytes.to_vec()).await
}

fn wants_json(q: &std::collections::HashMap<String, String>) -> bool {
    q.get("json")
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

async fn serve_shared_yarn_asset(app: &Shared, k: &str, as_json: bool) -> axum::response::Response {
    if !valid_name(k) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Some(yarn) = &app.yarn_pool else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match presswright::yarnomancy::read_asset_db(yarn, k).await {
        Ok(Some((mime, Some(bytes), _))) => {
            objects::serve_from(None, None, bytes, None, &mime, as_json).await
        }
        Ok(Some((mime, None, obj_key))) => {
            let client = app.s3.as_ref().map(|(c, _)| c);
            let bucket = app.yarn_bucket.as_deref();
            objects::serve_from(client, bucket, vec![], Some(obj_key), &mime, as_json).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn yarn_asset(
    State(app): State<Shared>,
    Path(k): Path<String>,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    serve_shared_yarn_asset(&app, &k, wants_json(&q)).await
}

pub async fn asset(
    State(app): State<Shared>,
    Path((uid, variant, k)): Path<(String, String, String)>,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    let as_json = wants_json(&q);
    let result = sqlx::query(
        "SELECT mime, bytes, object_key FROM pw_assets \
         WHERE publication = $1 AND asset = $2 AND (variant = $3 OR ($3 = 'proxy' AND variant = 'art')) \
         ORDER BY variant = $3 DESC LIMIT 1",
    )
    .bind(&uid)
    .bind(&k)
    .bind(&variant)
    .fetch_optional(&app.pool)
    .await;
    match result {
        Ok(Some(r)) => {
            let mime: String = r.get(0);
            let bytes: Vec<u8> = r.get(1);
            let object_key: Option<String> = r.get(2);
            objects::serve(&app, bytes, object_key, &mime, as_json).await
        }
        Ok(None) if matches!(variant.as_str(), "art" | "proxy") => {
            serve_shared_yarn_asset(&app, &k, as_json).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn proof(
    State(app): State<Shared>,
    Path(k): Path<String>,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    let as_json = wants_json(&q);
    let mime = if k.ends_with(".pdf") {
        "application/pdf"
    } else if k.ends_with(".tif") {
        "image/tiff"
    } else if k.ends_with(".png") {
        "image/png"
    } else {
        "application/zip"
    };
    let result = sqlx::query("SELECT bytes, object_key FROM pw_proofs WHERE filename = $1")
        .bind(&k)
        .fetch_optional(&app.pool)
        .await;
    match result {
        Ok(Some(r)) => {
            let bytes: Vec<u8> = r.get(0);
            let object_key: Option<String> = r.get(1);
            objects::serve(&app, bytes, object_key, mime, as_json).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}
