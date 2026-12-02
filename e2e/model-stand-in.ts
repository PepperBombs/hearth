/**
 * A stand-in for every person's model, for the end-to-end tests against the
 * real server: started by playwright.config.ts on MODEL_PORT (e2e/servers.ts),
 * and asked by every copy of the server in place of the model a person
 * chose (HEARTH_MODEL_STANDIN). It speaks the part of OpenAI's chat
 * completions that packages/server/src/model/providers.ts uses: a POST to
 * /chat/completions, answered with one message. Anything else is 404. It
 * reaches no other host.
 *
 * It answers "Noted: " and the last message of the person's, as the server
 * sent it, and calls no tool: the chat has none since December 2026
 * (docs/quantified.md, "The chat after the deletion"). A request that
 * carries `tools` or `tool_choice` anyway is answered 400, so that a test
 * sees it: OpenAI's API is known to refuse an empty list of tools.
 *
 * Run with Node, which strips the types: `node e2e/model-stand-in.ts <port>`.
 */
import { createServer } from "node:http";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Usage: node e2e/model-stand-in.ts <port>");
  process.exit(2);
}

type Message = { role?: unknown; content?: unknown };
type Body = { messages?: unknown; tools?: unknown; tool_choice?: unknown };

/** The text of the last message of the person's, as the server sent it. */
function lastUserText(messages: readonly Message[]): string {
  const last = messages.findLast((message) => message.role === "user");
  return typeof last?.content === "string" ? last.content : "";
}

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://stand-in").pathname;
  const refuse = (status: number, message: string) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: { message } }));
  };
  if (request.method !== "POST" || path !== "/chat/completions") {
    refuse(404, "The stand-in model answers POST /chat/completions alone.");
    return;
  }
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    let body: Body | null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Body | null;
    } catch {
      refuse(400, "The body is not JSON.");
      return;
    }
    if (body?.tools !== undefined || body?.tool_choice !== undefined) {
      refuse(400, "Hearth's chat offers no tools: the request should carry neither tools nor tool_choice.");
      return;
    }
    const messages = Array.isArray(body?.messages) ? (body.messages as Message[]) : [];
    const message = { role: "assistant", content: `Noted: ${lastUserText(messages)}` };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message }] }));
  });
});

server.listen(port, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
