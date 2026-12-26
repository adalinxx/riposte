// A fee sponsor's co-signature, earned with shares of work, as Selfhold's window earns it.
import { createHash } from "node:crypto";
import * as sdk from "../vendor/lattice-sdk.js";

/** The nonces in `work`'s range whose SHA-256 over its prefix and the nonce (8 bytes, big-endian) is at or under its share target. */
function* shares(work) {
  const prefix = Buffer.from(work.prefixHex, "hex");
  const target = BigInt(`0x${work.shareTarget}`);
  const input = Buffer.alloc(prefix.length + 8);
  prefix.copy(input);
  for (let n = BigInt(work.startNonce), end = n + BigInt(work.count); n < end; n++) {
    input.writeBigUInt64BE(n, prefix.length);
    if (BigInt(`0x${createHash("sha256").update(input).digest("hex")}`) <= target) yield n;
  }
}

/**
 * `draft` with the sponsor's fee debit and signature. `ask(path, body)` posts
 * to the sponsor and throws an Error with `status` when it refuses.
 */
export async function sponsored(draft, { ask, fund, log = () => {} }) {
  const chain = draft.chainPath.join("/");
  const toWire = (body) => sdk.transactionPayload({}, body).transaction.body;
  const fromWire = (body) => ({ ...body, accountActions: body.accountActions.map((a) => ({ owner: a.owner, delta: BigInt(a.delta) })), nonce: BigInt(body.nonce) });
  let client;
  let ground = 0;
  for (let round = 0; round < 20; round++) {
    if (client) {
      try {
        const answer = await ask("sponsor", { client, fund, transaction: { signatures: {}, body: toWire(draft) } });
        log(`  co-signed after ${ground} shares`);
        return { body: fromWire(answer.transaction.body), signatures: answer.transaction.signatures };
      } catch (error) {
        if (error.status === 400 && /client token/.test(error.message)) client = undefined;
        else if (error.status !== 402) throw error;
      }
    }
    const work = await ask("work", { ...(client && { client }), chain });
    client = work.client;
    for (const nonce of shares(work)) {
      try {
        const { credit } = await ask("shares", { assignment: work.assignment, nonce: String(nonce) });
        ground++;
        if (BigInt(credit) >= BigInt(work.fee)) break;
      } catch (error) {
        // Stale work: the chain moved on. Ask again.
        if (error.status === 400 || error.status === 410) break;
        throw error;
      }
    }
  }
  throw new Error(`the sponsor took ${ground} shares over 20 rounds and never co-signed`);
}
