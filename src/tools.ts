import Anthropic from "@anthropic-ai/sdk";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

type Tool = Anthropic.Beta.BetaToolUnion;

/**
 * Server-side tools: rodam nos servidores da Anthropic.
 * O agente pesquisa e lê páginas sem nenhum código nosso.
 */
export const serverTools: Tool[] = [
  { type: "web_search_20260209", name: "web_search", max_uses: 15 },
  { type: "web_fetch_20260209", name: "web_fetch", max_uses: 15 },
];

/**
 * Client-side tools: o modelo pede, NÓS executamos (ver loop em agent.ts).
 * Cada tool tem um schema Zod para validar a entrada antes de executar.
 */
const SaveNoteInput = z.object({
  topic: z.string().min(1),
  finding: z.string().min(1),
  source_url: z.string().url(),
});

const WriteReportInput = z.object({
  filename: z.string().regex(/^[\w-]+\.md$/, "use um nome simples terminado em .md"),
  markdown: z.string().min(1),
});

export const clientTools: Tool[] = [
  {
    name: "save_note",
    description:
      "Registra uma descoberta da pesquisa, com a URL da fonte. Use para cada fato relevante, antes de escrever o relatório.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Sub-pergunta a que a descoberta responde" },
        finding: { type: "string", description: "O fato ou dado encontrado, em uma ou duas frases" },
        source_url: { type: "string", description: "URL da fonte" },
      },
      required: ["topic", "finding", "source_url"],
    },
  },
  {
    name: "write_report",
    description:
      "Salva o relatório final em Markdown. Chame uma única vez, quando a pesquisa estiver concluída.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        filename: { type: "string", description: "Nome do arquivo, ex.: energia-solar-brasil.md" },
        markdown: { type: "string", description: "Relatório completo em Markdown" },
      },
      required: ["filename", "markdown"],
    },
  },
];

export interface Note {
  topic: string;
  finding: string;
  source_url: string;
}

export class ToolExecutor {
  readonly notes: Note[] = [];
  reportPath: string | null = null;

  constructor(private readonly reportsDir: string) {}

  /** Executa uma tool do cliente. Lança erro para entrada inválida; o loop o converte em is_error. */
  async run(name: string, input: unknown): Promise<string> {
    switch (name) {
      case "save_note": {
        const note = SaveNoteInput.parse(input);
        this.notes.push(note);
        return `Nota ${this.notes.length} salva.`;
      }
      case "write_report": {
        const { filename, markdown } = WriteReportInput.parse(input);
        // O regex do schema já impede "../" e caminhos absolutos; o basename é uma segunda barreira.
        const target = path.join(this.reportsDir, path.basename(filename));
        await mkdir(this.reportsDir, { recursive: true });
        await writeFile(target, markdown, "utf8");
        this.reportPath = target;
        return `Relatório salvo em ${target}.`;
      }
      default:
        throw new Error(`Tool desconhecida: ${name}`);
    }
  }
}
