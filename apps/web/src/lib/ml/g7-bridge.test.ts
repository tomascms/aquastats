import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { G6_FIXTURE } from "./g6-bridge.fixture";
import { CONTEXT_COLUMNS } from "./v4/features";
import { V4_DEFAULT_HYPER } from "./v4/model";
import { PRED_COLUMNS, REP_COLUMNS } from "./ml-export";

// Corre a ponte como processo: o clube é o da ponte g6 (formato observável: sem truth), numa pasta temporária;
// a pasta "selada" é falsa e o runs.jsonl é de rascunho (nunca o real).
const tmp = mkdtempSync(join(tmpdir(), "g7-ponte-"));
const obs = join(tmp, "obs");
const selado = join(tmp, "selado");
const sha = join(tmp, "gerador-7.sha256");
const runs = join(tmp, "runs.jsonl");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const run = (extra: string[], conjunto = "tune7", seeds = "20001-20001") =>
  execFileSync(process.execPath, ["--import", "tsx", "scripts/ml-g7-ponte.ts", "--conjunto", conjunto, "--sementes", seeds, "--dir", obs, "--selado", selado, "--sha-file", sha, "--runs", runs, ...extra], { encoding: "utf8", stdio: "pipe" });
const runLines = () => (existsSync(runs) ? readFileSync(runs, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const csv = (name: string) => readFileSync(join(obs, "tune7", name), "utf8").trim().split("\n");

before(() => {
  mkdirSync(join(obs, "tune7"), { recursive: true });
  mkdirSync(selado);
  writeFileSync(join(selado, "gerador7.py"), "# falso\n");
  writeFileSync(sha, `${sha256("# falso\n")}  gerador7.py\n`);
  writeFileSync(join(obs, "tune7", "20001.json"), JSON.stringify(G6_FIXTURE));
});

describe("ponte gerador 7 (Task 8)", { skip: process.env.CI ? "teste lento e o v4 não está ligado à app; corre localmente com: node --import tsx --test src/lib/ml/g7-bridge.test.ts" : false }, () => {
  it("escreve as três tabelas com as colunas certas", () => {
    run(["--preditores", "ultimo,v4"]);
    assert.equal(csv("20001_reps.csv")[0], REP_COLUMNS.join(","));
    assert.equal(csv("20001_pred.csv")[0], PRED_COLUMNS.join(","));
    assert.equal(csv("20001_ctx.csv")[0], ["id", "sessao", "serie", "posicao", "turno", "tipoSessao", "grupoTreino", "groupLoad7", ...CONTEXT_COLUMNS].join(","));
    const preds = new Set(csv("20001_pred.csv").slice(1).map((l) => l.split(",")[1]));
    assert.deepEqual([...preds].sort(), ["v4.0", "último valor"]);
    const manifest = JSON.parse(readFileSync(join(obs, "tune7", "manifest_20001-20001.json"), "utf8"));
    assert.deepEqual(Object.keys(manifest.perSeed[0].preditores).sort(), ["v4.0", "último valor"]);
    assert.equal(manifest.perSeed[0].preditores["v4.0"].fugasTempo, 0);
    assert.equal(manifest.perSeed[0].preditores["v4.0"].fugasAtletas.rep, 0);
    const lines = readFileSync(runs, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual([lines[0].generator, lines[0].seedSet, lines[0].experiment], ["7.0", "g7tune7", "ponte"]);
  });

  it("ctx tem uma linha por rep de reps.csv", () => {
    const ids = (name: string) => csv(name).slice(1).map((l) => l.split(",")[0]);
    assert.ok(ids("20001_reps.csv").length > 0);
    assert.deepEqual(ids("20001_ctx.csv"), ids("20001_reps.csv"));
  });

  it("recusa confirm7 sem token e com token errado, sem deixar linha (uma linha queimaria a confirmação única)", () => {
    const before = runLines().length;
    assert.throws(() => run([], "confirm7", "23001-23001"), /confirmacao-unica/);
    assert.throws(() => run(["--confirmacao-unica", "x"], "confirm7", "23001-23001"), /uma vez/);
    assert.equal(runLines().length, before);
  });

  it("recusa SHA diferente e deixa uma linha aborted", () => {
    writeFileSync(join(selado, "gerador7.py"), "# alterado\n");
    assert.throws(() => run(["--preditores", "ultimo"]), /SHA/);
    writeFileSync(join(selado, "gerador7.py"), "# falso\n");
    const last = runLines().at(-1);
    assert.equal(last.status, "aborted");
    assert.match(last.reason, /SHA/);
  });

  it("uma semente em falta deixa uma linha aborted", () => {
    assert.throws(() => run(["--preditores", "ultimo"], "tune7", "20002-20002"));
    assert.equal(runLines().at(-1).status, "aborted");
  });

  it("--hyper recusa chaves desconhecidas (também em form) e deixa uma linha aborted", () => {
    for (const bad of ['{"nuu":3}', '{"form":{"phii":0.9}}']) {
      assert.throws(() => run(["--preditores", "ultimo", "--hyper", bad]), /chave desconhecida/);
      assert.equal(runLines().at(-1).status, "aborted");
    }
  });

  it("--hyper válido junta-se aos valores por omissão e fica no manifest", () => {
    run(["--preditores", "ultimo", "--hyper", '{"nu":5,"form":{"phi":0.9}}']);
    const { hyper } = JSON.parse(readFileSync(join(obs, "tune7", "manifest_20001-20001.json"), "utf8"));
    assert.deepEqual([hyper.nu, hyper.form.phi, hyper.form.qLevel, hyper.lambdaClub], [5, 0.9, V4_DEFAULT_HYPER.form.qLevel, V4_DEFAULT_HYPER.lambdaClub]);
  });

  it("um .py em falta na pasta selada deixa aborted sem o caminho da pasta (nem em --selado nem no ambiente)", () => {
    const parcial = join(tmp, "selado-parcial");
    mkdirSync(parcial);
    writeFileSync(join(parcial, "gerador7.py"), "# falso\n");
    const sha2 = join(tmp, "dois.sha256");
    writeFileSync(sha2, `${sha256("# falso\n")}  gerador7.py\n${sha256("x")}  gerar7.py\n`);
    const base = ["--conjunto", "tune7", "--sementes", "20001-20001", "--dir", obs, "--sha-file", sha2, "--runs", runs, "--preditores", "ultimo"];
    const viaFlag = () => execFileSync(process.execPath, ["--import", "tsx", "scripts/ml-g7-ponte.ts", ...base, "--selado", parcial], { encoding: "utf8", stdio: "pipe" });
    const viaEnv = () => execFileSync(process.execPath, ["--import", "tsx", "scripts/ml-g7-ponte.ts", ...base], { encoding: "utf8", stdio: "pipe", env: { ...process.env, AQUASTATS_G7_SELADO: parcial } });
    for (const go of [viaFlag, viaEnv]) {
      assert.throws(go);
      assert.equal(runLines().at(-1).status, "aborted");
    }
    const text = readFileSync(runs, "utf8");
    assert.ok(!text.includes(parcial) && !text.includes(parcial.replaceAll("\\", "\\\\")) && !text.includes("selado-parcial"));
    assert.ok(text.includes("<selado>"));
  });

  it("o caminho de --selado não aparece no runs.jsonl nem no manifest", () => {
    run(["--preditores", "ultimo"]);
    const text = readFileSync(runs, "utf8") + readFileSync(join(obs, "tune7", "manifest_20001-20001.json"), "utf8");
    assert.ok(!text.includes(selado) && !text.includes(selado.replaceAll("\\", "\\\\")));
    assert.ok(text.includes("<definido>"));
  });
});
