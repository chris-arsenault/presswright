use super::*;
use axum::{body::Bytes, http::HeaderMap};
use std::{collections::HashSet, env};
use tokio_postgres::{
    Client,
    config::{Host, SslMode},
};
pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub async fn connect() -> Client {
    let url =
        env::var("DATABASE_URL").expect("Set DATABASE_URL to the Presswright PostgreSQL database");
    let mut cfg = url
        .parse::<tokio_postgres::Config>()
        .expect("Invalid DATABASE_URL");
    let local = !cfg.get_hosts().is_empty()
        && cfg.get_hosts().iter().all(
            |h| matches!(h,Host::Tcp(x) if matches!(x.as_str(),"localhost"|"127.0.0.1"|"::1")),
        )
        && cfg.get_hostaddrs().iter().all(|a| a.is_loopback());
    if !local {
        cfg.ssl_mode(SslMode::Require);
    }
    let mut tls = native_tls::TlsConnector::builder();
    if let Ok(path) = env::var("PGSSLROOTCERT") {
        let bytes = fs::read(path).expect("Unable to read PGSSLROOTCERT");
        let certs = native_tls::Certificate::stack_from_pem(&bytes).expect("Invalid CA bundle");
        assert!(!certs.is_empty());
        for cert in certs {
            tls.add_root_certificate(cert);
        }
    }
    let (client, connection) = cfg
        .connect(postgres_native_tls::MakeTlsConnector::new(
            tls.build().unwrap(),
        ))
        .await
        .expect("PostgreSQL connection failed");
    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("Database connection lost: {e}");
            std::process::exit(1)
        }
    });
    if env::var("PRESS_MIGRATE").as_deref() == Ok("1") {
        client
            .batch_execute(include_str!("../db/migrations/002.sql"))
            .await
            .expect("Presswright migration failed");
    }
    if env::var("PRESS_MIGRATE").as_deref() == Ok("1") {
        client
            .batch_execute(include_str!("../db/migrations/003.sql"))
            .await
            .expect("Job migration failed");
    }
    if env::var("PRESS_MIGRATE").as_deref() == Ok("1") {
        client
            .batch_execute(include_str!("../db/migrations/004.sql"))
            .await
            .expect("Object migration failed");
    }
    client
        .query("select head from pw_publications limit 0", &[])
        .await
        .expect("Run the database migrations or set PRESS_MIGRATE=1 for development");
    client
}

