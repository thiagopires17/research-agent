import Anthropic from "@anthropic-ai/sdk";
import { ZodError } from "zod";
import { clientTools, serverTools, ToolExecutor } from "./tools.js";

const MODEL = "claude-opus-5-5";
const MAX_TURNS = 30; // trava de segurança contra loops infinitos

const SYSTEM_PROMPT = `Você é um agente de pesquisa. Dada uma pergunta:

1. Divida-a em 3 a 5 sub-perguntas que, juntas, cobrem o tema.
2. Para cada sub-pergunta, faça buscas na web e leia as fontes mais confiáveis (fontes primárias, documentação oficial e artigos revisados por pares valem mais que blogs e agregadores).
3. Registre cada descoberta relevante com save_note, sempre com a URL da fonte.
4. Escreva o relatório final em Markdown e salve com write_report: organize por sub-pergunta, cite as fontes no texto com links e termine com uma seção "Confiança e lacunas" dizendo onde as fontes discordam ou onde faltou cobertura.

Seja cético. Se as fontes se contradizem, diga isso e explique em qual você confia mais e por quê.
Responda no idioma da pergunta. Depois de salvar o relatório, encerre com um resumo de 3 linhas.`;

export interface AgentEvents {
  onText?: (delta: string) => void;
  onToolCall?: (name: string, detail: string) => void;
}

export interface AgentResult {
  reportPath: string | null;
  notes: number;
  turns: number;
  usage: { input: number; output: number };
  stopReason: string | null;
}

export async function research(
  question: string,
  opts: { reportsDir: string; events?: AgentEvents; client?: Anthropic },
): Promise<AgentResult> {
  const client = opts.client ?? new Anthropic();
  const executor = new ToolExecutor(opts.reportsDir);
  const events = opts.events ?? {};
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
  const usage = { input: 0, output: 0 };
  let stopReason: string | null = null;
  let retries = 0;
  let turn = 0;

  while (turn < MAX_TURNS) {
    turn++;
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      system: SYSTEM_PROMPT,
      tools: [...serverTools, ...clientTools],
      output_config: { effort: "high" },
      // Se o modelo recusar por política, a API repete a chamada num modelo de reserva.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages,
    });
    stream.on("text", (delta) => events.onText?.(delta));

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      retries = 0;
    } catch (err) {
      // Erros da API (auth, 400, rate limit após os retries do SDK) sobem.
      // Conexão caída ou JSON de tool ilegível: repete o turno até 2 vezes.
      if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
      turn--;
      continue;
    }

    usage.input += message.usage.input_tokens;
    usage.output += message.usage.output_tokens;
    stopReason = message.stop_reason;

    for (const block of message.content) {
      if (block.type === "server_tool_use") {
        events.onToolCall?.(block.name, summarize(block.input));
      }
    }

    if (message.stop_reason === "end_turn" || message.stop_reason === "refusal") break;

    // Tools do servidor bateram o limite de iterações: devolve o turno e a API continua de onde parou.
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }

    const toolUses = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
    );
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      throw new Error("Entrada de tool truncada em max_tokens; não é seguro executá-la.");
    }

    messages.push({ role: "assistant", content: message.content });

    // Todas as respostas de tools vão juntas numa única mensagem de usuário.
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      events.onToolCall?.(call.name, summarize(call.input));
      try {
        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: await executor.run(call.name, call.input),
        });
      } catch (err) {
        const msg = err instanceof ZodError ? `Entrada inválida: ${err.message}` : String(err);
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: msg });
      }
    }
    messages.push({ role: "user", content: results });
  }

  return {
    reportPath: executor.reportPath,
    notes: executor.notes.length,
    turns: turn,
    usage,
    stopReason,
  };
}

function summarize(input: unknown): string {
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>;
    const v = o.query ?? o.url ?? o.filename ?? o.finding;
    if (typeof v === "string") return v.length > 90 ? v.slice(0, 87) + "..." : v;
  }
  return "";
}
