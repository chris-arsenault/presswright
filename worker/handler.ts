import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { executeWorkerOp } from "./run";

const resourceDir = fs.existsSync(path.join(process.cwd(), "public"))
  ? process.cwd()
  : path.dirname(new URL(import.meta.url).pathname);

let pool: Pool | null = null;
let yarnPool: Pool | null | undefined = undefined;
const bucket = process.env.ASSET_BUCKET || "";
const yarnBucket = process.env.YARN_ASSET_BUCKET || "";
const s3 = bucket || yarnBucket ? new S3Client({}) : null;

function getPool(): Pool {
  if (!pool) {
    if (process.env.DATABASE_URL) {
      pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    } else {
      const caPath = path.join(resourceDir, "certs", "rds-global-bundle.pem");
      pool = new Pool({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || "5432"),
        database: process.env.DB_NAME,
        user: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
        max: 2,
        ssl: {
          ca: fs.readFileSync(caPath, "utf8"),
          rejectUnauthorized: true,
        },
      });
    }
  }
  return pool;
}

function getYarnPool(): Pool | null {
  if (yarnPool !== undefined) return yarnPool;
  if (process.env.YARN_DATABASE_URL) {
    yarnPool = new Pool({ connectionString: process.env.YARN_DATABASE_URL, max: 3 });
    return yarnPool;
  }
  if (process.env.YARN_DB_NAME) {
    const caPath = path.join(resourceDir, "certs", "rds-global-bundle.pem");
    const isLambda = Boolean(process.env.AWS_LAMBDA_RUNTIME_API);
    yarnPool = new Pool({
      host: process.env.YARN_DB_HOST || process.env.DB_HOST,
      port: Number(process.env.YARN_DB_PORT || process.env.DB_PORT || "5432"),
      database: process.env.YARN_DB_NAME,
      user: process.env.YARN_DB_USERNAME,
      password: process.env.YARN_DB_PASSWORD,
      max: 2,
      ...(isLambda
        ? {
            ssl: {
              ca: fs.readFileSync(caPath, "utf8"),
              rejectUnauthorized: true,
            },
          }
        : {}),
    });
    return yarnPool;
  }
  yarnPool = null;
  return null;
}

function validName(k: string): boolean {
  return (
    k.length > 0 &&
    k.length <= 240 &&
    !k.startsWith(".") &&
    /^[A-Za-z0-9_.\-: ]+$/.test(k)
  );
}

async function readStream(body: any): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function readObject(bytes: Buffer, objectKey: string | null): Promise<Buffer> {
  if (!objectKey) return bytes;
  if (!s3) throw Error("ASSET_BUCKET required for object read");
  const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
  const data = await readStream(resp.Body);
  const hex = createHash("sha256").update(data).digest("hex");
  if (!objectKey.endsWith("/" + hex)) {
    throw Error("Stored object hash mismatch");
  }
  return data;
}

