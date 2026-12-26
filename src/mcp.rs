use serde_json::{Value as V, json};

fn prop(name: &str) -> V {
    match name {
        "publication" => json!({"type": "string", "description": "Publication UUID from studio"}),
        "package" => json!({"type": "object", "description": "Versioned manuscript package"}),
        "edition" => json!({"type": "string", "description": "Upstream Yarnomancy edition ID"}),
        "volume" => {
            json!({"type": "integer", "minimum": 0, "description": "Zero-based volume index"})
        }
        "expected" => {
            json!({"type": "integer", "minimum": 0, "description": "Expected layout revision"})
        }
        "revision" => {
            json!({"type": "integer", "minimum": 0, "description": "Historical layout revision"})
        }
        "page" => json!({"type": "integer", "minimum": 0, "description": "Zero-based page index"}),
        "preview" => json!({"type": "boolean", "description": "Preview without committing"}),
        "openExisting" => {
            json!({"type": "boolean", "description": "Reuse an existing Presswright publication linked to this Yarnomancy edition"})
        }
        "isolated" => {
            json!({"type": "boolean", "description": "Render only the target work isolated from neighbors"})
        }
        "change" => json!({"description": "Optional change summary or structured change payload"}),
        "settings" => json!({"type": "object", "description": "Edition settings patch"}),
        "templates" => json!({"type": "object", "description": "Named templates patch"}),
        "target" => {
            json!({"type": "object", "description": "Selection target (part, through, slot, note, region, quote, page)"})
        }
        "patch" => {
            json!({"type": "object", "description": "Partial design/style/container/note override"})
        }
        "orders" => {
            json!({"type": "array", "items": {"type": "array", "items": {"type": "string"}}, "description": "Complete per-volume document orders"})
        }
        "volumes" => {
            json!({"type": "array", "items": {"type": "string"}, "description": "Volume display titles"})
        }
        "changes" => {
            json!({"type": "array", "items": {"type": "object"}, "description": "Atomic {id, patch} or {id, before, volume} edits"})
        }
        "ids" => {
            json!({"type": "array", "items": {"type": "string"}, "description": "Occurrence or job IDs"})
        }
        "assets" => {
            json!({"type": "array", "items": {"type": "string"}, "description": "Candidate asset or template names"})
        }
        "before" => {
            json!({"type": ["string", "null"], "description": "Destination occurrence ID or null for end"})
        }
        "status" => json!({"type": "string", "enum": ["open", "ready", "resolved", "rejected"]}),
        "format" => {
            json!({"type": "string", "enum": ["pdf", "x4", "x1a", "idml", "handoff", "archive"]})
        }
        "component" => json!({"type": "string", "enum": ["interior", "cover", "mask", "endpaper"]}),
        "action" => json!({"type": "string", "description": "Operation mode"}),
        _ => json!({"type": "string"}),
    }
}

fn tool(name: &str, desc: &str, required: &[&str], optional: &[&str]) -> V {
    let mut properties = serde_json::Map::new();
    for field in required.iter().chain(optional.iter()) {
        properties.insert((*field).to_string(), prop(field));
    }
    json!({
        "name": name,
        "description": desc,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": false
        }
    })
}

