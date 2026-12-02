# Research Agent

Agente de IA que recebe uma pergunta, pesquisa na web, lê as fontes, registra as descobertas e escreve um relatório em Markdown com citações.

Construído em TypeScript sobre a API do Claude (Anthropic), com o loop do agente escrito à mão, sem framework.

```bash
npm run research -- "Quais são os prós e contras de baterias de sódio frente às de lítio?"
```

## Como funciona

```
pergunta ─► ┌──────────── loop do agente (src/agent.ts) ────────────┐
            │ 1. envia histórico + tools ao modelo (streaming)       │
            │ 2. lê o stop_reason da resposta:                       │
            │    • tool_use   → executa as tools, devolve resultados │
            │    • pause_turn → reenvia o turno; o servidor continua │
            │    • end_turn   → fim                                  │
            │ 3. repete (máx. 30 turnos)                             │
            └────────────────────────────────────────────────────────┘
                                   │
              ┌────────────────────┴────────────────────┐
     tools do servidor                         tools do cliente (src/tools.ts)
     web_search, web_fetch                     save_note, write_report
     (rodam na Anthropic)                      (rodam aqui, validadas com Zod)
```

Decisões de projeto:

- **Loop manual em vez de framework.** Deixa explícito o tratamento de cada `stop_reason`, os retries e o limite de turnos.
- **Validação de entrada das tools com Zod.** Entrada inválida volta para o modelo como `tool_result` com `is_error`, e o modelo corrige a chamada em vez de o programa quebrar.
- **Escrita de arquivo restrita.** `write_report` só aceita nomes simples terminados em `.md`, o que impede path traversal (`../`).
- **Streaming com `eager_input_streaming`.** O texto aparece no terminal enquanto é gerado.
- **Fallback em caso de recusa.** Se o modelo recusar por política, a API repete a chamada num modelo de reserva.
- **Testes sem rede.** Um cliente falso roteiriza as respostas do modelo, e os testes cobrem execução de tools, `pause_turn` e entrada inválida.

## Rodando

Requisitos: Node 20+ e uma chave da API da Anthropic ([console.anthropic.com](https://console.anthropic.com)).

```bash
npm install
export ANTHROPIC_API_KEY=sk-ant-...      # PowerShell: $env:ANTHROPIC_API_KEY="sk-ant-..."
npm run research -- "sua pergunta"
npm test                                 # testes do loop, sem chamar a API
```

O relatório é salvo em `reports/`.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `src/agent.ts` | Loop do agente, prompt de sistema, contagem de tokens |
| `src/tools.ts` | Definição e execução das tools |
| `src/cli.ts` | Interface de linha de comando |
| `test/agent.test.ts` | Testes do loop com cliente simulado |

## Próximos passos

- Interface web (Next.js) mostrando as tools sendo chamadas em tempo real
- Avaliação automática (evals) da qualidade dos relatórios
- Prompt caching para baratear pesquisas longas