async function storeProof(uid: string, rev: number, filename: string, data: Buffer) {
  let bytes: Buffer = data;
  let objectKey: string | null = null;
  if (s3) {
    const hash = createHash("sha256").update(data).digest();
    objectKey = `presswright/${uid}/proofs/${hash.toString("hex")}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: data,
        ContentLength: data.length,
        ChecksumSHA256: hash.toString("base64"),
      }),
    );
    bytes = Buffer.alloc(0);
  }
  await getPool().query(
    "INSERT INTO pw_proofs(filename, publication, rev, bytes, object_key) VALUES($1, $2, $3, $4, $5)",
    [filename, uid, rev, bytes, objectKey],
  );
}

async function readRevision(uid: string, rev?: number | null) {
  const res =
    rev != null
      ? await getPool().query(
          "SELECT b.manuscript, r.state FROM pw_revisions r " +
            "JOIN pw_sources b ON (r.publication, r.stamp) = (b.publication, b.stamp) " +
            "WHERE r.publication = $1 AND r.rev = $2",
          [uid, rev],
        )
      : await getPool().query(
          "SELECT b.manuscript, p.state FROM pw_publications p " +
            "JOIN pw_sources b ON (p.id, p.stamp) = (b.publication, b.stamp) " +
            "WHERE p.id = $1 AND p.state IS NOT NULL",
          [uid],
        );
  if (!res.rows.length) throw Error("Publication or revision unavailable");
  const book = res.rows[0].manuscript;
  const state = res.rows[0].state;
  const threadsRes = await getPool().query(
    "SELECT finding, doc_id, status, round, target, current_target, original_proof, " +
      "at_rev, last_reply, unresolved, replies " +
      "FROM pw_threads WHERE publication = $1 ORDER BY created_at DESC",
    [uid],
  );
  state.threads = threadsRes.rows.map((r: any) => ({
    finding: r.finding,
    id: r.doc_id,
    status: r.status,
    round: r.round,
    target: r.target,
    ...(r.current_target ? { currentTarget: r.current_target } : {}),
    originalProof: r.original_proof,
    at: Number(r.at_rev),
    last: r.last_reply,
    ...(r.unresolved ? { unresolved: r.unresolved } : {}),
    replies: r.replies,
  }));
  if (!state.volumes) state.volumes = book.volumes;
  return { book, state };
}

async function fetchAssets(
  uid: string,
  dir: string,
  keys: string[],
  variant: "art" | "proxy" | "font",
) {
  const found = new Set<string>();
  for (let i = 0; i < keys.length; i += 4) {
    const batch = keys.slice(i, i + 4);
    const res = await getPool().query(
      "SELECT DISTINCT ON(asset) asset, variant, bytes, object_key FROM pw_assets " +
        "WHERE publication = $1 AND asset = ANY($2) AND (variant = 'font') = ($3 = 'font') " +
        "ORDER BY asset, (variant = $3) DESC",
      [uid, batch, variant],
    );
    for (const row of res.rows) {
      if (!validName(row.asset)) continue;
      const data = await readObject(row.bytes, row.object_key);
      fs.writeFileSync(path.join(dir, row.variant, row.asset), data);
      found.add(row.asset);
    }
  }
  if (variant === "font") return;
  const missing = keys.filter((k) => validName(k) && !found.has(k));
  const yp = missing.length ? getYarnPool() : null;
  if (!yp) return;
  for (let i = 0; i < missing.length; i += 8) {
    const batch = missing.slice(i, i + 8);
    const res = await yp.query(
      "SELECT id, bytes, coalesce(key, id) AS obj_key FROM asset WHERE id = ANY($1)",
      [batch],
    );
    for (const row of res.rows) {
      if (!validName(row.id)) continue;
      let data: Buffer | null = null;
      if (row.bytes && row.bytes.length > 0) {
        data = Buffer.from(row.bytes);
      } else if (s3 && yarnBucket && row.obj_key) {
        const resp = await s3.send(
          new GetObjectCommand({ Bucket: yarnBucket, Key: row.obj_key }),
        );
        data = await readStream(resp.Body);
      }
      if (data) {
        fs.writeFileSync(path.join(dir, variant, row.id), data);
      }
    }
  }
}

async function inspectOutput(uid: string, args: any) {
  const jobId = args.job;
  if (!jobId) throw Error("Missing job");
  const row = await getPool().query(
    "SELECT result->>'url' AS url, rev, request FROM pw_jobs WHERE publication = $1 AND id = $2 AND status = 'complete'",
    [uid, jobId],
  );
  if (!row.rows.length) throw Error("Unknown output");
  const outUrl: string = row.rows[0].url || "";
  const rev: number = Number(row.rows[0].rev);
  const jobReq: any = row.rows[0].request || {};
  if (!outUrl.endsWith(".pdf")) throw Error("Select a PDF job");
  const filename = outUrl.replace(/^\/proofs\//, "");
  const proofRow = await getPool().query(
    "SELECT bytes, object_key FROM pw_proofs WHERE publication = $1 AND filename = $2",
    [uid, filename],
  );
  if (!proofRow.rows.length) throw Error("Output file missing");
  const pdfBytes = await readObject(proofRow.rows[0].bytes, proofRow.rows[0].object_key);
  const pageIdx = Math.min(999999, Math.max(0, Number(args.page || 0)));
  const page = pageIdx + 1;
  const mode = args.action || "color";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-inspect-"));
  try {
    const inputPath = path.join(tmp, "input.pdf");
    fs.writeFileSync(inputPath, pdfBytes);
    const sep = mode === "separations";
    const gsArgs = [
      "-dSAFER",
      "-dBATCH",
      "-dNOPAUSE",
      "-q",
      "-r120",
      "-dUseTrimBox",
      `-dFirstPage=${page}`,
      `-dLastPage=${page}`,
    ];
    if (mode === "proof") {
      const profile =
        process.env.PRESS_ICC || "/usr/share/color/icc/ghostscript/default_cmyk.icc";
      if (fs.existsSync(profile)) {
        gsArgs.push(`-sProofProfile=${profile}`);
      }
    }
    gsArgs.push(
      sep ? "-sDEVICE=tiffsep" : mode === "gray" ? "-sDEVICE=pnggray" : "-sDEVICE=png16m",
      sep ? "-sOutputFile=out.tif" : "-sOutputFile=out.png",
      inputPath,
    );
    let gsOk = false;
    try {
      execFileSync(process.env.PRESS_GS || "gs", gsArgs, { cwd: tmp });
      gsOk = true;
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
    }
    if (gsOk) {
      const files: Array<{ name: string; url: string }> = [];
      const images: string[] = [];
      for (const name of fs.readdirSync(tmp).sort()) {
        if (!name.startsWith("out")) continue;
        const buf = fs.readFileSync(path.join(tmp, name));
        const outFile = `${randomUUID()}.${sep ? "tif" : "png"}`;
        await storeProof(uid, rev, outFile, buf);
        files.push({ name, url: "/proofs/" + outFile });
        if (!sep) images.push(buf.toString("base64"));
      }
      if (!files.length) throw Error("No such PDF page");
      return {
        files,
        page,
        revision: rev,
        ...(images.length ? { png: images[0], images } : {}),
      };
    }

    // Native serverless fallback when system gs is not installed: rasterize the pinned revision directly.
    const { book, state } = await readRevision(uid, rev);
    for (const variant of ["art", "proxy", "font"]) {
      fs.mkdirSync(path.join(tmp, variant));
    }
    const vol = Number(jobReq.volume ?? 0);
    const rendered = await executeWorkerOp({
      root: tmp,
      op: "render_spread",
      args: {
        volume: vol,
        volumePage: pageIdx,
        component: jobReq.component,
        action: mode,
        revision: rev,
        ...(jobReq.id ? { id: jobReq.id } : {}),
        ...(jobReq.ids ? { ids: jobReq.ids } : {}),
      },
      book,
      state,
      resourceDir,
      fetchAssets: (keys, variant) => fetchAssets(uid, tmp, keys, variant),
    });
    if (Array.isArray(rendered.plates) && rendered.plates.length) {
      const files: Array<{ name: string; url: string }> = [];
      const images: string[] = [];
      for (const plate of rendered.plates) {
        const outFile = `${randomUUID()}.png`;
        const pngBuf = Buffer.from(plate.png, "base64");
        await storeProof(uid, rev, outFile, pngBuf);
        files.push({ name: plate.name, url: "/proofs/" + outFile });
        images.push(plate.png);
      }
      return {
        files,
        page,
        revision: rev,
        png: images[0],
        images,
        nativeFallback: true,
      };
    }
    const outFile = `${randomUUID()}.png`;
    const pngBuf = Buffer.from(rendered.png, "base64");
    await storeProof(uid, rev, outFile, pngBuf);
    return {
      files: [{ name: "out.png", url: "/proofs/" + outFile }],
      page,
      revision: rev,
      png: rendered.png,
      images: [rendered.png],
      nativeFallback: true,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function runSync(event: any) {
  if (event.transferKey) {
    if (!s3) throw Error("ASSET_BUCKET required for transfer");
    const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: event.transferKey }));
    event = JSON.parse((await readStream(resp.Body)).toString("utf8"));
  }
  const uid: string = event.publication;
  const op: string = event.op;
  const args: any = event.args || {};

  if (op === "inspect_output") {
    return inspectOutput(uid, args);
  }

  let book = event.book;
  let state = event.state;
  if (!book || !state) {
    const loaded = await readRevision(uid, args.revision ?? null);
    book = book || loaded.book;
    state = state || loaded.state;
  }
  if (!state.volumes) state.volumes = book.volumes;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-work-"));
  try {
    for (const variant of ["art", "proxy", "font"]) {
      fs.mkdirSync(path.join(tmp, variant));
    }
    const output = await executeWorkerOp({
      root: tmp,
      op,
      args,
      book,
      state,
      resourceDir,
      fetchAssets: (keys, variant) => fetchAssets(uid, tmp, keys, variant),
    });
    if (typeof output.url === "string" && output.url.startsWith("/proofs/")) {
      const file = output.url.slice("/proofs/".length);
      if (!validName(file)) throw Error("Invalid output path");
      const data = fs.readFileSync(path.join(tmp, file));
      await storeProof(uid, Number(state.revision), file, data);
    }
    output.publication = uid;
    if (process.env.AWS_LAMBDA_RUNTIME_API && s3) {
      const encoded = Buffer.from(JSON.stringify(output), "utf8");
      if (encoded.length > 3_500_000) {
        const key = `staging/worker/${randomUUID()}.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            ContentType: "application/json",
            Body: encoded,
          }),
        );
        return { transferKey: key };
      }
    }
    return output;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function runJob(event: any) {
  const { job, publication: uid, revision: rev, request } = event;
  const claimed = await getPool().query(
    "UPDATE pw_jobs SET status = 'running', started_at = now() " +
      "WHERE id = $1 AND status = 'queued' RETURNING id",
    [job],
  );
  if (!claimed.rows.length) {
    return { skipped: true, job };
  }
  try {
    const output = await runSync({
      mode: "sync",
      publication: uid,
      op: "export_edition",
      args: { ...request, revision: rev },
    });
    if (output.transferKey && s3) {
      const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: output.transferKey }));
      const full = JSON.parse((await readStream(resp.Body)).toString("utf8"));
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: output.transferKey })).catch(() => {});
      await getPool().query(
        "UPDATE pw_jobs SET status = 'complete', result = $2, finished_at = now() WHERE id = $1",
        [job, JSON.stringify(full)],
      );
      return { status: "complete", job };
    }
    await getPool().query(
      "UPDATE pw_jobs SET status = 'complete', result = $2, finished_at = now() WHERE id = $1",
      [job, JSON.stringify(output)],
    );
    return { status: "complete", job };
  } catch (err: any) {
    const message = err?.message ? String(err.message) : String(err);
    await getPool().query(
      "UPDATE pw_jobs SET status = 'failed', result = $2, finished_at = now() WHERE id = $1",
      [job, JSON.stringify({ error: message.slice(0, 1000) })],
    );
    return { status: "failed", job, error: message };
  }
}

export async function handler(event: any) {
  try {
    if (event.mode === "job") {
      return await runJob(event);
    }
    return await runSync(event);
  } catch (err: any) {
    return { error: err?.message ? String(err.message) : String(err) };
  }
}

// Local CLI entrypoint when invoked directly by `cargo run` / `presswright` in dev.
if (!process.env.AWS_LAMBDA_RUNTIME_API && process.argv[2]) {
  const payload = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  handler(payload)
    .then(async (out) => {
      process.stdout.write(JSON.stringify(out));
      if (pool) await pool.end();
    })
    .catch(async (err) => {
      process.stderr.write(String(err?.stack || err));
      if (pool) await pool.end();
      process.exit(1);
    });
}