pub fn catalog() -> V {
    json!([
        tool(
            "studio",
            "List publications, or inspect one publication's revision, volumes, counts, settings and proposals.",
            &[],
            &["publication"]
        ),
        tool(
            "list_yarnomancy_editions",
            "List manuscripts and editions directly from Yarnomancy's shared data layer, including linked Presswright publications and update status.",
            &[],
            &[]
        ),
        tool(
            "create_publication",
            "Create a new edition from a versioned manuscript package or configured Yarnomancy edition.",
            &[],
            &["package", "edition", "openExisting"]
        ),
        tool(
            "delete_publication",
            "Permanently delete a Presswright publication and its Presswright-owned proofs, jobs, and uploads. Does not modify Yarnomancy's manuscript or shared artwork.",
            &["publication"],
            &[]
        ),
        tool(
            "read_edition",
            "Read active orders, templates, overrides, review threads and production settings.",
            &["publication"],
            &["alternative"]
        ),
        tool(
            "list_documents",
            "Read ordered work summaries. Optionally filter by volume or title query.",
            &["publication"],
            &["volume", "query", "alternative"]
        ),
        tool(
            "read_document",
            "Read a work's source passages, notes, slots, local design and inherited settings.",
            &["publication", "id"],
            &["revision", "alternative"]
        ),
        tool(
            "read_assignment",
            "Inspect a work, its neighbors, unclosed review threads, reconciliation findings and current revision.",
            &["publication", "id"],
            &[]
        ),
        tool(
            "read_history",
            "Read recent layout commits and labels.",
            &["publication"],
            &[]
        ),
        tool(
            "list_assets",
            "List uploaded artwork, proxy and font assets in a publication.",
            &["publication"],
            &[]
        ),
        tool(
            "inspect_asset",
            "Inspect one artwork asset's natural dimensions, placements, effective PPI, candidates, renditions and diagnostics.",
            &["publication", "asset"],
            &["alternative"]
        ),
        tool(
            "read_review_findings",
            "Read review threads across accessible publications. Filter by publication, volume, id, finding, round or status.",
            &[],
            &["publication", "volume", "id", "finding", "round", "status"]
        ),
        tool(
            "comment_on_layout",
            "Post a new review finding on an edition or work, capturing a rendered original proof when targeting a work.",
            &["publication", "body"],
            &["id", "target", "round", "author", "operationKey"]
        ),
        tool(
            "reply_to_finding",
            "Reply to a review thread using its latest token and set status (open, ready, resolved or rejected).",
            &["publication", "finding", "last", "body", "status"],
            &["proof", "change", "author", "operationKey"]
        ),
        tool(
            "read_layout",
            "Return resolved page commands, folios, owners, effective style and inheritance sources.",
            &["publication", "id"],
            &["page", "revision", "alternative"]
        ),
        tool(
            "render_spread",
            "Render facing physical pages (or isolated single work) to PNG and store a proof URL.",
            &["publication", "id"],
            &[
                "page",
                "target",
                "revision",
                "alternative",
                "isolated",
                "component"
            ]
        ),
        tool(
            "render_contact_sheet",
            "Render up to 16 document openers on a contact sheet.",
            &["publication", "ids"],
            &["revision", "alternative"]
        ),
        tool(
            "audition_art",
            "Render up to 12 candidate assets inside the same frame slot.",
            &["publication", "id", "assets"],
            &["slot", "alternative"]
        ),
        tool(
            "preflight",
            "Inspect layout diagnostics, binding coverage, PPI, font permissions and unresolved findings.",
            &["publication"],
            &[
                "id",
                "ids",
                "volume",
                "component",
                "revision",
                "alternative"
            ]
        ),
        tool(
            "inspect_typography",
            "Inspect loaded font inventory, hashes, embedding flags, OpenType tags, axes and shaped glyph run.",
            &["publication", "id"],
            &["part", "body", "alternative"]
        ),
        tool(
            "inspect_bindings",
            "Find unmatched or ambiguous image and note anchors with suggested source passage IDs.",
            &["publication"],
            &["id", "ids", "volume", "alternative"]
        ),
        tool(
            "rank_templates",
            "Compose and score named template candidates in context.",
            &["publication", "id", "assets"],
            &[]
        ),
        tool(
            "apply_change_set",
            "Commit atomic layout overrides, moves, settings or templates against expected revision.",
            &["publication", "expected"],
            &[
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes",
                "ids",
                "label",
                "preview",
                "author",
                "operationKey"
            ]
        ),
        tool(
            "preview_change_set",
            "Render proposed changes on a focus work without committing.",
            &["publication", "expected", "id"],
            &[
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes",
                "ids",
                "page",
                "target"
            ]
        ),
        tool(
            "compare_composition",
            "Render before and after proofs with volume page delta and changed regions without committing.",
            &["publication", "expected", "id"],
            &[
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes",
                "ids",
                "page",
                "target"
            ]
        ),
        tool(
            "configure_edition",
            "Merge edition-wide settings against expected revision.",
            &["publication", "expected", "settings"],
            &["label", "preview", "author", "operationKey"]
        ),
        tool(
            "define_template",
            "Merge named templates against expected revision.",
            &["publication", "expected", "templates"],
            &["label", "preview", "author", "operationKey"]
        ),
        tool(
            "define_style",
            "Save a named paragraph style.",
            &["publication", "expected", "label", "patch"],
            &["preview", "author", "operationKey"]
        ),
        tool(
            "apply_template",
            "Assign a named template to a work.",
            &["publication", "expected", "id", "label"],
            &["preview", "author", "operationKey"]
        ),
        tool(
            "place_note",
            "Update placement or presentation overrides for a historian note.",
            &["publication", "expected", "id", "note", "patch"],
            &["label", "preview", "author", "operationKey"]
        ),
        tool(
            "select_artwork",
            "Select an asset for a work's slot (default lead).",
            &["publication", "expected", "id", "asset"],
            &["slot", "label", "preview", "author", "operationKey"]
        ),
        tool(
            "move_occurrence",
            "Move a work before another work (or null for end) and optional destination volume.",
            &["publication", "expected", "id"],
            &[
                "before",
                "volume",
                "label",
                "preview",
                "author",
                "operationKey"
            ]
        ),
        tool(
            "edit_container",
            "Patch a nested container layer by ID.",
            &["publication", "expected", "id", "layer", "patch"],
            &["label", "preview", "author", "operationKey"]
        ),
        tool(
            "restore_document",
            "Restore one work's local design from a saved checkpoint revision.",
            &["publication", "expected", "id", "revision"],
            &["label", "author", "operationKey"]
        ),
        tool(
            "create_alternative",
            "Branch the print design at expected revision with optional initial edits.",
            &["publication", "expected", "label"],
            &[
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes",
                "author",
                "operationKey"
            ]
        ),
        tool(
            "edit_alternative",
            "Append an atomic layout edit to an existing alternative.",
            &["publication", "expected", "alternative"],
            &[
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes",
                "label",
                "author",
                "operationKey"
            ]
        ),
        tool(
            "rebase_alternative",
            "Replay an alternative onto the current layout revision.",
            &["publication", "expected", "alternative"],
            &["author", "operationKey"]
        ),
        tool(
            "accept_alternative",
            "Commit an alternative onto the active edition as one undoable step.",
            &["publication", "expected", "alternative"],
            &["label", "author", "operationKey"]
        ),
        tool(
            "discard_alternative",
            "Close an alternative without applying it.",
            &["publication", "expected", "alternative"],
            &["author", "operationKey"]
        ),
        tool(
            "list_alternatives",
            "List saved print design alternatives.",
            &["publication"],
            &[]
        ),
        tool(
            "layout_impact",
            "Compare physical pagination, layout, running matter and diagnostics for an alternative or change set.",
            &["publication", "expected"],
            &[
                "alternative",
                "volume",
                "changes",
                "settings",
                "templates",
                "orders",
                "volumes"
            ]
        ),
        tool(
            "undo_layout",
            "Undo the last layout commit without rewinding discussion or source.",
            &["publication", "expected"],
            &["author", "operationKey"]
        ),
        tool(
            "redo_layout",
            "Reapply the most recently undone layout commit.",
            &["publication", "expected"],
            &["author", "operationKey"]
        ),
        tool(
            "preview_copyfit",
            "Render a proposed passage wording across every matching occurrence without saving.",
            &["publication", "id", "part", "body"],
            &["page"]
        ),
        tool(
            "stage_copyfit",
            "Stage a wording proposal against a source passage without modifying prose.",
            &["publication", "expected", "id", "part", "body"],
            &["author", "operationKey"]
        ),
        tool(
            "discard_copyfit",
            "Withdraw a staged copy-fit proposal.",
            &["publication", "expected", "proposal"],
            &["author", "operationKey"]
        ),
        tool(
            "propose_source",
            "Record or withdraw a pending upstream note, artwork or sequence request without mutating source.",
            &["publication", "expected", "action"],
            &["id", "body", "proposal", "target", "author", "operationKey"]
        ),
        tool(
            "sync_manuscript",
            "Pull latest Yarnomancy snapshot, push an approved copy-fit proposal, or rebind to a working Yarnomancy edition.",
            &["publication", "expected", "action"],
            &[
                "proposal",
                "edition",
                "preview",
                "stamp",
                "author",
                "operationKey"
            ]
        ),
        tool(
            "refresh_package",
            "Preview or apply an updated versioned manuscript package.",
            &["publication", "expected", "package"],
            &["preview", "stamp", "author", "operationKey"]
        ),
        tool(
            "resolve_binding",
            "Acknowledge one reconciliation finding after inspection, optionally migrating overrides to a confirmed split/merge target passage.",
            &["publication", "expected", "binding"],
            &["part", "author", "operationKey"]
        ),
        tool(
            "register_font",
            "Register an uploaded TTF or OTF asset on the edition.",
            &["publication", "expected", "asset"],
            &["author", "operationKey"]
        ),
        tool(
            "fetch_art",
            "Fetch one referenced artwork asset from configured Yarnomancy storage.",
            &["publication", "asset"],
            &[]
        ),
        tool(
            "export_edition",
            "Synchronously export a work, set of works or volume to pdf, x4, x1a, idml, handoff or archive.",
            &["publication", "format"],
            &["id", "ids", "volume", "component", "revision"]
        ),
        tool(
            "queue_export",
            "Dispatch a revision-pinned asynchronous production export job.",
            &["publication", "expected", "format"],
            &["id", "ids", "volume", "component", "operationKey"]
        ),
        tool(
            "read_jobs",
            "List recent production export jobs and download receipts.",
            &["publication"],
            &[]
        ),
        tool(
            "inspect_output",
            "Rasterize a completed PDF job page in color, gray, proof or separations mode.",
            &["publication", "job"],
            &["page", "action"]
        ),
        tool(
            "freeze_release",
            "Record supplier confirmation and validation evidence for completed whole-volume PDF/X jobs.",
            &["publication", "expected", "ids", "label", "body"],
            &["author", "operationKey"]
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_has_scoped_schema() {
        let tools = catalog();
        let list = tools.as_array().expect("tool array");
        assert!(list.len() >= 55);
        let studio = list.iter().find(|t| t["name"] == "studio").unwrap();
        let studio_props = studio["inputSchema"]["properties"].as_object().unwrap();
        assert_eq!(studio_props.len(), 1);
        assert!(studio_props.contains_key("publication"));
        let inspect = list.iter().find(|t| t["name"] == "inspect_asset").unwrap();
        assert!(inspect["inputSchema"]["properties"]["asset"].is_object());
        let edit_alt = list
            .iter()
            .find(|t| t["name"] == "edit_alternative")
            .unwrap();
        assert!(edit_alt["inputSchema"]["properties"]["label"].is_object());
        let render = list.iter().find(|t| t["name"] == "render_spread").unwrap();
        assert!(render["inputSchema"]["properties"]["isolated"].is_object());
        assert_eq!(
            render["inputSchema"]["properties"]["component"]["enum"],
            json!(["interior", "cover", "mask", "endpaper"])
        );
    }
}
