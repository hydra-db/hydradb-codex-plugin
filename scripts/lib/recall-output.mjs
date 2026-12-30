import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { renderRecall } from "./context-format.mjs";

const EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const FILE_NAME = /^hydradb-recall-[0-9a-f-]{36}\.txt$/;

async function checkDirectory(directory, privateOnly) {
  const stat = await fs.lstat(directory);
  const allowedMask = privateOnly ? 0o077 : 0o022;
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || stat.mode & allowedMask))) {
    throw new Error("unsafe recall directory");
  }
}

async function prune(folder) {
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !FILE_NAME.test(entry.name)) continue;
    const file = path.join(folder, entry.name);
    const stat = await fs.lstat(file).catch(() => null);
    if (stat?.isFile() && Date.now() - stat.mtimeMs > EXPIRY_MS) await fs.unlink(file).catch(() => {});
  }
}

export async function recallOutput(recall, { dataDir, ...options }) {
  const inline = renderRecall(recall, options);
  if (!inline.omitted) return inline.text;

  const root = path.resolve(dataDir);
  const folder = path.join(root, "recall");
  const file = path.join(folder, `hydradb-recall-${randomUUID()}.txt`);
  const withFile = renderRecall(recall, { ...options, overflowPath: file });
  if (!withFile.overflowPath) return inline.text;
  try {
    // Hook input includes a transcript path, but it does not authorize writes
    // there. Only the resolved plugin data directory is used for recall files.
    await checkDirectory(root, false);
    if (await fs.realpath(root) !== root) return inline.text;
    await fs.mkdir(folder, { mode: 0o700 }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
    await checkDirectory(folder, true);
    const ignore = path.join(folder, ".gitignore");
    await fs.writeFile(ignore, "*\n", { flag: "wx", mode: 0o600 }).catch(async (error) => {
      if (error.code !== "EEXIST") throw error;
      const stat = await fs.lstat(ignore);
      if (!stat.isFile() || stat.size !== 2 || await fs.readFile(ignore, "utf8") !== "*\n") throw error;
    });
    const handle = await fs.open(file, "wx", 0o600);
    try {
      await handle.writeFile(renderRecall(recall).text, "utf8");
    } catch (error) {
      await fs.unlink(file).catch(() => {});
      throw error;
    } finally {
      await handle.close();
    }
    await prune(folder).catch(() => {});
    return withFile.text;
  } catch {
    return inline.text;
  }
}
