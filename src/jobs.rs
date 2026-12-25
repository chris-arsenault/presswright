use super::*;
use tokio::time::{Duration, sleep, timeout};
use tokio_postgres::Client;

pub async fn enqueue(db: &Client, uid: &str, a: &V) -> Res {
    let job = id();
    if let Some(token) = a["operationKey"].as_str() {
        if let Some(row)=db.query_opt("select id,request from pw_jobs where publication=$1 and request->>'operationKey'=$2",&[&uid,&token]).await.map_err(store::err)?{
            if &row.get::<_,V>(1)!=a{return Err("Job key already in use".into())}
            return Ok(json!({"job":row.get::<_,String>(0),"revision":a["expected"]}))
        }
    }
    if !matches!(
        key(a, "format")?,
        "pdf" | "handoff" | "archive" | "idml" | "x4" | "x1a"
    ) {
        return Err("Invalid format".into());
    }
    let rev = a["expected"].as_i64().ok_or("Expected revision required")?;
    let count=db.execute("insert into pw_jobs(id,publication,rev,request) select $1,id,head,$2 from pw_publications where id=$3 and head=$4",&[&job,a,&uid,&rev]).await.map_err(store::err)?;
    if count == 0 {
        return Err("Stale revision".into());
    }
    Ok(json!({"job":job,"revision":rev}))
}
pub async fn list(db: &Client, uid: &str) -> Res {
    let rows=db.query("select id,rev,status,request->>'format',result,created_at::text,request from pw_jobs where publication=$1 order by created_at desc limit 32",&[&uid]).await.map_err(store::err)?;
    Ok(json!(rows.iter().map(|row|json!({"request":row.get::<_,V>(6),"job":row.get::<_,String>(0),"revision":row.get::<_,i64>(1),"status":row.get::<_,String>(2),"format":row.get::<_,String>(3),"result":row.get::<_,Option<V>>(4),"created":row.get::<_,String>(5)})).collect::<Vec<_>>()))
}
async fn next(app: App) -> Result<bool, String> {
    let db = app.lock().await;
    let row=db.query_opt("update pw_jobs set status='running',started_at=now() where id=(select id from pw_jobs where status='queued' or (status='running' and started_at<now()-interval '32 minutes') order by created_at for update skip locked limit 1) returning id,publication,rev,request",&[]).await.map_err(store::err)?;
    let Some(row) = row else { return Ok(false) };
    let job: String = row.get(0);
    let uid: String = row.get(1);
    let rev: i64 = row.get(2);
    let result = store::read(&db, &uid, Some(rev as u64)).await;
    drop(db);
    let result = match result {
        Ok((book, state)) => timeout(
            Duration::from_secs(1800),
            store::render(app.clone(), &uid, "export_edition", row.get(3), book, state),
        )
        .await
        .unwrap_or_else(|_| Err("Export exceeded 30 minutes".into())),
        Err(e) => Err(e),
    };
    let (status, data) = match result {
        Ok(v) => ("complete", v),
        Err(e) => ("failed", json!({"error":e})),
    };
    app.lock()
        .await
        .execute(
            "update pw_jobs set status=$2,result=$3,finished_at=now() where id=$1",
            &[&job, &status, &data],
        )
        .await
        .map_err(store::err)?;
    Ok(true)
}
pub async fn worker(app: App) {
    loop {
        match next(app.clone()).await {
            Ok(true) => continue,
            Err(e) => eprintln!("Production queue: {e}"),
            _ => {}
        }
        sleep(Duration::from_secs(2)).await
    }
}

pub async fn freeze(db: &Client, uid: &str, a: &V, s: &V, source: &V) -> Res {
    let mut items = vec![];
    let mut interiors = std::collections::HashSet::new();
    let mut ends = std::collections::HashSet::new();
    let mut masks = std::collections::HashSet::new();
    let mut covers = std::collections::HashSet::new();
    let count = s["orders"].as_array().unwrap().len();
    for job in a["ids"].as_array().ok_or("Supply output job IDs")? {
        let name = job.as_str().ok_or("Invalid job ID")?;
        let row=db.query_opt("select request,result from pw_jobs where id=$1 and publication=$2 and rev=$3 and status='complete'",&[&name,&uid,&s["revision"].as_i64().unwrap()]).await.map_err(store::err)?.ok_or("Every output must be complete at the requested revision")?;
        let request: V = row.get(0);
        let output: V = row.get(1);
        let v = request["volume"].as_u64().unwrap_or(0) as usize;
        if v >= count || request["id"].is_string() || request["ids"].is_array() {
            return Err("Use whole-volume outputs".into());
        }
        let component = request["component"].as_str().unwrap_or("interior");
        if component == "mask" {
            masks.insert(v);
        }
        if matches!(request["format"].as_str(), Some("x4" | "x1a")) {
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
        items.push(json!({"job":name,"volume":v,"request":request,"ink":output["ink"],"profileHash":output["profileHash"],"sha256":key(&output,"sha256")?,"url":output["url"],"pages":output["pages"]}));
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
        if spec["spine"].is_number() && (!covers.contains(&v) || !spec["confirmation"].is_object())
        {
            return Err("Confirm cover and include its PDF/X job".into());
        }
    }
    if s["threads"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["status"] == "open" || t["status"] == "ready")
    {
        return Err("Finish open reviews first".into());
    }
    Ok(
        json!({"revision":s["revision"],"source":source["sha"],"supplier":key(a,"label")?,"author":a["author"],"evidence":key(a,"body")?,"outputs":items}),
    )
}
