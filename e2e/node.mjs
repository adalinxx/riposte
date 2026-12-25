// `lattice up` runs the node in the foreground, so it is a child process here.
import { spawn } from "node:child_process";
import { openSync } from "node:fs";

/**
 * Runs the node under `root`, logging to `<root>/up.log`, until `url` answers.
 * One that exits first (the node before it still held the store) is run again.
 */
export async function up(root, url, seconds = 120) {
  const log = openSync(`${root}/up.log`, "a");
  const run = () => spawn(process.env.LATTICE, ["up", "--root", root], { stdio: ["ignore", log, log] });
  let node = run();
  for (const deadline = Date.now() + seconds * 1000; ; ) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const exited = node.exitCode !== null || node.signalCode !== null;
    if (!exited && (await fetch(url).catch(() => null))?.ok) return node;
    if (Date.now() > deadline) throw new Error(`the node isn't answering at ${url}: see ${root}/up.log`);
    if (exited) node = run();
  }
}
