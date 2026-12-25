use crate::{AppState, objects};
use aws_sdk_lambda::{primitives::Blob, types::InvocationType};
use presswright::{Res, id};
use serde_json::{Value as V, json};
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;

const LAMBDA_SYNC_THRESHOLD: usize = 3_500_000;

pub async fn invoke_sync(
    app: &AppState,
    uid: &str,
    op: &str,
    args: V,
    book: Option<V>,
    state: Option<V>,
) -> Res {
    let mut payload = json!({
        "mode": "sync",
        "publication": uid,
        "op": op,
        "args": args
    });
    if let Some(b) = book {
        payload["book"] = b;
    }
    if let Some(s) = state {
        payload["state"] = s;
    }

    if let Some((lambda, fn_name)) = &app.lambda {
        let bytes = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        let mut transfer_in: Option<String> = None;
        let invoke_bytes = if bytes.len() > LAMBDA_SYNC_THRESHOLD {
            let key = format!("staging/worker/{}.json", id());
            objects::put_temp(app, &key, "application/json", bytes).await?;
            transfer_in = Some(key.clone());
            serde_json::to_vec(&json!({"mode": "sync", "transferKey": key}))
                .map_err(|e| e.to_string())?
        } else {
            bytes
        };
        let resp = lambda
            .invoke()
            .function_name(fn_name)
            .invocation_type(InvocationType::RequestResponse)
            .payload(Blob::new(invoke_bytes))
            .send()
            .await
            .map_err(|e| format!("Worker Lambda invoke failed: {e}"));
        if let Some(key) = &transfer_in {
            objects::delete_temp(app, key).await;
        }
        let resp = resp?;
        let raw = resp
            .payload()
            .map(|b| b.as_ref().to_vec())
            .unwrap_or_default();
        if resp.function_error().is_some() {
            let detail = String::from_utf8_lossy(&raw);
            return Err(detail.chars().take(1000).collect());
        }
        let mut out: V = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        if let Some(out_key) = out["transferKey"].as_str().map(str::to_owned) {
            let data = objects::get_temp(app, &out_key, "", 48_000_000).await?;
            objects::delete_temp(app, &out_key).await;
            out = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
        }
        if let Some(err) = out["error"].as_str() {
            return Err(err.to_string());
        }
        return Ok(out);
    }

    run_local(payload).await
}

pub async fn dispatch_job(
    app: Arc<AppState>,
    job: String,
    uid: String,
    rev: i64,
    request: V,
) -> Result<(), String> {
    let payload = json!({
        "mode": "job",
        "job": job,
        "publication": uid,
        "revision": rev,
        "request": request
    });
    if let Some((lambda, fn_name)) = &app.lambda {
        let bytes = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        lambda
            .invoke()
            .function_name(fn_name)
            .invocation_type(InvocationType::Event)
            .payload(Blob::new(bytes))
            .send()
            .await
            .map_err(|e| format!("Failed to dispatch worker job: {e}"))?;
        return Ok(());
    }

    tokio::spawn(async move {
        if let Err(err) = run_local(payload).await {
            eprintln!("Local production job {job} failed: {err}");
        }
    });
    Ok(())
}

async fn run_local(payload: V) -> Res {
    let tmp = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    tokio::fs::write(tmp.path(), payload.to_string())
        .await
        .map_err(|e| e.to_string())?;
    let mut cmd = tokio::process::Command::new("node");
    if Path::new("dist-worker/index.mjs").exists() {
        cmd.arg("dist-worker/index.mjs");
    } else {
        cmd.args(["--import", "tsx", "worker/handler.ts"]);
    }
    let output = cmd
        .arg(tmp.path())
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr)
            .chars()
            .take(1000)
            .collect());
    }
    let out: V = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    if let Some(err) = out["error"].as_str() {
        return Err(err.to_string());
    }
    Ok(out)
}
