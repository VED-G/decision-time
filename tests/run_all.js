import { run } from "node:test";
import { spec } from "node:test/reporters";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const testFiles = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith(".test.js"))
  .sort()
  .map((f) => path.join(__dirname, f));

const testEvents = run({ files: testFiles });

let leafPassed = 0;
let leafFailed = 0;

testEvents.on("test:pass", (ev) => {
  if (ev.details?.type !== "suite") {
    leafPassed += 1;
  }
});

testEvents.on("test:fail", (ev) => {
  if (ev.details?.type !== "suite") {
    leafFailed += 1;
  }
});

testEvents.compose(spec).pipe(process.stdout);

testEvents.on("end", () => {
  const total = leafPassed + leafFailed;
  const summary = {
    passed: leafPassed,
    failed: leafFailed,
    total,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(ROOT, "web/data/test_summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
    "utf8"
  );
  console.log(`\nTest summary written: ${leafPassed}/${total} passed.`);
  if (leafFailed > 0) {
    process.exitCode = 1;
  }
});