pub fn valid_name(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 240
        && !k.starts_with('.')
        && k.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-: ".contains(&b))
}
pub fn normalize(mut b: V) -> Res {
    key(&b, "title")?;
    key(&b, "sha")?;
    let orders = b["orders"]
        .as_array()
        .ok_or("Expected ordered volumes")?
        .clone();
    let mut seen = HashSet::new();
    let running_title = b["title"].clone();
    if orders.is_empty() {
        return Err("Supply at least one volume".into());
    }
    if b["volumes"].is_null() {
        b["volumes"] = json!(
            (1..=orders.len())
                .map(|n| format!("Volume {n}"))
                .collect::<Vec<_>>()
        )
    }
    if b["volumes"]
        .as_array()
        .is_none_or(|v| v.len() != orders.len() || v.iter().any(|k| !k.is_string()))
    {
        return Err("Provide one name per volume".into());
    }
    for (i, order) in orders.iter().enumerate() {
        let list = order.as_array().ok_or("Invalid volume")?;
        if list.is_empty() {
            return Err("Each volume needs a document".into());
        }
        for item in list {
            let id = item.as_str().ok_or("Document IDs must be strings")?;
            if id.is_empty() || !seen.insert(id) {
                return Err("Each occurrence needs a unique ID".into());
            }
            let volume_title = b["volumes"][i].clone();
            let doc = &mut b["docs"][id];
            key(doc, "title")?;
            doc["id"] = json!(id);
            doc["volume"] = json!(i);
            doc["volumeTitle"] = volume_title;
            doc["runningTitle"] = running_title.clone();
            if doc["kind"].is_null() {
                doc["kind"] = json!("prose")
            }
            key(doc, "kind")?;
            if doc["group"].is_null() {
                doc["group"] = json!("")
            }
            let mut parts = HashSet::new();
            for p in doc["parts"].as_array().ok_or("Missing parts")? {
                if !parts.insert(key(p, "id")?) || !p["body"].is_string() {
                    return Err("Check passage IDs and bodies".into());
                }
            }
            for field in ["art", "notes", "slots"] {
                if doc[field].is_null() {
                    doc[field] = json!([])
                }
                if !doc[field].is_array() {
                    return Err(format!("Invalid {field}"));
                }
            }
            for kind in ["slots", "notes"] {
                let mut keys = HashSet::new();
                for obj in doc[kind].as_array().unwrap() {
                    if !keys.insert(key(obj, "id")?) {
                        return Err(format!("Duplicate {kind} ID in {id}"));
                    }
                }
            }
            for n in doc["notes"].as_array().unwrap() {
                key(n, "id")?;
                key(n, "text")?;
                key(n, "anchor")?;
            }
            for a in doc["slots"].as_array().unwrap() {
                key(a, "id")?;
                key(a, "asset")?;
            }
        }
    }
    if b["docs"].as_object().map(|d| d.len()) != Some(seen.len()) {
        return Err("Some documents are outside the arrangement".into());
    }
    if let Some(fonts) = b.get("fonts") {
        for name in fonts.as_array().ok_or("Invalid fonts")? {
            if !name.as_str().is_some_and(valid_name) {
                return Err("Invalid font name".into());
            }
        }
    }
    if b["images"].is_null() {
        b["images"] = json!({})
    }
    Ok(b)
}
pub async fn library(db: &Client) -> Res {
    let rows=db.query("select p.id,p.title,p.head,r.stamp,jsonb_array_length(r.state->'orders'),(select count(*) from jsonb_array_elements(r.state->'threads') t where t->>'status'='open'),(select count(*) from jsonb_array_elements(r.state->'threads') t where t->>'status'='ready') from pw_publications p join pw_revisions r on (p.id,p.head)=(r.publication,r.rev) order by created_at desc",&[]).await.map_err(err)?;
    Ok(
        json!({"publications":rows.iter().map(|r|json!({"publication":r.get::<_,String>(0),"title":r.get::<_,String>(1),"revision":r.get::<_,i64>(2),"source":r.get::<_,String>(3),"volumeCount":r.get::<_,i32>(4),"open":r.get::<_,i64>(5),"ready":r.get::<_,i64>(6)})).collect::<Vec<_>>()}),
    )
}
pub async fn create(db: &mut Client, b: V) -> Res {
    let b = normalize(b)?;
    let uid = id();
    let stamp = key(&b, "sha")?;
    let title = key(&b, "title")?;
    let state = json!({"revision":0,"design":{},"threads":[],"templates":{},"settings":{},"orders":b["orders"],"history":[],"proposals":{}});
    let tx = db.transaction().await.map_err(err)?;
    tx.execute(
        "insert into pw_publications(id,title) values($1,$2)",
        &[&uid, &title],
    )
    .await
    .map_err(err)?;
    tx.execute(
        "insert into pw_sources values($1,$2,$3)",
        &[&uid, &stamp, &b],
    )
    .await
    .map_err(err)?;
    tx.execute(
        "insert into pw_revisions(publication,rev,stamp,state) values($1,0,$2,$3)",
        &[&uid, &stamp, &state],
    )
    .await
    .map_err(err)?;
    tx.commit().await.map_err(err)?;
    Ok(json!({"publication":uid,"revision":0}))
}
pub async fn read(db: &Client, uid: &str, r: Option<u64>) -> Result<(V, V), String> {
    let row=db.query_opt("select b.manuscript,r.state from pw_publications p join pw_revisions r on r.publication=p.id and r.rev=coalesce($2,p.head) join pw_sources b on (r.publication,r.stamp)=(b.publication,b.stamp) where p.id=$1",&[&uid,&r.map(|n|n as i64)]).await.map_err(err)?.ok_or("Publication or revision unavailable")?;
    Ok((row.get(0), row.get(1)))
}
pub async fn save(
    db: &mut Client,
    uid: &str,
    b: &V,
    s: &V,
    previous: u64,
    source_changed: bool,
) -> Result<(), String> {
    let tx = db.transaction().await.map_err(err)?;
    let rev = previous as i64;
    let stamp = key(b, "sha")?;
    let title = key(b, "title")?;
    if tx
        .execute(
            "update pw_publications set head=head+1,title=$3 where id=$1 and head=$2",
            &[&uid, &rev, &title],
        )
        .await
        .map_err(err)?
        != 1
    {
        return Err("Stale edition. Refresh and retry.".into());
    }
    if source_changed {
        if tx
            .execute(
                "insert into pw_sources values($1,$2,$3) on conflict do nothing",
                &[&uid, &stamp, b],
            )
            .await
            .map_err(err)?
            == 0
        {
            let old: V = tx
                .query_one(
                    "select manuscript from pw_sources where publication=$1 and stamp=$2",
                    &[&uid, &stamp],
                )
                .await
                .map_err(err)?
                .get(0);
            if &old != b {
                return Err("Source version already identifies another manuscript snapshot".into());
            }
        }
    }
    tx.execute(
        "insert into pw_revisions(publication,rev,stamp,state) values($1,$2,$3,$4)",
        &[&uid, &(rev + 1), &stamp, s],
    )
    .await
    .map_err(err)?;
    tx.commit().await.map_err(err)
}
pub async fn upload(
    State(app): State<App>,
    Path((uid, variant, asset)): Path<(String, String, String)>,
    headers: HeaderMap,
    bytes: Bytes,
) -> StatusCode {
    let mime = headers
        .get("content-type")
        .and_then(|x| x.to_str().ok())
        .unwrap_or("");
    if !valid_name(&asset)
        || bytes.is_empty()
        || !matches!(
            (variant.as_str(), mime),
            ("art" | "proxy", "image/jpeg" | "image/png" | "image/webp")
                | ("font", "font/ttf" | "font/otf")
        )
    {
        return StatusCode::BAD_REQUEST;
    }
    let Ok((bytes, object)) = objects::encode(&uid, "assets", bytes.to_vec()).await else {
        return StatusCode::BAD_GATEWAY;
    };
    match app
        .lock()
        .await
        .execute(
            "insert into pw_assets(publication,asset,variant,mime,bytes,object_key) values($1,$2,$3,$4,$5,$6) on conflict do nothing",
            &[&uid, &asset, &variant, &mime,&bytes,&object],
        )
        .await
    {
        Ok(1) => StatusCode::CREATED,
        Ok(_) => StatusCode::CONFLICT,
        Err(_) => StatusCode::BAD_REQUEST,
    }
}
pub async fn asset(
    State(app): State<App>,
    Path((uid, variant, k)): Path<(String, String, String)>,
) -> axum::response::Response {
    let result=app.lock().await.query_opt("select mime,bytes,object_key from pw_assets where publication=$1 and asset=$2 and (variant=$3 or ($3='proxy' and variant='art')) order by variant=$3 desc limit 1",&[&uid,&k,&variant]).await;
    match result {
        Ok(Some(r)) => {
            let mime: String = r.get(0);
            objects::serve(r, 1, &mime).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}
pub async fn proof(State(app): State<App>, Path(k): Path<String>) -> axum::response::Response {
    let mime = if k.ends_with(".pdf") {
        "application/pdf"
    } else if k.ends_with(".tif") {
        "image/tiff"
    } else if k.ends_with(".png") {
        "image/png"
    } else {
        "application/zip"
    };
    let result = app
        .lock()
        .await
        .query_opt(
            "select bytes,object_key from pw_proofs where filename=$1",
            &[&k],
        )
        .await;
    match result {
        Ok(Some(r)) => objects::serve(r, 0, mime).await,
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn render(app: App, uid: &str, op: &str, args: V, book: V, state: V) -> Res {
    let tmp = tempfile::tempdir().map_err(err)?;
    let rev = state["revision"].as_i64().unwrap();
    for variant in ["art", "proxy", "font"] {
        fs::create_dir(tmp.path().join(variant)).map_err(err)?
    }
    let proof = matches!(
        op,
        "render_spread" | "preview_change_set" | "render_contact_sheet" | "audition_art"
    );
    let retrieve = |keys: Vec<String>, variant: &'static str| {
        let app = app.clone();
        let dir = tmp.path().to_owned();
        async move {
            for batch in keys.chunks(4) {
                let rows=app.lock().await.query("SELECT DISTINCT ON(asset) asset,variant,bytes,object_key FROM pw_assets WHERE publication=$1 AND asset=ANY($2) and (variant='font')=($3='font') ORDER BY asset, (variant=$3) DESC",&[&uid,&batch,&variant]).await.map_err(err)?;
                for r in rows {
                    let k: String = r.get(0);
                    let variant: String = r.get(1);
                    if valid_name(&k) {
                        tokio::fs::write(dir.join(variant).join(k), objects::read(&r, 2).await?)
                            .await
                            .map_err(err)?
                    }
                }
            }
            Ok::<(), String>(())
        }
    };
    let custom = book["fonts"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(state["fonts"].as_array().into_iter().flatten())
        .filter_map(|k| k.as_str().map(String::from))
        .collect();
    retrieve(custom, "font").await?;
    let input = tmp.path().join("request.json");
    tokio::fs::write(
        &input,
        json!({"root":tmp.path(),"op":op,"args":args,"book":book,"state":state}).to_string(),
    )
    .await
    .map_err(err)?;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
    let mut child = tokio::process::Command::new("node")
        .args(["--import", "tsx", "worker/run.ts"])
        .arg(input)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(err)?;
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut errors = child.stderr.take().unwrap();
    let log = tokio::spawn(async move {
        let mut buf = String::new();
        let _ = errors.read_to_string(&mut buf).await;
        buf
    });
    let mut line = String::new();
    out.read_line(&mut line).await.map_err(err)?;
    if !line.is_empty() {
        let ids: Vec<String> = serde_json::from_str(&line).map_err(err)?;
        retrieve(ids, if proof { "proxy" } else { "art" }).await?;
        drop(child.stdin.take());
    }
    let mut result = String::new();
    out.read_to_string(&mut result).await.map_err(err)?;
    if !child.wait().await.map_err(err)?.success() {
        return Err(log.await.unwrap_or_default().chars().take(1000).collect());
    }
    let mut output: V = serde_json::from_str(&result).map_err(err)?;
    if let Some(file) = output["url"]
        .as_str()
        .and_then(|x| x.strip_prefix("/proofs/"))
    {
        if !valid_name(file) {
            return Err("Invalid output path".into());
        }
        let (data, object) =
            objects::encode(uid, "proofs", fs::read(tmp.path().join(file)).map_err(err)?).await?;
        app.lock()
            .await
            .execute(
                "insert into pw_proofs(filename,publication,rev,bytes,object_key) values($1,$2,$3,$4,$5)",
                &[&file, &uid, &rev, &data,&object],
            )
            .await
            .map_err(err)?;
    }
    output["publication"] = json!(uid);
    Ok(output)
}
