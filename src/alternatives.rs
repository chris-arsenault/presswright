use crate::store;
use presswright::{Res, edition};
use serde_json::{Value as V, json};
use sqlx::PgPool;

const FIELDS: [&str; 5] = ["orders", "volumes", "templates", "settings", "design"];
const MAX_UNDO_DEPTH: usize = 20;

pub fn copy_layout(target: &mut V, src: &V) {
    for k in FIELDS {
        target[k] = src[k].clone();
    }
}

pub fn same(left: &V, right: &V) -> bool {
    FIELDS.iter().all(|k| left[*k] == right[*k])
}

pub fn record(s: &mut V, rev: u64) {
    if !s["undo"].is_array() {
        s["undo"] = json!([]);
    }
    if let Some(list) = s["undo"].as_array_mut() {
        list.push(json!(rev));
        while list.len() > MAX_UNDO_DEPTH {
            list.remove(0);
        }
    }
    s["redo"] = json!([]);
}

async fn at(pool: &PgPool, uid: &str, rev: u64, book: &V) -> Res {
    let (base, mut old) = store::read(pool, uid, Some(rev)).await?;
    if base["sha"] != book["sha"] {
        return Err("Source changed. Start a new alternative for the current snapshot.".into());
    }
    if old["volumes"].is_null() {
        old["volumes"] = base["volumes"].clone();
    }
    Ok(old)
}

pub async fn restore(pool: &PgPool, uid: &str, s: &mut V, book: &V, undo: bool) -> Res {
    let (from, to) = if undo {
        ("undo", "redo")
    } else {
        ("redo", "undo")
    };
    let rev = s[from]
        .as_array_mut()
        .and_then(Vec::pop)
        .and_then(|x| x.as_u64())
        .ok_or("No layout change available")?;
    let old = at(pool, uid, rev, book).await?;
    let current = s["revision"].clone();
    if !s[to].is_array() {
        s[to] = json!([]);
    }
    if let Some(list) = s[to].as_array_mut() {
        list.push(current);
        while list.len() > MAX_UNDO_DEPTH {
            list.remove(0);
        }
    }
    copy_layout(s, &old);
    Ok(json!({"restoredLayout": rev}))
}

pub fn patch(a: &V) -> V {
    let mut out = json!({});
    for k in ["changes", "settings", "templates", "orders", "volumes"] {
        if let Some(v) = a.get(k) {
            out[k] = v.clone();
        }
    }
    out
}

pub async fn open(
    pool: &PgPool,
    uid: &str,
    s: &V,
    book: &V,
    name: &str,
    require_current: bool,
) -> Res {
    let branch = &s["alternatives"][name];
    let rev = branch["base"].as_u64().ok_or("Unknown alternative")?;
    let mut base = at(pool, uid, rev, book).await?;
    if require_current && !same(&base, s) {
        return Err(
            "Active design changed. Compare a rebased alternative before accepting.".into(),
        );
    }
    for change in branch["steps"].as_array().ok_or("Missing edits")? {
        edition::apply(&mut base, &book["docs"], change)?;
    }
    let mut proposal = s.clone();
    copy_layout(&mut proposal, &base);
    Ok(proposal)
}
