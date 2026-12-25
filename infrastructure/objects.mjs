import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
const [op, name, path] = process.argv.slice(2);
const Bucket = process.env.PRESS_OBJECT_BUCKET;
if (
  !Bucket ||
  !/^presswright\/[a-f0-9-]+\/(assets|proofs)(\/[0-9a-f]{64})?$/.test(name)
)
  throw Error("Invalid private object request");
const client = new S3Client({});
if (op === "put") {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
  const digest = hash.digest();
  const Key = name + "/" + digest.toString("hex");
  await client.send(
    new PutObjectCommand({
      Bucket,
      Key,
      Body: fs.createReadStream(path),
      ContentLength: fs.statSync(path).size,
      ChecksumSHA256: digest.toString("base64"),
    }),
  );
  process.stdout.write(Key);
} else if (op === "get") {
  const result = await client.send(new GetObjectCommand({ Bucket, Key: name }));
  await pipeline(result.Body, fs.createWriteStream(path));
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
  if (!name.endsWith("/" + hash.digest("hex")))
    throw Error("Stored object hash mismatch");
} else if (op === "url") {
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "font/ttf",
    "font/otf",
    "application/pdf",
    "application/zip",
    "image/tiff",
  ];
  if (!allowed.includes(path)) throw Error("Unsupported type");
  process.stdout.write(
    await getSignedUrl(
      client,
      new GetObjectCommand({ Bucket, Key: name, ResponseContentType: path }),
      { expiresIn: 120 },
    ),
  );
} else throw Error("Unknown operation");
