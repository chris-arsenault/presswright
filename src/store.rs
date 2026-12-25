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
use std::env;

const RDS_CA_BUNDLE: &[u8] = include_bytes!("../certs/rds-global-bundle.pem");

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
            ] {
                sqlx::raw_sql(sql).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        pool
    };
    query("SELECT head FROM pw_publications LIMIT 0")
        .execute(&pool)
        .await?;
    Ok(pool)
}

pub async fn library(pool: &PgPool) -> Res {
    let rows = sqlx::query(
        "SELECT p.id, p.title, p.head, r.stamp, jsonb_array_length(r.state->'orders'), \
         (SELECT count(*) FROM jsonb_array_elements(r.state->'threads') t WHERE t->>'status' = 'open'), \
         (SELECT count(*) FROM jsonb_array_elements(r.state->'threads') t WHERE t->>'status' = 'ready') \
         FROM pw_publications p JOIN pw_revisions r ON (p.id, p.head) = (r.publication, r.rev) \
         ORDER BY created_at DESC",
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
        "threads": [],
        "templates": {},
        "settings": {},
        "orders": b["orders"],
        "history": [],
        "proposals": {}
    });
    let mut tx = pool.begin().await.map_err(err)?;
    query("INSERT INTO pw_publications(id, title) VALUES($1, $2)")
        .bind(&uid)
        .bind(title)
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

pub async fn read(pool: &PgPool, uid: &str, r: Option<u64>) -> Result<(V, V), String> {
    let row = sqlx::query(
        "SELECT b.manuscript, r.state FROM pw_publications p \
         JOIN pw_revisions r ON r.publication = p.id AND r.rev = coalesce($2, p.head) \
         JOIN pw_sources b ON (r.publication, r.stamp) = (b.publication, b.stamp) \
         WHERE p.id = $1",
    )
    .bind(uid)
    .bind(r.map(|n| n as i64))
    .fetch_optional(pool)
    .await
    .map_err(err)?
    .ok_or("Publication or revision unavailable")?;
    Ok((row.get::<Json<V>, _>(0).0, row.get::<Json<V>, _>(1).0))
}

pub async fn save(
    pool: &PgPool,
    uid: &str,
    b: &V,
    s: &V,
    previous: u64,
    source_changed: bool,
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(err)?;
    let rev = previous as i64;
    let stamp = key(b, "sha")?;
    let title = key(b, "title")?;
    let updated =
        query("UPDATE pw_publications SET head = head + 1, title = $3 WHERE id = $1 AND head = $2")
            .bind(uid)
            .bind(rev)
            .bind(title)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
    if updated.rows_affected() != 1 {
        return Err("Stale edition. Refresh and retry.".into());
    }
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
    query("INSERT INTO pw_revisions(publication, rev, stamp, state) VALUES($1, $2, $3, $4)")
        .bind(uid)
        .bind(rev + 1)
        .bind(stamp)
        .bind(Json(s))
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    tx.commit().await.map_err(err)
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

pub async fn asset(
    State(app): State<Shared>,
    Path((uid, variant, k)): Path<(String, String, String)>,
) -> axum::response::Response {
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
            objects::serve(&app, bytes, object_key, &mime).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn proof(State(app): State<Shared>, Path(k): Path<String>) -> axum::response::Response {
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
            objects::serve(&app, bytes, object_key, mime).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}
