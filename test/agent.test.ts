import Anthropic from "@anthropic-ai/sdk";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { research } from "../src/agent.js";

type Reply = { stop_reason: string; content: unknown[] };

/** Cliente falso: devolve respostas roteirizadas e guarda o que recebeu. */
function fakeClient(replies: Reply[]) {
  const calls: any[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: any) {
          calls.push(structuredClone(params));
          const reply = replies.shift();
          if (!reply) throw new Error("sem mais respostas roteirizadas");
          return {
            on() { return this; },
            finalMessage: async () => ({
              ...reply,
              usage: { input_tokens: 100, output_tokens: 50 },
            }),
          };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}

const tmp = () => mkdtemp(path.join(os.tmpdir(), "agent-"));

test("executa tools do cliente, devolve resultados e salva o relatório", async () => {
  const dir = await tmp();
  const { client, calls } = fakeClient([
    {
      stop_reason: "tool_use",
      content: [
        { type: "tool_use", id: "t1", name: "save_note",
          input: { topic: "a", finding: "b", source_url: "https://exemplo.org" } },
        { type: "tool_use", id: "t2", name: "write_report",
          input: { filename: "rel.md", markdown: "# Relatório" } },
      ],
    },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Pronto." }] },
  ]);

  const r = await research("pergunta", { reportsDir: dir, client });

  assert.equal(r.notes, 1);
  assert.equal(r.turns, 2);
  assert.deepEqual(r.usage, { input: 200, output: 100 });
  assert.equal(await readFile(path.join(dir, "rel.md"), "utf8"), "# Relatório");
  // os dois resultados voltam juntos numa única mensagem de usuário
  const last = calls[1].messages.at(-1);
  assert.equal(last.role, "user");
  assert.deepEqual(last.content.map((b: any) => b.tool_use_id), ["t1", "t2"]);
});

test("pause_turn: reenvia o turno do assistente sem mensagem extra", async () => {
  const { client, calls } = fakeClient([
    { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "x" } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
  ]);
  await research("pergunta", { reportsDir: await tmp(), client });
  assert.equal(calls[1].messages.at(-1).role, "assistant");
});

test("entrada inválida vira tool_result com is_error, sem lançar", async () => {
  const dir = await tmp();
  const { client, calls } = fakeClient([
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "write_report",
      input: { filename: "../../fora.md", markdown: "x" } }] },
    { stop_reason: "end_turn", content: [] },
  ]);
  const r = await research("pergunta", { reportsDir: dir, client });
  const result = calls[1].messages.at(-1).content[0];
  assert.equal(result.is_error, true);
  assert.equal(r.reportPath, null);
});
