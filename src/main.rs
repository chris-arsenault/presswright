use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
};
use serde_json::{Value as V, json};
use std::{fs, process::Stdio, sync::Arc};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use tower_http::services::ServeDir;
use uuid::Uuid;
mod alternatives;
mod edition;
mod jobs;
mod objects;
mod store;
type App = Arc<Mutex<tokio_postgres::Client>>;
type Res = Result<V, String>;
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn key<'a>(v: &'a V, k: &str) -> Result<&'a str, String> {
    v[k].as_str()
        .filter(|s| !s.is_empty())
        .ok_or(format!("Missing {k}"))
}
fn merge(v: &mut V, p: &V) {
    if let Some(m) = p.as_object() {
        if !v.is_object() {
            *v = json!({})
        }
        for (k, x) in m {
            if x.is_null() {
                v.as_object_mut().unwrap().remove(k);
            } else {
                merge(&mut v[k], x)
            }
        }
    } else {
        *v = p.clone()
    }
}
fn catalog() -> V {
    let mut tools = vec![];
    for (name, desc, required) in [
        (
            "studio",
            "Open here. Edition revision, counts, settings and volumes.",
            "",
        ),
        (
            "list_documents",
            "Read ordered summaries. Optional volume 0 or 1 and query.",
            "",
        ),
        (
            "read_document",
            "Source, notes, slots and effective design inputs.",
            "id",
        ),
        (
            "read_review_findings",
            "Threads across accessible publications. Filter by publication, volume, finding, status, id and round.",
            "",
        ),
        (
            "comment_on_layout",
            "Comment on edition or id. target may hold part, through, slot, note, region percentages, quote and proof.",
            "expected body",
        ),
        (
            "reply_to_finding",
            "Answer with latest last token and status open, ready, resolved or rejected. Optional proof URL.",
            "finding last body status",
        ),
        (
            "read_layout",
            "Resolved page commands with source IDs. page is zero based.",
            "id",
        ),
        (
            "render_spread",
            "Render a spread to a PNG. page is zero based. Returns image and proof URL.",
            "id",
        ),
        (
            "render_contact_sheet",
            "Preview document openers. Supply ids, up to 16.",
            "ids",
        ),
        (
            "preflight",
            "Inspect layout issues. Optional id or volume.",
            "",
        ),
        (
            "apply_change_set",
            "Atomic changes array of {id,patch} or {id,before} moves. Optional settings and templates patches. See read_document. preview returns draft without writing.",
            "expected",
        ),
        (
            "restore_document",
            "Restore saved local design from revision.",
            "expected id revision",
        ),
        (
            "export_edition",
            "Export id, ids or volume. format pdf, x4, x1a, idml, handoff or archive.",
            "format",
        ),
        (
            "stage_copyfit",
            "Store proposal against source part without changing prose.",
            "expected id part body",
        ),
        (
            "sync_manuscript",
            "Use configured Yarnomancy adapter. action pull or push, proposal ID for push.",
            "expected action",
        ),
        (
            "create_publication",
            "Create a new edition from a supplied versioned manuscript package or a configured Yarnomancy edition. Supply package or edition.",
            "",
        ),
        (
            "list_assets",
            "List uploaded asset IDs, formats and renditions in this publication.",
            "",
        ),
        (
            "preview_copyfit",
            "Preview new passage wording in every matching source binding without saving. Returns the selected proof and affected occurrences.",
            "id part body",
        ),
        (
            "compare_composition",
            "Compare a work before and after a change set. Returns two proofs with folios and downstream extent delta.",
            "expected id",
        ),
        (
            "discard_copyfit",
            "Withdraw an unsubmitted proposal.",
            "expected proposal",
        ),
        (
            "read_assignment",
            "Inspect current work, neighbors, unclosed directions, detached bindings and revision before editing.",
            "id",
        ),
        (
            "preview_change_set",
            "Render changes without saving. Supply the same changes, orders, templates or settings as apply_change_set and a focus id.",
            "expected id",
        ),
        (
            "audition_art",
            "Render up to twelve candidate assets in the same frame. Pass slot or omit for opener.",
            "id assets",
        ),
        (
            "refresh_package",
            "Compare a versioned package to the current source, or apply with preview false. Keeps customized print order.",
            "expected package",
        ),
        (
            "resolve_binding",
            "Acknowledge one reconciliation key after inspecting the repaired binding.",
            "expected binding",
        ),
        (
            "register_font",
            "Register an uploaded font asset.",
            "expected asset",
        ),
        (
            "fetch_art",
            "Fetch one referenced asset through the configured Yarnomancy adapter.",
            "asset",
        ),
        (
            "queue_export",
            "Queue a revision-pinned production job. Inspect it with read_jobs.",
            "expected format",
        ),
        (
            "read_jobs",
            "Inspect production jobs and download receipts.",
            "",
        ),
        (
            "create_alternative",
            "Branch the print design at expected. Optionally include initial changes. Returns alternative ID.",
            "expected label",
        ),
        (
            "edit_alternative",
            "Append an atomic layout change to an alternative, preserving the active design.",
            "expected alternative",
        ),
        (
            "rebase_alternative",
            "Replay the alternative on the current layout. Inspect impact before accepting.",
            "expected alternative",
        ),
        (
            "accept_alternative",
            "Commit alternative as one undoable layout change if the base design still matches.",
            "expected alternative",
        ),
        (
            "discard_alternative",
            "Close an alternative without applying it.",
            "expected alternative",
        ),
        (
            "list_alternatives",
            "Saved print design branches and their edits.",
            "",
        ),
        (
            "layout_impact",
            "Compare physical pages in a saved alternative or proposed changes against the active edition. Optional volume.",
            "expected",
        ),
        (
            "undo_layout",
            "Undo last layout change without rewinding discussion or source.",
            "expected",
        ),
        (
            "redo_layout",
            "Reapply the most recently undone layout edit.",
            "expected",
        ),
        (
            "inspect_typography",
            "Font names, hashes, embedding flags, axes, OpenType tags and positioned glyphs. Optional part or sample body.",
            "id",
        ),
        (
            "inspect_bindings",
            "Find ambiguous or unmatched image and annotation anchors in id or volume. Returns suggested part IDs. Repair with placements.{slot}.anchorPart or notes.{note}.anchorPart.",
            "",
        ),
        (
            "freeze_release",
            "Record supplier label and validation evidence body for a set of completed PDF/X job ids.",
            "expected ids label body",
        ),
        (
            "inspect_output",
            "Rasterize an actual completed job PDF. Supply job, zero based page and action color, gray, proof or separations.",
            "job",
        ),
        (
            "read_edition",
            "Active orders, templates, overrides, review and production settings.",
            "",
        ),
        (
            "configure_edition",
            "Apply settings, optionally preview.",
            "expected settings",
        ),
        (
            "define_template",
            "Merge named templates.",
            "expected templates",
        ),
        (
            "define_style",
            "Save a named paragraph style. Supply label and patch.",
            "expected label patch",
        ),
        (
            "move_occurrence",
            "Supply before (omit for end) and optional destination volume.",
            "expected id",
        ),
        (
            "apply_template",
            "Use named template label on occurrence.",
            "expected id label",
        ),
        (
            "place_note",
            "Merge patch for note.",
            "expected id note patch",
        ),
        (
            "select_artwork",
            "Choose asset for slot, default lead.",
            "expected id asset",
        ),
        (
            "edit_container",
            "Replace nested layer by layer ID with patch fields.",
            "expected id layer patch",
        ),
        (
            "rank_templates",
            "Compose and score named template candidates in assets, respecting prominence and adjacent works.",
            "id assets",
        ),
        (
            "propose_source",
            "Record a pending upstream request. action is note, artwork or sequence. No upstream write.",
            "expected action body",
        ),
        ("read_history", "Recent revisions and labels.", ""),
    ] {
        let mut props =
            json!({"publication":{"type":"string","description":"Publication ID from studio"}});
        if matches!(name, "create_publication" | "refresh_package") {
            props["package"] = json!({"type":"object"});
            props["edition"] = json!({"type":"string"});
        }
        let mut fields = required.split_whitespace().collect::<Vec<_>>();
        if !matches!(
            name,
            "create_publication" | "studio" | "read_review_findings"
        ) {
            fields.push("publication")
        }
        for k in "id stamp job layer note before operationKey change body status author quote query alternative binding component asset slot part finding last round format action proposal label proof".split_whitespace(){props[k]=json!({"type":"string"})}
        for k in ["volume", "expected", "revision", "page"] {
            props[k] = json!({"type":"integer"})
        }
        for k in ["settings", "templates", "target", "patch"] {
            props[k] = json!({"type":"object"})
        }
        props["orders"] =
            json!({"type":"array","items":{"type":"array","items":{"type":"string"}}});
        for k in ["changes", "ids", "assets", "volumes"] {
            props[k] =
                json!({"type":"array","items":{"type":if k!="changes"{"string"}else{"object"}}})
        }
        props["preview"] = json!({"type":"boolean"});
        tools.push(json!({"name":name,"description":desc,"inputSchema":{"type":"object","properties":props,"required":fields}}))
    }
    json!(tools)
}
async fn process(command: &str, args: &[&str], input: V) -> Res {
    let mut ch = tokio::process::Command::new(command)
        .kill_on_drop(true)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    ch.stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let o = ch.wait_with_output().await.map_err(|e| e.to_string())?;
    if !o.status.success() {
        return Err(String::from_utf8_lossy(&o.stderr)
            .chars()
            .take(700)
            .collect());
    }
    serde_json::from_slice(&o.stdout).map_err(|e| e.to_string())
}
async fn run(app: App, op: &str, mut a: V) -> Res {
    if !a.is_object() {
        return Err("Expected an argument object".into());
    }
    if let Ok(actor) = ACTOR.try_with(Clone::clone) {
        a["author"] = json!(actor)
    }
    let op = match op {
        "read_edition" => "state",
        "configure_edition" | "define_template" => "apply_change_set",
        "define_style" => {
            let name = key(&a, "label")?.to_owned();
            a["settings"] = json!({"paragraphStyles":{(name):a["patch"]}});
            "apply_change_set"
        }
        "apply_template" | "place_note" | "select_artwork" | "move_occurrence" => {
            let mut change = json!({"id":key(&a,"id")?});
            if op == "move_occurrence" {
                change["before"] = a["before"].clone();
                change["volume"] = a["volume"].clone()
            } else {
                change["patch"] = match op {
                    "apply_template" => json!({"template":key(&a,"label")?}),
                    "place_note" => json!({"notes":{(key(&a,"note")?):a["patch"]}}),
                    _ => match a["slot"].as_str().unwrap_or("lead") {
                        "lead" => json!({"image":key(&a,"asset")?}),
                        slot => json!({"images":{(slot):key(&a,"asset")?}}),
                    },
                }
            }
            a["changes"] = json!([change]);
            "apply_change_set"
        }
        _ => op,
    };
    if op == "create_publication" {
        let mut package = a["package"].clone();
        if package.is_null() {
            let edition = key(&a, "edition")?;
            let bin = std::env::var("YARN_ADAPTER")
                .map_err(|_| "Configure YARN_ADAPTER or supply a manuscript package")?;
            package = process(&bin, &[], json!({"action":"pull","edition":edition})).await?;
            package["edition"] = json!(edition);
        }
        let mut db = app.lock().await;
        return store::create(&mut db, package).await;
    }
    let mut db = app.lock().await;
    if op == "studio" && a["publication"].is_null() {
        return store::library(&db).await;
    }
    if op == "read_review_findings" {
        let rows=db.query("select p.id,r.state from pw_publications p join pw_revisions r on (p.id,p.head)=(r.publication,r.rev) where ($1::text is null or p.id=$1)",&[&a["publication"].as_str()]).await.map_err(store::err)?;
        let mut items = vec![];
        for row in rows {
            let state: V = row.get(1);
            for t in state["threads"].as_array().into_iter().flatten() {
                let vol = state["orders"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .position(|v| v.as_array().unwrap().contains(&t["id"]))
                    .or_else(|| t["target"]["volume"].as_u64().map(|v| v as usize));
                if ["status", "id", "round", "finding"]
                    .iter()
                    .all(|p| a[*p].is_null() || a[*p] == t[*p])
                    && (a["volume"].is_null() || a["volume"] == json!(vol))
                {
                    let mut x = t.clone();
                    x["publication"] = json!(row.get::<_, String>(0));
                    x["volume"] = json!(vol);
                    x["revision"] = state["revision"].clone();
                    items.push(x)
                }
            }
        }
        return Ok(json!(items));
    }
    let uid = key(&a, "publication")?;
    if op == "inspect_output" {
        let row=db.query_opt("select result->>'url',rev from pw_jobs where publication=$1 and id=$2 and status='complete'",&[&uid,&key(&a,"job")?]).await.map_err(store::err)?.ok_or("Unknown output")?;
        let path: String = row.get(0);
        if !path.ends_with(".pdf") {
            return Err("Select a PDF job".into());
        }
        let proof_row = db
            .query_one(
                "select bytes,object_key from pw_proofs where publication=$1 and filename=$2",
                &[&uid, &path.trim_start_matches("/proofs/")],
            )
            .await
            .map_err(store::err)?;
        let bytes = objects::read(&proof_row, 0).await?;
        let page = a["page"].as_u64().unwrap_or(0).min(999999) + 1;
        let tmp = tempfile::tempdir().map_err(store::err)?;
        let input = tmp.path().join("input.pdf");
        fs::write(&input, bytes).map_err(store::err)?;
        let mode = a["action"].as_str().unwrap_or("color");
        let mut cmd = tokio::process::Command::new("gs");
        cmd.current_dir(tmp.path()).args([
            "-dSAFER",
            "-dBATCH",
            "-dNOPAUSE",
            "-q",
            "-r120",
            "-dUseTrimBox",
            &format!("-dFirstPage={page}"),
            &format!("-dLastPage={page}"),
        ]);
        let sep = mode == "separations";
        if mode == "proof" {
            let profile = std::env::var("PRESS_ICC").map_err(|_| "Set PRESS_ICC")?;
            cmd.arg(format!("-sProofProfile={profile}"));
        }
        cmd.arg(if sep {
            "-sDEVICE=tiffsep"
        } else if mode == "gray" {
            "-sDEVICE=pnggray"
        } else {
            "-sDEVICE=png16m"
        })
        .arg(if sep {
            "-sOutputFile=out.tif"
        } else {
            "-sOutputFile=out.png"
        })
        .arg(input);
        if !cmd.output().await.map_err(store::err)?.status.success() {
            return Err("Failed to rasterize output".into());
        }
        let mut urls = vec![];
        for f in fs::read_dir(tmp.path()).map_err(store::err)? {
            let f = f.map_err(store::err)?;
            let name = f.file_name().to_string_lossy().into_owned();
            if !name.starts_with("out") {
                continue;
            }
            let file = format!("{}.{}", id(), if sep { "tif" } else { "png" });
            let (data, object) =
                objects::encode(uid, "proofs", fs::read(f.path()).map_err(store::err)?).await?;
            db.execute(
                "insert into pw_proofs(filename,publication,rev,bytes,object_key) values($1,$2,$3,$4,$5)",
                &[&file, &uid, &row.get::<_, i64>(1), &data,&object],
            )
            .await
            .map_err(store::err)?;
            urls.push(json!({"name":name,"url":format!("/proofs/{file}")}))
        }
        if urls.is_empty() {
            return Err("No such PDF page".into());
        }
        return Ok(json!({"files":urls,"page":page,"revision":row.get::<_,i64>(1)}));
    }
    if op == "read_jobs" {
        return jobs::list(&db, uid).await;
    }
    if a["alternative"].is_string()
        && !matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "read_document"
                | "list_documents"
                | "render_spread"
                | "render_contact_sheet"
                | "preflight"
                | "edit_alternative"
                | "accept_alternative"
                | "discard_alternative"
                | "rebase_alternative"
                | "layout_impact"
                | "audition_art"
                | "state"
        )
    {
        return Err(
            "Use edit_alternative for draft changes. Only the active edition can be exported."
                .into(),
        );
    }
    if op == "state" && a["alternative"].is_string() {
        let (book, mut s) = store::read(&db, uid, None).await?;
        if s["volumes"].is_null() {
            s["volumes"] = book["volumes"].clone()
        }
        return alternatives::open(&db, uid, &s, &book, key(&a, "alternative")?, false).await;
    }
    if op == "queue_export" {
        return jobs::enqueue(&db, uid, &a).await;
    }
    if op == "list_assets" {
        let rows=db.query("select asset,variant,mime from pw_assets where publication=$1 order by asset,variant",&[&uid]).await.map_err(store::err)?;
        return Ok(json!(rows.iter().map(|r|json!({"id":r.get::<_,String>(0),"variant":r.get::<_,String>(1),"mime":r.get::<_,String>(2)})).collect::<Vec<_>>()));
    }
    if matches!(op, "studio" | "state" | "read_history") {
        let r=db.query_opt("select p.title, r.stamp, r.state, b.manuscript->'volumes' from pw_publications p join pw_revisions r on (r.publication,r.rev)=(p.id,p.head) join pw_sources b on (b.publication,b.stamp)=(r.publication,r.stamp) where p.id=$1",&[&uid]).await.map_err(store::err)?.ok_or("Unknown publication")?;
        let s: V = r.get(2);
        let labels = if s["volumes"].is_array() {
            s["volumes"].clone()
        } else {
            r.get::<_, V>(3)
        };
        if op == "state" {
            return Ok(s);
        }
        if op == "read_history" {
            return Ok(s["history"].clone());
        }
        return Ok(
            json!({"publication":uid,"title":r.get::<_,String>(0),"source":r.get::<_,String>(1),"volumes":labels,"reconciliation":s["reconciliation"],"revision":s["revision"],"settings":s["settings"],"proposals":s["proposals"],"ready":s["threads"].as_array().unwrap().iter().filter(|t|t["status"]=="ready").count(),"open":s["threads"].as_array().unwrap().iter().filter(|t|t["status"]=="open").count()}),
        );
    }
    let read_rev = if matches!(
        op,
        "read_document"
            | "read_layout"
            | "render_spread"
            | "render_contact_sheet"
            | "preflight"
            | "export_edition"
    ) {
        a["revision"].as_u64()
    } else {
        None
    };
    let (mut source, mut s) = store::read(&db, uid, read_rev).await?;
    if s["volumes"].is_null() {
        s["volumes"] = source["volumes"].clone()
    }
    let rev = s["revision"].as_u64().unwrap();
    if op == "list_alternatives" {
        return Ok(json!({"revision":rev,"alternatives":s["alternatives"]}));
    }
    if let Some(name) = a["alternative"].as_str() {
        if matches!(
            op,
            "read_layout"
                | "inspect_typography"
                | "inspect_bindings"
                | "read_document"
                | "list_documents"
                | "render_spread"
                | "render_contact_sheet"
                | "preflight"
                | "audition_art"
        ) {
            s = alternatives::open(&db, uid, &s, &source, name, false).await?;
        }
    }
    let k = a["id"].as_str().unwrap_or("");
    let docs = &source["docs"];
    if !k.is_empty()
        && docs.get(k).is_none()
        && !(op == "render_spread" && a["revision"].is_number())
    {
        return Err("Unknown document".into());
    }
    match op {
        "fetch_art" => {
            use base64::Engine;
            let asset = key(&a, "asset")?;
            if !store::valid_name(asset)
                || !docs
                    .as_object()
                    .unwrap()
                    .values()
                    .any(|d| d["art"].as_array().unwrap().contains(&a["asset"]))
            {
                return Err("Unknown source artwork".into());
            }
            let bin = std::env::var("YARN_ADAPTER").map_err(|_| "Configure YARN_ADAPTER")?;
            let edition = key(&source, "edition")?;
            drop(db);
            let data = process(
                &bin,
                &[],
                json!({"action":"asset","asset":asset,"edition":edition}),
            )
            .await?;
            let mime = key(&data, "mime")?;
            if !matches!(mime, "image/jpeg" | "image/png" | "image/webp") {
                return Err("Unsupported image".into());
            }
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(key(&data, "data")?)
                .map_err(store::err)?;
            let (bytes, object) = objects::encode(uid, "assets", bytes).await?;
            let added = app
                .lock()
                .await
                .execute(
                    "insert into pw_assets(publication,asset,variant,mime,bytes,object_key) values($1,$2,'art',$3,$4,$5) on conflict do nothing",
                    &[&uid, &asset, &mime, &bytes,&object],
                )
                .await
                .map_err(store::err)?;
            return Ok(json!({"asset":asset,"added":added}));
        }
        "preview_copyfit" => {
            let (part, body) = (key(&a, "part")?, key(&a, "body")?);
            let original = docs[k]["parts"]
                .as_array()
                .and_then(|l| l.iter().find(|p| p["id"] == part))
                .ok_or("Unknown part")?;
            let page = original["page_id"]
                .as_str()
                .or(docs[k]["page_id"].as_str())
                .map(String::from);
            let mut affected = vec![];
            for (id, doc) in source["docs"].as_object_mut().unwrap() {
                let same_page = page.is_some() && doc["page_id"] == json!(page);
                for p in doc["parts"].as_array_mut().unwrap() {
                    if p["id"] == part
                        && (id == k || same_page || (page.is_some() && p["page_id"] == json!(page)))
                    {
                        p["body"] = json!(body);
                        affected.push(id.clone())
                    }
                }
            }
            drop(db);
            let mut args = a.clone();
            args["preview"] = json!(true);
            let mut proof = store::render(app, uid, "render_spread", args, source, s).await?;
            proof["affected"] = json!(affected);
            return Ok(proof);
        }
        "read_assignment" => {
            let k = key(&a, "id")?;
            let list = s["orders"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|l| l.as_array().filter(|v| v.contains(&a["id"])))
                .ok_or("Unknown work")?;
            let pos = list.iter().position(|x| x == k).unwrap();
            let threads = s["threads"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|x| {
                    (x["id"] == k || x["id"] == "")
                        && (x["status"] == "open" || x["status"] == "ready")
                })
                .collect::<Vec<_>>();
            return Ok(
                json!({"revision":rev,"stamp":source["sha"],"design":s["design"][k],"template":s["templates"][docs[k]["kind"].as_str().unwrap()],"before":pos.checked_sub(1).and_then(|i|list.get(i)),"after":list.get(pos+1),"threads":threads,"reconciliation":s["reconciliation"],"instructions":"Read document and layout. Render draft with preview_change_set. Commit using apply_change_set with expected revision, verify the proof, then reply using the latest thread token."}),
            );
        }
        "open_publication" => return Ok(json!({"book":source,"state":s})),
        "book" => return Ok(source),
        "list_documents" => {
            let mut r = vec![];
            for vol in 0..s["orders"].as_array().unwrap().len() {
                if !a["volume"].is_null() && a["volume"] != vol {
                    continue;
                }
                for x in s["orders"][vol].as_array().unwrap() {
                    let d = &docs[x.as_str().unwrap()];
                    if d["title"]
                        .as_str()
                        .unwrap()
                        .to_lowercase()
                        .contains(&a["query"].as_str().unwrap_or("").to_lowercase())
                    {
                        r.push(json!({"id":x,"title":d["title"],"volume":vol,"group":d["group"],"kind":d["kind"],"locked":s["design"][x.as_str().unwrap()]["locked"],"review":s["design"][x.as_str().unwrap()]["review"],"notes":d["notes"].as_array().unwrap().len(),"slots":d["slots"].as_array().unwrap().len()}))
                    }
                }
            }
            return Ok(json!(r));
        }
        "read_document" => {
            return Ok(
                json!({"source":docs[key(&a,"id")?],"design":s["design"][k],"settings":s["settings"],"templates":s["templates"],"revision":rev,"fields":"font, size, leading, margin, paper, ink, background, template, notes.{noteId}.mode (margin, facing, end, inline, overlay, free, foot, hidden), start (any, continuous, recto, verso), align, grid, indent, gap, extent, placements.{slot}.{wrap,anchorPart,contour,clearance}, normalized contour xy pairs, features, axes, frame.{assetId} or slotFrames.{slotId}.{assetId} with zoom,x,y,hue,brightness,contrast,saturate, image, wrap, height, parts.{partId}.{size,align,tracking,letters}, layers[], locked"}),
            );
        }
        "rank_templates"
        | "inspect_typography"
        | "inspect_bindings"
        | "read_layout"
        | "render_spread"
        | "render_contact_sheet"
        | "preflight"
        | "audition_art"
        | "export_edition" => {
            drop(db);
            return store::render(app, uid, op, a.clone(), source, s).await;
        }
        _ => {}
    }
    let token = a["operationKey"].as_str().unwrap_or("").to_owned();
    if !token.is_empty() && !s["receipts"][&token].is_null() {
        let saved = &s["receipts"][&token];
        if saved["args"] != a || saved["operation"] != op {
            return Err("Operation key reused for different request".into());
        }
        return Ok(saved["result"].clone());
    }
    if op != "reply_to_finding" && a["expected"] != rev {
        return Err(format!("Edition changed. Refresh revision {rev}"));
    }
    let mut original_proof = V::Null;
    if op == "comment_on_layout" && !k.is_empty() {
        let target = &a["target"];
        let reviewed = if let Some(branch) = target["alternative"].as_str() {
            alternatives::open(&db, uid, &s, &source, branch, false).await?
        } else {
            s.clone()
        };
        drop(db);
        let args = json!({"id":k,"page":target["page"].as_u64().unwrap_or(0),"target":target});
        let proof = store::render(
            app.clone(),
            uid,
            "render_spread",
            args,
            source.clone(),
            reviewed,
        )
        .await?;
        original_proof = proof["url"].clone();
        db = app.lock().await;
    }
    let mut receipt = json!({});
    let mut book = None;
    match op {
        "freeze_release" => {
            let rid = id();
            s["releases"][&rid] = jobs::freeze(&db, uid, &a, &s, &source).await?;
            receipt["release"] = json!(rid)
        }
        "propose_source" => {
            if !matches!(key(&a, "action")?, "note" | "artwork" | "sequence") {
                return Err("Unsupported proposal".into());
            }
            let pid = id();
            s["pendingSource"][&pid] = json!({"id":k,"action":a["action"],"body":key(&a,"body")?,"target":a["target"],"source":source["sha"],"status":"pending","author":a["author"]});
            receipt["proposal"] = json!(pid)
        }
        "edit_container" => {
            fn edit(v: &mut V, name: &str, patch: &V) -> bool {
                for item in v.as_array_mut().into_iter().flatten() {
                    if item["id"] == name {
                        merge(item, patch);
                        return true;
                    }
                    if item.get("children").is_some() && edit(&mut item["children"], name, patch) {
                        return true;
                    }
                }
                false
            }
            let mut layers = s["design"][k]["layers"].clone();
            if !edit(&mut layers, key(&a, "layer")?, &a["patch"]) {
                return Err("Unknown local layer".into());
            }
            edition::apply(
                &mut s,
                docs,
                &json!({"changes":[{"id":k,"patch":{"layers":layers}}]}),
            )?;
            if a["preview"] == true {
                return Ok(s);
            }
        }
        "comment_on_layout" | "reply_to_finding" => {
            let last = id();
            if op == "comment_on_layout" && a["target"]["region"].is_array() {
                let coords = a["target"]["region"].as_array().unwrap();
                if coords.len() != 4
                    || coords
                        .iter()
                        .any(|n| n.as_f64().is_none_or(|v| !(0.0..=100.0).contains(&v)))
                {
                    return Err("Region must contain four page percentages".into());
                }
            }
            let ts = s["threads"].as_array_mut().unwrap();
            if op == "comment_on_layout" {
                ts.insert(0,json!({"finding":id(),"id":k,"round":a["round"],"target":a["target"],"originalProof":original_proof,"at":rev,"replies":[],"status":"open"}))
            }
            let t = if op == "comment_on_layout" {
                &mut ts[0]
            } else {
                let t = ts
                    .iter_mut()
                    .find(|t| t["finding"] == a["finding"])
                    .ok_or("Unknown finding")?;
                if t["last"] != a["last"] {
                    return Err("New reply. Read the thread again.".into());
                }
                let state = key(&a, "status")?;
                if !["resolved", "ready", "rejected", "open"].contains(&state) {
                    return Err("Invalid status".into());
                }
                t["status"] = json!(state);
                t
            };
            t["last"] = json!(last);
            let status = t["status"].clone();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64;
            t["replies"].as_array_mut().unwrap().push(json!({"id":last,"timestamp":now,"author":a["author"].as_str().unwrap_or("Agent"),"body":key(&a,"body")?,"proof":a["proof"],"change":a["change"],"status":status,"at":rev}));
            receipt = json!({"last":last,"finding":t["finding"]});
        }
        "create_alternative" => {
            let name = id();
            let step = alternatives::patch(&a);
            let mut test = s.clone();
            edition::apply(&mut test, docs, &step)?;
            s["alternatives"][&name] = json!({"base":rev,"label":key(&a,"label")?,"author":a["author"],"steps":if step==json!({}){json!([])}else{json!([step])}});
            receipt = json!({"alternative":name})
        }
        "edit_alternative"
        | "rebase_alternative"
        | "accept_alternative"
        | "discard_alternative" => {
            let name = key(&a, "alternative")?;
            if op == "rebase_alternative" {
                if s["alternatives"].get(name).is_none() {
                    return Err("Unknown alternative".into());
                }
                s["alternatives"][name]["base"] = json!(rev)
            }
            if op != "discard_alternative" {
                let mut proposal =
                    alternatives::open(&db, uid, &s, &source, name, op == "accept_alternative")
                        .await?;
                if op == "edit_alternative" {
                    let step = alternatives::patch(&a);
                    edition::apply(&mut proposal, docs, &step)?;
                    s["alternatives"][name]["steps"]
                        .as_array_mut()
                        .unwrap()
                        .push(step)
                }
                if op == "accept_alternative" {
                    alternatives::copy_layout(&mut s, &proposal)
                }
            }
            if matches!(op, "discard_alternative" | "accept_alternative") {
                s["alternatives"]
                    .as_object_mut()
                    .and_then(|m| m.remove(name))
                    .ok_or("Unknown alternative")?;
            }
            receipt = json!({"alternative":name})
        }
        "undo_layout" | "redo_layout" => {
            receipt = alternatives::restore(&db, uid, &mut s, &source, op == "undo_layout").await?
        }
        "layout_impact" => {
            let mut draft = if let Some(name) = a["alternative"].as_str() {
                alternatives::open(&db, uid, &s, &source, name, false).await?
            } else {
                s.clone()
            };
            edition::apply(&mut draft, docs, &a)?;
            let mut input = a.clone();
            input["baseline"] = json!({});
            alternatives::copy_layout(&mut input["baseline"], &s);
            drop(db);
            return store::render(app, uid, op, input, source, draft).await;
        }
        "compare_composition" => {
            let mut draft = s.clone();
            edition::apply(&mut draft, docs, &a)?;
            let mut before = a.clone();
            before["preview"] = json!(false);
            let mut after = a.clone();
            after["preview"] = json!(true);
            drop(db);
            let mut old =
                store::render(app.clone(), uid, "render_spread", before, source.clone(), s).await?;
            let mut new = store::render(app, uid, "render_spread", after, source, draft).await?;
            let png = old.as_object_mut().unwrap().remove("png");
            let png2 = new.as_object_mut().unwrap().remove("png");
            return Ok(
                json!({"delta":new["total"].as_i64().unwrap()-old["total"].as_i64().unwrap(),"before":old,"after":new,"png":png,"png2":png2}),
            );
        }
        "apply_change_set" | "preview_change_set" => {
            if let Some(ids) = a["ids"].as_array() {
                if a["settings"].is_object()
                    || a["templates"].is_object()
                    || a["orders"].is_array()
                    || a["volumes"].is_array()
                    || a["changes"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|change| !ids.contains(&change["id"]))
                {
                    return Err("Change extends outside declared occurrence scope".into());
                }
            }
            edition::apply(&mut s, docs, &a)?;
            if op == "preview_change_set" {
                drop(db);
                let mut args = a.clone();
                args["preview"] = json!(true);
                return store::render(app, uid, op, args, source, s).await;
            }
            if a["preview"] == true {
                return Ok(s);
            }
        }
        "resolve_binding" => {
            let item = s["reconciliation"]
                .as_array_mut()
                .and_then(|items| items.iter_mut().find(|x| x["key"] == a["binding"]))
                .ok_or("Unknown binding")?;
            item["resolved"] = json!(true)
        }
        "refresh_package" => {
            let b = store::normalize(a["package"].clone())?;
            if source["edition"] != b["edition"] {
                return Err("Source edition differs".into());
            }
            if b["sha"] == source["sha"] && b != source {
                return Err("Source stamp already used".into());
            }
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, &s);
            receipt = edition::reconcile(&source, &b, &mut s);
            if a["preview"] != false {
                drop(db);
                let preview = store::render(
                    app,
                    uid,
                    "layout_impact",
                    json!({"baseline":baseline,"original":source}),
                    b,
                    s,
                )
                .await;
                match preview {
                    Ok(impact) => receipt["impact"] = impact,
                    Err(err) => receipt["impactError"] = json!(err),
                }
                return Ok(receipt);
            }
            if a["stamp"].is_string() && a["stamp"] != b["sha"] {
                return Err("Source advanced after preview".into());
            }
            book = Some(b)
        }
        "register_font" => {
            let name = key(&a, "asset")?;
            if !name.to_lowercase().ends_with(".ttf") && !name.to_lowercase().ends_with(".otf") {
                return Err("Select a TTF or OTF".into());
            }
            db.query_one(
                "select 1 from pw_assets where publication=$1 and asset=$2 and variant='font'",
                &[&uid, &name],
            )
            .await
            .map_err(store::err)?;
            if !s["fonts"].is_array() {
                s["fonts"] = json!([])
            }
            if !s["fonts"].as_array().unwrap().contains(&a["asset"]) {
                s["fonts"].as_array_mut().unwrap().push(json!(name))
            }
        }
        "restore_document" => {
            let key = key(&a, "id")?;
            let r = a["revision"].as_u64().ok_or("revision required")?;
            if s["design"][key]["locked"] == true {
                return Err("Unlock before restoring".into());
            }
            let (_, old) = store::read(&db, uid, Some(r)).await?;
            s["design"][key] = old["design"][key].clone()
        }
        "discard_copyfit" => {
            s["proposals"]
                .as_object_mut()
                .unwrap()
                .remove(key(&a, "proposal")?)
                .ok_or("Unknown proposal")?;
        }
        "stage_copyfit" => {
            let part = docs[k]["parts"]
                .as_array()
                .ok_or("Select a document")?
                .iter()
                .find(|p| p["id"] == a["part"])
                .ok_or("Unknown passage")?;
            let proposal = id();
            receipt["proposal"] = json!(proposal);
            s["proposals"][proposal] =
                json!({"id":k,"source":source["sha"],"part":part,"body":key(&a,"body")?})
        }
        "sync_manuscript" => {
            let bin = std::env::var("YARN_ADAPTER")
                .map_err(|_| "Configure YARN_ADAPTER for the versioned print package")?;
            let act = key(&a, "action")?;
            let mut input = json!({"action":act,"actor":a["author"],"source":source["sha"],"edition":key(&source,"edition")?});
            if act == "push" && a["preview"] == true {
                return Err("Use stage_copyfit to preview edits".into());
            }
            if act == "push" {
                let p = key(&a, "proposal")?;
                if s["proposals"][p]["source"] != source["sha"] {
                    return Err("Outdated proposal".into());
                }
                input["proposal"] = s["proposals"][p].clone();
                s["proposals"].as_object_mut().unwrap().remove(p);
            } else if act != "pull" {
                return Err("Invalid sync action".into());
            }
            let mut b = store::normalize(process(&bin, &[], input.clone()).await?)?;
            if act == "push" {
                let proposal = &input["proposal"];
                let doc = key(proposal, "id")?;
                if !b["docs"][doc]["parts"].as_array().is_some_and(|parts| {
                    parts.iter().any(|p| {
                        p["id"] == proposal["part"]["id"]
                            && p["page_id"] == proposal["part"]["page_id"]
                            && p["body"] == proposal["body"]
                    })
                }) {
                    return Err("Write outcome unknown. Pull and compare before retry".into());
                }
                s["syncReceipts"][key(&a, "proposal")?] = json!({"source":b["sha"],"part":proposal["part"]["id"],"page":proposal["part"]["page_id"],"head":b["head"]})
            }
            b["edition"] = source["edition"].clone();
            if b["sha"] == source["sha"] && b != source {
                return Err("Source changed without a new version".into());
            }
            let mut baseline = json!({});
            alternatives::copy_layout(&mut baseline, &s);
            receipt = edition::reconcile(&source, &b, &mut s);
            if a["preview"] == true {
                drop(db);
                let preview = store::render(
                    app,
                    uid,
                    "layout_impact",
                    json!({"baseline":baseline,"original":source}),
                    b,
                    s,
                )
                .await;
                match preview {
                    Ok(impact) => receipt["impact"] = impact,
                    Err(err) => receipt["impactError"] = json!(err),
                }
                return Ok(receipt);
            }
            if a["stamp"].is_string() && a["stamp"] != b["sha"] {
                return Err("Source advanced after preview".into());
            }
            book = Some(b)
        }
        _ => return Err("Unknown operation".into()),
    }
    if matches!(
        op,
        "accept_alternative" | "edit_container" | "apply_change_set" | "restore_document"
    ) {
        alternatives::record(&mut s, rev)
    }
    if book.is_some() {
        s["undo"] = json!([]);
        s["redo"] = json!([])
    }
    s["revision"] = json!(rev + 1);
    s["history"].as_array_mut().unwrap().insert(
        0,
        json!({"revision":rev+1,"author":a["author"],"label":a["label"].as_str().unwrap_or(op),"id":k}),
    );
    s["history"].as_array_mut().unwrap().truncate(120);
    receipt["publication"] = json!(uid);
    receipt["revision"] = json!(rev + 1);
    if !token.is_empty() {
        s["receipts"][&token] = json!({"args":a,"operation":op,"result":receipt})
    }
    store::save(
        &mut db,
        uid,
        book.as_ref().unwrap_or(&source),
        &s,
        rev,
        book.is_some(),
    )
    .await?;
    receipt["publication"] = json!(uid);
    receipt["revision"] = json!(rev + 1);
    Ok(receipt)
}
// The gateway authenticates requests. This process only accepts local proxy
// traffic. Identity headers are attribution, never a substitute for validation.
async fn gateway(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    if std::env::var_os("APP_BASE_URL").is_some() && req.uri().path() != "/health" {
        let Some(actor) = req
            .headers()
            .get("x-presswright-actor")
            .and_then(|h| h.to_str().ok())
            .filter(|v| !v.trim().is_empty())
        else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        return ACTOR.scope(actor.to_owned(), next.run(req)).await;
    }
    next.run(req).await
}
tokio::task_local! {static ACTOR:String;}
async fn api(
    State(app): State<App>,
    Path(op): Path<String>,
    Json(a): Json<V>,
) -> impl IntoResponse {
    match run(app, &op, a).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err(e) => (StatusCode::CONFLICT, Json(json!({"error":e}))),
    }
}
async fn mcp(State(app): State<App>, Json(q): Json<V>) -> axum::response::Response {
    if q.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }
    let r=match q["method"].as_str().unwrap_or(""){
 "initialize"=>json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"Presswright","version":"0.1.0"}}),
 "tools/list"=>json!({"tools":catalog()}),
 "ping"=>json!({}),
 "tools/call"=>{let p=&q["params"];match run(app,p["name"].as_str().unwrap_or(""),p["arguments"].clone()).await{
 Ok(mut v)=>{let images=["png","png2"].map(|key|v.as_object_mut().and_then(|o|o.remove(key)));let mut content=vec![json!({"type":"text","text":v.to_string()})];for data in images.into_iter().flatten(){content.push(json!({"type":"image","mimeType":"image/png","data":data}))}json!({"content":content})},
 Err(e)=>json!({"isError":true,"content":[{"type":"text","text":e}]})}},
 _=>return Json(json!({"jsonrpc":"2.0","id":q["id"],"error":{"code":-32601,"message":"Unknown method"}})).into_response()};
    Json(json!({"jsonrpc":"2.0","id":q["id"],"result":r})).into_response()
}
#[tokio::main]
async fn main() {
    let db = store::connect().await;
    let shared = Arc::new(Mutex::new(db));
    if std::env::var("PRESS_API_ONLY").as_deref() != Ok("1") {
        tokio::spawn(jobs::worker(shared.clone()));
    }
    let app = Router::new()
        .route("/api/{op}", post(api))
        .route("/mcp", post(mcp))
        .route("/health", get(|| async { "ok" }))
        .route(
            "/media/{uid}/{variant}/{asset}",
            get(store::asset).put(store::upload),
        )
        .route("/proofs/{filename}", get(store::proof))
        .layer(axum::middleware::from_fn(gateway))
        .fallback_service(ServeDir::new("dist"))
        .layer(DefaultBodyLimit::max(48_000_000))
        .with_state(shared);
    let addr = "127.0.0.1:3610";
    println!("Presswright http://{addr}");
    axum::serve(tokio::net::TcpListener::bind(addr).await.unwrap(), app)
        .await
        .unwrap()
}
