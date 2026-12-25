use crate::{id, key, merge};
use serde_json::{Value as V, json};
use std::collections::HashSet;

pub fn apply(s: &mut V, docs: &V, a: &V) -> Result<(), String> {
    let prior = s.clone();
    for p in ["settings", "templates"] {
        if a[p].is_object() {
            merge(&mut s[p], &a[p]);
        }
    }
    if let Some(orders) = a.get("orders") {
        let volumes = orders.as_array().ok_or("Supply volume orders")?;
        let mut seen = HashSet::new();
        for vol in volumes {
            let list = vol.as_array().ok_or("Expected a document list")?;
            if list.is_empty() {
                return Err("Empty volume".into());
            }
            for k in list {
                let k = k.as_str().ok_or("Document ID required")?;
                if !seen.insert(k) || docs.get(k).is_none() {
                    return Err("Invalid or repeated document".into());
                }
            }
        }
        if seen.len() != docs.as_object().unwrap().len() {
            return Err("Include every document".into());
        }
        s["orders"] = orders.clone();
    }
    if let Some(labels) = a.get("volumes") {
        s["volumes"] = labels.clone();
    }
    if s["volumes"].as_array().is_none_or(|v| {
        v.len() != s["orders"].as_array().unwrap().len()
            || v.iter().any(|n| n.as_str().is_none_or(str::is_empty))
    }) {
        return Err("Name every volume".into());
    }
    for c in a["changes"].as_array().into_iter().flatten() {
        let d = key(c, "id")?;
        if docs.get(d).is_none() {
            return Err("Unknown document".into());
        }
        if s["design"][d]["locked"] == true && c["patch"]["locked"] != false {
            return Err("Unlock before editing".into());
        }
        if c["patch"].is_object() {
            if s["design"][d]["review"] == "Approved"
                && c["patch"].get("review").is_none()
                && c["patch"]
                    .as_object()
                    .unwrap()
                    .keys()
                    .any(|k| k != "locked")
            {
                s["design"][d]["review"] = json!("Draft");
            }
            merge(&mut s["design"][d], &c["patch"]);
        }
        if let Some(to) = c.get("before") {
            let orders = s["orders"].as_array_mut().unwrap();
            let from = orders
                .iter()
                .position(|l| l.as_array().unwrap().iter().any(|x| x == d))
                .ok_or("Unknown document")?;
            let dest = c["volume"].as_u64().map(|i| i as usize).unwrap_or(from);
            orders[from].as_array_mut().unwrap().retain(|x| x != d);
            let list = orders
                .get_mut(dest)
                .and_then(V::as_array_mut)
                .ok_or("Invalid volume")?;
            let pos = if to.is_null() {
                list.len()
            } else {
                list.iter()
                    .position(|x| x == to)
                    .ok_or("Invalid insertion point")?
            };
            list.insert(pos, json!(d));
            if orders[from].as_array().unwrap().is_empty() {
                return Err("Empty volume".into());
            }
        }
    }
    for list in s["orders"].as_array().unwrap() {
        for d in list.as_array().unwrap() {
            let k = d.as_str().unwrap();
            let at = &s["design"][k]["insertAfter"];
            if at.is_null() {
                continue;
            }
            let parent = key(at, "document")?;
            let flow = |doc_id: &str| {
                s["design"][doc_id]["structure"]
                    .as_str()
                    .or(docs[doc_id]["structure"].as_str())
                    == Some("flow")
            };
            if flow(k)
                || !flow(parent)
                || !list.as_array().unwrap().contains(&at["document"])
                || !docs[parent]["parts"]
                    .as_array()
                    .is_some_and(|parts| parts.iter().any(|p| p["id"] == at["part"]))
            {
                return Err("Insertion requires a passage in a flow in the same volume".into());
            }
        }
    }
    for (doc_id, d) in docs.as_object().unwrap() {
        let resolved = |state: &V| {
            let mut effective = json!({
                "w": 504, "h": 684, "margin": 49, "gutter": 0,
                "size": 11.8, "leading": 1.5, "bleed": 9
            });
            let design = &state["design"][doc_id];
            let group = d["group_id"].as_str().or(d["group"].as_str()).unwrap_or("");
            let volume = state["orders"]
                .as_array()
                .unwrap()
                .iter()
                .position(|l| l.as_array().unwrap().iter().any(|k| k == doc_id))
                .unwrap_or(0)
                .to_string();
            for item in [
                &state["settings"],
                &state["settings"]["volumeStyles"][&volume],
                &state["settings"]["sectionStyles"][group],
                &state["templates"][d["kind"].as_str().unwrap()],
                &state["templates"][design["template"].as_str().unwrap_or("")],
                design,
            ] {
                for (k, v) in item.as_object().into_iter().flatten() {
                    if !matches!(
                        k.as_str(),
                        "volumeStyles"
                            | "sectionStyles"
                            | "covers"
                            | "profiles"
                            | "stock"
                            | "profile"
                            | "cropMarks"
                            | "bleedEdges"
                            | "binding"
                            | "fontRights"
                            | "safe"
                            | "minRule"
                            | "illustrations"
                            | "signature"
                            | "index"
                            | "contents"
                            | "ppi"
                            | "inkLimit"
                            | "blackText"
                            | "synonyms"
                            | "paragraphStyles"
                    ) {
                        effective[k] = v.clone();
                    }
                }
            }
            // Only track paragraphStyles actually referenced by this document.
            let mut used_styles = serde_json::Map::new();
            let referenced = design["parts"]
                .as_object()
                .into_iter()
                .flatten()
                .filter_map(|(_, p)| p["style"].as_str())
                .chain(
                    d["parts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|p| p["style"].as_str()),
                );
            for style_name in referenced {
                if let Some(def) = state["settings"]["paragraphStyles"].get(style_name) {
                    used_styles.insert(style_name.to_string(), def.clone());
                }
            }
            if !used_styles.is_empty() {
                effective["usedParagraphStyles"] = V::Object(used_styles);
            }
            effective
        };
        let effective = resolved(s);
        let was_locked = prior["design"][doc_id]["locked"] == true;
        let approved = prior["design"][doc_id]["review"] == "Approved";
        if (was_locked || approved) && effective != resolved(&prior) {
            if was_locked && s["design"][doc_id]["locked"] == true {
                return Err(format!("Shared changes would modify locked work {doc_id}"));
            }
            if approved
                && s["design"][doc_id]["review"] == "Approved"
                && !a["changes"].as_array().is_some_and(|v| {
                    v.iter()
                        .any(|c| c["id"] == *doc_id && c["patch"]["review"] == "Approved")
                })
            {
                s["design"][doc_id]["review"] = json!("Draft");
            }
        }
        for frame in effective["placements"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(_, v)| v)
        {
            if let Some(path) = frame.get("contour")
                && path.as_array().is_none_or(|points| {
                    !(3..=512).contains(&points.len())
                        || points.iter().any(|p| {
                            p.as_array().is_none_or(|xy| {
                                xy.len() != 2
                                    || xy.iter().any(|v| {
                                        v.as_f64().is_none_or(|n| !(0.0..=1.0).contains(&n))
                                    })
                            })
                        })
                })
            {
                return Err("A frame contour requires normalized x,y point pairs".into());
            }
        }
        let num = |k: &str| effective[k].as_f64().unwrap_or(-1.);
        if !(230.0..=3000.).contains(&num("w"))
            || !(300.0..=3000.).contains(&num("h"))
            || num("margin") < 10.
            || num("gutter") < 0.
            || num("w") - 2. * num("margin") - num("gutter") <= 110.
            || num("h") - 2. * num("margin") < 100.
            || !(6.0..=42.).contains(&num("size"))
            || !(1.0..=4.).contains(&num("leading"))
            || num("size") * num("leading") >= num("h") / 3.
            || !(0.0..=100.).contains(&num("bleed"))
        {
            return Err(format!("Invalid geometry for {doc_id}"));
        }
    }
    for change in a["changes"].as_array().into_iter().flatten() {
        if change["patch"]["review"] == "Approved" {
            let k = key(change, "id")?;
            s["approvals"][k] = json!({
                "revision": s["revision"].as_u64().unwrap_or(0) + 1,
                "author": a["author"],
                "scope": "occurrence",
                "design": s["design"][k],
                "source": docs[k]["page_id"]
            });
        }
    }
    let config = &s["settings"];
    if config
        .get("signature")
        .is_some_and(|x| x.as_u64().is_none_or(|v| !(1..=128).contains(&v)))
    {
        return Err("Invalid signature".into());
    }
    Ok(())
}

pub fn reconcile(old: &V, new: &V, s: &mut V) -> V {
    let mut changes = vec![];
    let mut invalidated = vec![];
    let mut migrated = vec![];
    let mut issues = vec![];
    let mut split_issues = vec![];
    let mut report = |k: &str, reason: String| {
        issues.push(json!({"key": id(), "id": k, "reason": reason, "stamp": new["sha"]}));
    };
    let next = &new["docs"];
    for (k, doc) in old["docs"].as_object().unwrap() {
        if doc == &next[k] {
            continue;
        }
        changes.push(k.clone());
        if s["design"][k]["review"] == "Approved" {
            invalidated.push(k.clone());
        }
        let parts = next[k]["parts"].as_array().cloned().unwrap_or_default();
        let maps = next[k]["lineage"].as_array().cloned().unwrap_or_default();
        let exists = |pid: &V| parts.iter().any(|p| p["id"] == *pid);
        for thread in s["threads"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .filter(|t| t["id"] == *k)
        {
            let mut target = thread
                .get("currentTarget")
                .unwrap_or(&thread["target"])
                .clone();
            let mut missing = false;
            for field in ["part", "through"] {
                if !target[field].is_string() {
                    continue;
                }
                let pid = target[field].clone();
                let quote = target["quote"].as_str().unwrap_or("").trim().to_owned();
                let mut candidates = parts
                    .iter()
                    .filter(|p| {
                        p["id"] == pid
                            || maps.iter().any(|m| m["from"] == pid && m["to"] == p["id"])
                    })
                    .collect::<Vec<_>>();
                if !quote.is_empty() && field == "part" {
                    candidates.retain(|p| p["body"].as_str().unwrap_or("").contains(&quote));
                    if candidates.is_empty() {
                        candidates = parts
                            .iter()
                            .filter(|p| p["body"].as_str().unwrap_or("").contains(&quote))
                            .collect();
                    }
                }
                if candidates.len() != 1 {
                    missing = true;
                    continue;
                }
                if field == "part" && !quote.is_empty() {
                    let text = candidates[0]["body"].as_str().unwrap();
                    if text.matches(&quote).count() != 1 {
                        missing = true;
                        continue;
                    }
                    let offset = text.find(&quote).unwrap();
                    let start = text[..offset].encode_utf16().count();
                    target["start"] = json!(start);
                    target["end"] = json!(start + quote.encode_utf16().count());
                }
                target[field] = candidates[0]["id"].clone();
                if field == "part" {
                    target["part_id"] = target[field].clone();
                }
            }
            if target["note"].is_string() {
                missing |= !next[k]["notes"]
                    .as_array()
                    .is_some_and(|v| v.iter().any(|n| n["id"] == target["note"]));
            }
            if target["region"].is_array()
                && target["part"].is_null()
                && target["note"].is_null()
                && target["slot"].is_null()
            {
                missing = true;
            }
            thread["unresolved"] = if missing {
                json!("Check location against original proof")
            } else {
                V::Null
            };
            thread["currentTarget"] = target;
        }
        let mut split_merge_from: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();
        for mapping in &maps {
            let (Some(from), Some(to)) = (mapping["from"].as_str(), mapping["to"].as_str()) else {
                continue;
            };
            if !exists(&mapping["to"]) || from == to {
                continue;
            }
            let one = maps
                .iter()
                .filter(|m| m["from"] == from || m["to"] == to)
                .count()
                == 1;
            let original = doc["parts"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["id"] == from);
            let Some(original) = original else { continue };
            let same = parts
                .iter()
                .any(|p| p["id"] == to && p["body"] == original["body"]);
            if !one || !same {
                split_merge_from
                    .entry(from.to_string())
                    .or_default()
                    .push(to.to_string());
                continue;
            }
            let local = &mut s["design"][k];
            if local["parts"][to].is_null() && local["parts"][from].is_object() {
                let old_override = local["parts"]
                    .as_object_mut()
                    .unwrap()
                    .remove(from)
                    .unwrap();
                local["parts"][to] = old_override;
            }
            for kind in ["notes", "placements"] {
                for item in local[kind]
                    .as_object_mut()
                    .into_iter()
                    .flatten()
                    .map(|(_, v)| v)
                {
                    if item["anchorPart"] == from {
                        item["anchorPart"] = json!(to);
                    }
                }
            }
            migrated.push(json!({"id": k, "from": from, "to": to}));
        }
        for (_, proposal) in s["proposals"].as_object().into_iter().flatten() {
            if proposal["id"] == *k && !parts.iter().any(|p| p == &proposal["part"]) {
                report(k, "Concurrent copy-fit proposal requires comparison".into());
            }
        }
        if next.get(k).is_none() {
            report(
                k,
                "Removed from source. Previous design retained in history".into(),
            );
            continue;
        }
        if doc["page_id"] != next[k]["page_id"] {
            report(k, "Placement now references a different page".into());
        }
        for field in ["parts", "notes", "slots"] {
            for part in doc[field].as_array().unwrap() {
                let pid = part["id"].as_str().unwrap();
                let after = next[k][field]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|x| x["id"] == pid);
                if field == "parts" && migrated.iter().any(|m| m["id"] == *k && m["from"] == pid) {
                    continue;
                }
                if let Some(next_part) = after {
                    if field == "parts"
                        && next_part["body"] != part["body"]
                        && s["design"][k]["parts"][pid]["letters"].is_object()
                    {
                        report(k, format!("Review character adjustments on {pid}"));
                    }
                } else if field == "parts"
                    && let Some(cands) = split_merge_from.get(pid)
                {
                    let msg = format!("Passage {pid} split/merged or edited — confirm target");
                    split_issues.push(json!({
                        "key": id(),
                        "id": k,
                        "kind": "split_or_merge",
                        "from": pid,
                        "candidates": cands,
                        "reason": msg,
                        "message": msg,
                        "stamp": new["sha"]
                    }));
                } else {
                    report(k, format!("Removed {field} binding {pid}"));
                }
            }
        }
        s["design"][k]["review"] = json!("Draft");
        if next[k]["group"] != doc["group"] {
            report(k, "Source grouping changed. Check print position".into());
        }
    }
    let follow = s["orders"] == old["orders"] && s["volumes"] == old["volumes"];
    if follow {
        s["orders"] = new["orders"].clone();
        s["volumes"] = new["volumes"].clone();
    } else {
        for list in s["orders"].as_array_mut().unwrap() {
            list.as_array_mut()
                .unwrap()
                .retain(|x| next.get(x.as_str().unwrap()).is_some());
        }
    }
    for list in new["orders"].as_array().unwrap() {
        for item in list.as_array().unwrap() {
            let k = item.as_str().unwrap();
            if old["docs"].get(k).is_none() {
                changes.push(k.to_string());
                if !follow {
                    let orders = s["orders"].as_array_mut().unwrap();
                    let v = (next[k]["volume"].as_u64().unwrap() as usize).min(orders.len() - 1);
                    orders[v].as_array_mut().unwrap().push(item.clone());
                    report(k, "New document appended. Confirm position".into());
                }
            }
        }
    }
    for i in (0..s["orders"].as_array().unwrap().len()).rev() {
        if s["orders"][i].as_array().unwrap().is_empty() {
            s["orders"].as_array_mut().unwrap().remove(i);
            s["volumes"].as_array_mut().unwrap().remove(i);
            report(
                "",
                format!(
                    "Volume {} emptied on refresh. Check cover assignment.",
                    i + 1
                ),
            );
        }
    }
    for (doc_key, design) in s["design"].as_object_mut().unwrap() {
        if let Some(parent) = design["insertAfter"]["document"].as_str()
            && !next[parent]["parts"].as_array().is_some_and(|parts| {
                parts
                    .iter()
                    .any(|p| p["id"] == design["insertAfter"]["part"])
            })
        {
            report(
                doc_key,
                format!("Detached narrative anchor {}", design["insertAfter"]),
            );
            design["insertAfter"] = V::Null;
        }
    }
    issues.extend(split_issues);
    if !s["reconciliation"].is_array() {
        s["reconciliation"] = json!([]);
    }
    s["reconciliation"]
        .as_array_mut()
        .unwrap()
        .extend(issues.clone());
    json!({
        "changed": changes,
        "invalidated": invalidated,
        "migrations": migrated,
        "findings": issues,
        "source": new["sha"]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::normalize_package;

    fn sample_book(part_id: &str, body: &str, lineage: Option<V>) -> V {
        let mut doc = json!({
            "title": "Chapter",
            "parts": [{"id": part_id, "body": body}]
        });
        if let Some(l) = lineage {
            doc["lineage"] = l;
        }
        normalize_package(json!({
            "title": "Book",
            "sha": format!("sha-{part_id}"),
            "orders": [["d1"]],
            "docs": {"d1": doc}
        }))
        .unwrap()
    }

    #[test]
    fn apply_enforces_locked_work_against_shared_changes() {
        let book = sample_book("p1", "Hello", None);
        let mut state = json!({
            "revision": 0,
            "design": {"d1": {"locked": true}},
            "threads": [],
            "templates": {},
            "settings": {},
            "orders": [["d1"]],
            "volumes": ["Volume 1"],
            "history": [],
            "proposals": {}
        });
        let err = apply(
            &mut state,
            &book["docs"],
            &json!({"settings": {"volumeStyles": {"0": {"size": 16}}}}),
        )
        .unwrap_err();
        assert!(err.contains("locked"));
    }

    #[test]
    fn reconcile_migrates_exact_lineage_and_thread_target() {
        let old = sample_book("p1", "Hello world", None);
        let new = sample_book(
            "p2",
            "Hello world",
            Some(json!([{"from": "p1", "to": "p2"}])),
        );
        let mut state = json!({
            "revision": 1,
            "design": {"d1": {"parts": {"p1": {"tracking": 1.2}}}},
            "threads": [{"finding": "f1", "id": "d1", "target": {"part": "p1", "quote": "Hello"}, "status": "open", "replies": []}],
            "templates": {},
            "settings": {},
            "orders": [["d1"]],
            "volumes": ["Volume 1"],
            "history": [],
            "proposals": {}
        });
        let receipt = reconcile(&old, &new, &mut state);
        assert_eq!(receipt["migrations"][0]["to"], json!("p2"));
        assert_eq!(state["design"]["d1"]["parts"]["p2"]["tracking"], json!(1.2));
        assert_eq!(state["threads"][0]["currentTarget"]["part"], json!("p2"));
    }
}
