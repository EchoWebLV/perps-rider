// Generate the Kit clients for the raider and crate_roll programs from their Anchor IDLs.
// Output: src/chain/generated/{raider,crate-roll}. Re-run after the IDLs change:
//   npm run gen:clients
//
// The checked-in IDLs come from the devnet build, so the program's own id is baked in past
// the top-level `address`: the delegation buffer PDAs (`seeds::program = crate::id()`), the
// `owner_program` / `program` accounts, and the program-data PDA seeds. Generated as-is, the
// client would derive those under the devnet id on mainnet too (Anchor did the same, and
// mainnet rejected delegate_session with ConstraintSeeds 2006). selfRelative() rewrites each
// copy so it follows the program address the caller passes:
//   - a PDA whose program is the program itself -> an own-program PDA
//   - an account fixed to the program id        -> defaults to the instruction's program id
//   - a seed equal to the program id            -> the seed reads that program account
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createFromRoot, setInstructionAccountDefaultValuesVisitor, programIdValueNode } from "codama";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Bytes(s) {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const out = [];
  for (let i = 0; i < 32; i++) { out.unshift(Number(n & 0xffn)); n >>= 8n; }
  return out;
}
const sameBytes = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

function selfRelative(idl) {
  const self = idl.address;
  const selfBytes = base58Bytes(self);
  const programAccounts = new Set(); // camelCase names of accounts fixed to the program id
  for (const ix of idl.instructions) {
    const selfAccount = ix.accounts.find((a) => a.address === self);
    for (const a of ix.accounts) {
      if (a.address === self) {
        delete a.address;
        programAccounts.add(a.name.replace(/_([a-z])/g, (_, c) => c.toUpperCase()));
      }
      if (!a.pda) continue;
      if (a.pda.program?.kind === "const" && sameBytes(a.pda.program.value, selfBytes)) delete a.pda.program;
      a.pda.seeds = a.pda.seeds.map((s) => {
        if (s.kind !== "const" || !sameBytes(s.value, selfBytes)) return s;
        if (!selfAccount) throw new Error(`${ix.name}.${a.name}: seed is the program id but no account holds it`);
        return { kind: "account", path: selfAccount.name };
      });
    }
  }
  const left = JSON.stringify(idl.instructions);
  if (left.includes(self) || left.includes(JSON.stringify(selfBytes))) throw new Error(`${idl.metadata.name}: program id still baked into an instruction`);
  return { idl, programAccounts: [...programAccounts] };
}

const root = fileURLToPath(new URL("..", import.meta.url));
const programs = [
  { idl: "src/chain/idl/raider.json", out: "src/chain/generated/raider" },
  { idl: "src/chain/idl/crate-roll.json", out: "src/chain/generated/crate-roll" },
];

for (const { idl: path, out } of programs) {
  const raw = JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
  const { idl, programAccounts } = selfRelative(raw);
  const codama = createFromRoot(rootNodeFromAnchor(idl));
  if (programAccounts.length) {
    codama.update(setInstructionAccountDefaultValuesVisitor(
      programAccounts.map((account) => ({ account, defaultValue: programIdValueNode() })),
    ));
  }
  await codama.accept(renderVisitor(root, {
    generatedFolder: out,
    syncPackageJson: false,
    kitImportStrategy: "rootOnly",
  }));
  console.log(`${path} -> ${out}${programAccounts.length ? ` (program-id accounts: ${programAccounts.join(", ")})` : ""}`);
}
