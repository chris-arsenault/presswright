use super::*;
use tokio_postgres::Row;
async fn invoke(op: &str, key: &str, path: &str) -> Result<String, String> {
    let result = tokio::process::Command::new("node")
        .args(["infrastructure/objects.mjs", op, key, path])
        .kill_on_drop(true)
        .output()
        .await
        .map_err(store::err)?;
    if !result.status.success() {
        return Err("Private object transfer failed".into());
    }
    String::from_utf8(result.stdout).map_err(store::err)
}
pub async fn encode(
    uid: &str,
    kind: &str,
    data: Vec<u8>,
) -> Result<(Vec<u8>, Option<String>), String> {
    if std::env::var_os("PRESS_OBJECT_BUCKET").is_none() {
        return Ok((data, None));
    }
    let tmp = tempfile::NamedTempFile::new().map_err(store::err)?;
    tokio::fs::write(tmp.path(), data)
        .await
        .map_err(store::err)?;
    let key = invoke(
        "put",
        &format!("presswright/{uid}/{kind}"),
        tmp.path().to_str().unwrap(),
    )
    .await?;
    Ok((vec![], Some(key)))
}
pub async fn read(row: &Row, i: usize) -> Result<Vec<u8>, String> {
    let Some(key) = row.get::<_, Option<String>>(i + 1) else {
        return Ok(row.get(i));
    };
    let tmp = tempfile::NamedTempFile::new().map_err(store::err)?;
    invoke("get", &key, tmp.path().to_str().unwrap()).await?;
    tokio::fs::read(tmp.path()).await.map_err(store::err)
}
pub async fn serve(row: Row, i: usize, mime: &str) -> axum::response::Response {
    if let Some(key) = row.get::<_, Option<String>>(i + 1) {
        if let Ok(url) = invoke("url", &key, mime).await {
            return (
                StatusCode::TEMPORARY_REDIRECT,
                [
                    ("location", url),
                    ("cache-control", "private, no-store".into()),
                ],
            )
                .into_response();
        }
        return StatusCode::BAD_GATEWAY.into_response();
    }
    (
        [
            ("content-type", mime),
            ("cache-control", "private, no-store"),
        ],
        row.get::<_, Vec<u8>>(i),
    )
        .into_response()
}
