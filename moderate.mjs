// Moderates a site's comments with an account in a key file. See README.md.
//
//   node moderate.mjs list <site> <page>
//   node moderate.mjs hide|show <site> <page> <author>/<id> <key file>
//   node moderate.mjs block|unblock <site> <page> <author> <key file>
import { readFileSync } from "node:fs";
import * as sdk from "./vendor/lattice-sdk.js";
import { createRiposte } from "./src/index.mjs";
import { sponsored } from "./src/sponsored.mjs";
import { transaction } from "./src/wallet.mjs";

const NODE = process.env.RIPOSTE_NODE ?? "https://lattice-testnet-apps-iad.fly.dev";
const SPONSOR = process.env.RIPOSTE_SPONSOR ?? "https://lattice-testnet-apps-iad.fly.dev:8650/sponsor";
const LAND_MINUTES = 20;

const [act, site, name, what, keyFile] = process.argv.slice(2);
const usage = () => {
  console.error("usage: node moderate.mjs list <site> <page>\n       node moderate.mjs hide|show <site> <page> <author>/<id> <key file>\n       node moderate.mjs block|unblock <site> <page> <author> <key file>");
  process.exit(64);
};
if (!site || !name || !["list", "hide", "show", "block", "unblock"].includes(act) || (act !== "list" && !keyFile)) usage();

async function post(url, body) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  if (!response.ok) throw Object.assign(new Error(`${new URL(url).pathname}: ${response.status} ${text.trim()}`), { status: response.status });
  return text;
}

const riposte = createRiposte({ sdk, nodes: [NODE], freshFor: 0 });
const page = await riposte.page({ name, site });

if (act === "list") {
  for (const c of await page.comments()) console.log(`${c.author}/${c.id}\n  ${new Date(c.at).toISOString()} ${JSON.stringify(c.name ?? "")}: ${JSON.stringify(c.text)}`);
  process.exit();
}

const account = sdk.accountFromPrivateKey(Uint8Array.from(Buffer.from(JSON.parse(readFileSync(keyFile, "utf8")).privateKey, "hex")));
const nonce = async () => {
  const response = await fetch(`${NODE}/api/state/account/${account.address}?chainPath=${riposte.chain.join("/")}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return 0n;
  if (!response.ok) throw new Error(`account: HTTP ${response.status}`);
  return BigInt((await response.json()).nonce ?? 0);
};
const wallet = {
  async writeRecords({ chainPath, actions }) {
    const n = await nonce();
    const { body, signatures } = await sponsored(transaction({ owner: account.address, actions, nonce: n, chainPath }), { ask: async (path, body) => JSON.parse(await post(`${SPONSOR}/${path}`, body)) });
    const { publicKey, signature } = sdk.signTransactionBody(body, account.privateKey);
    await post(new URL("/transactions", NODE), sdk.transactionPayload({ ...signatures, [publicKey]: signature }, body));
    console.log("sent; waiting for a block");
    for (const deadline = Date.now() + LAND_MINUTES * 60_000; (await nonce().catch(() => n)) <= n; ) {
      if (Date.now() > deadline) throw new Error(`not in a block after ${LAND_MINUTES} minutes`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return {};
  },
};

const how = { wallet, account: account.address };
const [author, id] = what.split("/");
const sent = act === "hide" || act === "show" ? await page.hide({ author, id }, how, act === "hide") : await page.block(author, how, act === "block");
console.log(sent ? `done: ${act} ${what}` : `nothing to do: ${act} ${what}`);
