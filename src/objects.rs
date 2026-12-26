use crate::AppState;
use aws_sdk_s3::{presigning::PresigningConfig, primitives::ByteStream};
use axum::{http::StatusCode, response::IntoResponse};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use presswright::yarnomancy::hex;
use sha2::{Digest, Sha256};
use std::time::Duration;

pub fn expiry(secs: u64) -> Result<PresigningConfig, String> {
    PresigningConfig::expires_in(Duration::from_secs(secs)).map_err(|e| e.to_string())
}

pub async fn encode(
    app: &AppState,
    uid: &str,
    kind: &str,
    data: Vec<u8>,
) -> Result<(Vec<u8>, Option<String>), String> {
    let Some((s3, bucket)) = &app.s3 else {
        return Ok((data, None));
    };
    let digest = Sha256::digest(&data);
    let key = format!("presswright/{uid}/{kind}/{}", hex(&digest));
    s3.put_object()
        .bucket(bucket)
        .key(&key)
        .body(ByteStream::from(data))
        .checksum_sha256(B64.encode(digest))
        .send()
        .await
        .map_err(|e| format!("S3 upload failed: {e}"))?;
    Ok((vec![], Some(key)))
}

pub async fn serve_from(
    s3: Option<&aws_sdk_s3::Client>,
    bucket: Option<&str>,
    bytes: Vec<u8>,
    object_key: Option<String>,
    mime: &str,
    as_json: bool,
) -> axum::response::Response {
    if let Some(key) = object_key {
        let (Some(client), Some(bucket_name)) = (s3, bucket) else {
            return StatusCode::BAD_GATEWAY.into_response();
        };
        let Ok(cfg) = expiry(300) else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        if let Ok(req) = client
            .get_object()
            .bucket(bucket_name)
            .key(key)
            .response_content_type(mime)
            .presigned(cfg)
            .await
        {
            if as_json {
                return (
                    [("cache-control", "private, no-store")],
                    axum::Json(serde_json::json!({
                        "url": req.uri().to_string(),
                        "mime": mime
                    })),
                )
                    .into_response();
            }
            return (
                StatusCode::TEMPORARY_REDIRECT,
                [
                    ("location", req.uri().to_string()),
                    ("cache-control", "private, no-store".into()),
                ],
            )
                .into_response();
        }
        return StatusCode::BAD_GATEWAY.into_response();
    }
    (
        [
            ("content-type", mime.to_string()),
            ("cache-control", "private, no-store".into()),
        ],
        bytes,
    )
        .into_response()
}

pub async fn serve(
    app: &AppState,
    bytes: Vec<u8>,
    object_key: Option<String>,
    mime: &str,
    as_json: bool,
) -> axum::response::Response {
    let (s3, bucket) = match &app.s3 {
        Some((c, b)) => (Some(c), Some(b.as_str())),
        None => (None, None),
    };
    serve_from(s3, bucket, bytes, object_key, mime, as_json).await
}

pub async fn presign_put(
    app: &AppState,
    key: &str,
    mime: &str,
    bytes: Option<i64>,
) -> Result<String, String> {
    let (s3, bucket) = app.s3.as_ref().ok_or("S3 storage not configured")?;
    let mut req = s3.put_object().bucket(bucket).key(key).content_type(mime);
    if let Some(len) = bytes {
        req = req.content_length(len);
    }
    let signed = req
        .presigned(expiry(300)?)
        .await
        .map_err(|e| format!("Presign failed: {e}"))?;
    Ok(signed.uri().to_string())
}

pub async fn put_temp(app: &AppState, key: &str, mime: &str, data: Vec<u8>) -> Result<(), String> {
    let (s3, bucket) = app.s3.as_ref().ok_or("S3 storage not configured")?;
    s3.put_object()
        .bucket(bucket)
        .key(key)
        .content_type(mime)
        .body(ByteStream::from(data))
        .send()
        .await
        .map_err(|e| format!("S3 temp upload failed: {e}"))?;
    Ok(())
}

pub async fn presign_get(app: &AppState, key: &str, mime: &str) -> Result<String, String> {
    let (s3, bucket) = app.s3.as_ref().ok_or("S3 storage not configured")?;
    let signed = s3
        .get_object()
        .bucket(bucket)
        .key(key)
        .response_content_type(mime)
        .presigned(expiry(120)?)
        .await
        .map_err(|e| format!("Presign failed: {e}"))?;
    Ok(signed.uri().to_string())
}

pub async fn get_temp(
    app: &AppState,
    key: &str,
    expected_mime: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let (s3, bucket) = app.s3.as_ref().ok_or("S3 storage not configured")?;
    let obj = s3
        .get_object()
        .bucket(bucket)
        .key(key)
        .send()
        .await
        .map_err(|e| format!("S3 staged read failed: {e}"))?;
    if !expected_mime.is_empty() && obj.content_type() != Some(expected_mime) {
        return Err("Staged object type mismatch".into());
    }
    if obj.content_length().is_some_and(|n| n as usize > max_bytes) {
        return Err("Staged object exceeds limit".into());
    }
    let bytes = obj
        .body
        .collect()
        .await
        .map_err(|e| format!("S3 read error: {e}"))?
        .into_bytes()
        .to_vec();
    if bytes.len() > max_bytes {
        return Err("Staged object exceeds limit".into());
    }
    Ok(bytes)
}

pub async fn delete_temp(app: &AppState, key: &str) {
    if let Some((s3, bucket)) = &app.s3 {
        let _ = s3.delete_object().bucket(bucket).key(key).send().await;
    }
}
