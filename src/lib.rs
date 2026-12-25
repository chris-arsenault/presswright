pub mod edition;
pub mod mcp;
pub mod yarnomancy;

use serde_json::{Value as V, json};
use uuid::Uuid;

pub type Res = Result<V, String>;

pub fn id() -> String {
    Uuid::new_v4().to_string()
}

pub fn key<'a>(v: &'a V, k: &str) -> Result<&'a str, String> {
    v[k].as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("Missing {k}"))
}

pub fn merge(v: &mut V, p: &V) {
    if let Some(m) = p.as_object() {
        if !v.is_object() {
            *v = json!({});
        }
        for (k, x) in m {
            if x.is_null() {
                if let Some(obj) = v.as_object_mut() {
                    obj.remove(k);
                }
            } else {
                merge(&mut v[k], x);
            }
        }
    } else {
        *v = p.clone();
    }
}

pub fn valid_name(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 240
        && !k.starts_with('.')
        && k.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-: ".contains(&b))
}

pub fn normalize_package(mut b: V) -> Res {
    use std::collections::HashSet;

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
        );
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
            let doc_id = item.as_str().ok_or("Document IDs must be strings")?;
            if doc_id.is_empty() || !seen.insert(doc_id) {
                return Err("Each occurrence needs a unique ID".into());
            }
            let volume_title = b["volumes"][i].clone();
            let doc = &mut b["docs"][doc_id];
            key(doc, "title")?;
            doc["id"] = json!(doc_id);
            doc["volume"] = json!(i);
            doc["volumeTitle"] = volume_title;
            doc["runningTitle"] = running_title.clone();
            if doc["kind"].is_null() {
                doc["kind"] = json!("prose");
            }
            key(doc, "kind")?;
            if doc["group"].is_null() {
                doc["group"] = json!("");
            }
            let mut parts = HashSet::new();
            for p in doc["parts"].as_array().ok_or("Missing parts")? {
                if !parts.insert(key(p, "id")?) || !p["body"].is_string() {
                    return Err("Check passage IDs and bodies".into());
                }
            }
            for field in ["art", "notes", "slots"] {
                if doc[field].is_null() {
                    doc[field] = json!([]);
                }
                if !doc[field].is_array() {
                    return Err(format!("Invalid {field}"));
                }
            }
            for kind in ["slots", "notes"] {
                let mut keys = HashSet::new();
                for obj in doc[kind].as_array().unwrap() {
                    if !keys.insert(key(obj, "id")?) {
                        return Err(format!("Duplicate {kind} ID in {doc_id}"));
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
        b["images"] = json!({});
    }
    Ok(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_valid_package_populates_defaults() {
        let pkg = json!({
            "title": "Test Book",
            "sha": "abc123",
            "orders": [["d1"]],
            "docs": {
                "d1": {
                    "title": "Chapter 1",
                    "parts": [{"id": "p1", "body": "Hello world."}]
                }
            }
        });
        let out = normalize_package(pkg).expect("valid package");
        assert_eq!(out["volumes"], json!(["Volume 1"]));
        assert_eq!(out["docs"]["d1"]["kind"], json!("prose"));
        assert_eq!(out["docs"]["d1"]["volume"], json!(0));
        assert_eq!(out["docs"]["d1"]["notes"], json!([]));
    }

    #[test]
    fn normalize_rejects_unassigned_doc() {
        let pkg = json!({
            "title": "Test Book",
            "sha": "abc123",
            "orders": [["d1"]],
            "docs": {
                "d1": {"title": "A", "parts": [{"id": "p1", "body": "x"}]},
                "d2": {"title": "B", "parts": [{"id": "p2", "body": "y"}]}
            }
        });
        assert!(normalize_package(pkg).is_err());
    }

    #[test]
    fn merge_removes_null_keys() {
        let mut target = json!({"a": 1, "b": {"c": 2, "d": 3}});
        merge(&mut target, &json!({"b": {"c": null, "e": 4}}));
        assert_eq!(target, json!({"a": 1, "b": {"d": 3, "e": 4}}));
    }
}
