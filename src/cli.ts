import Anthropic from "@anthropic-ai/sdk";
import path from "node:path";
import { research } from "./agent.js";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Uso: npm run research -- "sua pergunta"');
  process.exit(1);
}

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;

console.log(cyan(`\n🔎 Pesquisando: ${question}\n`));
const started = Date.now();

try {
  const result = await research(question, {
    reportsDir: path.resolve("reports"),
    events: {
      onText: (d) => process.stdout.write(d),
      onToolCall: (name, detail) => console.log(dim(`\n  → ${name} ${detail}`)),
    },
  });

  const secs = ((Date.now() - started) / 1000).toFixed(0);
  console.log(cyan("\n\n── Resumo ──"));
  console.log(`Relatório:   ${result.reportPath ?? "(não gerado)"}`);
  console.log(`Notas:       ${result.notes}`);
  console.log(`Turnos:      ${result.turns}`);
  console.log(`Tokens:      ${result.usage.input} entrada / ${result.usage.output} saída`);
  console.log(`Tempo:       ${secs}s`);
  if (result.stopReason === "refusal") console.log("⚠️  O modelo recusou a pergunta.");
} catch (err) {
  if (err instanceof Anthropic.AuthenticationError) {
    console.error("\nChave de API inválida ou ausente. Defina ANTHROPIC_API_KEY.");
  } else if (err instanceof Anthropic.RateLimitError) {
    console.error("\nLimite de requisições atingido. Tente de novo em instantes.");
  } else if (err instanceof Anthropic.APIError) {
    console.error(`\nErro da API (${err.status}): ${err.message}`);
  } else {
    console.error("\nErro:", err);
  }
  process.exit(1);
}
