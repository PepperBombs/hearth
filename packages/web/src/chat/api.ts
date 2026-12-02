/**
 * What the web app asks the server about each person's own model and the
 * chat with it (docs/chat.md): the model's settings, the person's
 * conversations and the chat's stream of events.
 */
import {
  chatEventSchema,
  chatListSchema,
  chatSchema,
  modelSettingsSchema,
  type Chat,
  type ChatEvent,
  type ChatRequest,
  type ChatSummary,
  type ModelSettings,
  type ModelSettingsRequest,
} from "@hearth/shared";
import { ApiRequestError, request } from "../session/api";

const JSON_HEADERS = { "Content-Type": "application/json" };

export const MODEL_QUERY_KEY = ["model"] as const;

/** GET /api/me/model: what the person saved, without the key, or null. */
export async function fetchModelSettings(signal?: AbortSignal): Promise<ModelSettings | null> {
  const response = await request("/api/me/model", { signal });
  const body: unknown = await response.json().catch(() => undefined);
  if (body === null) return null;
  const parsed = modelSettingsSchema.safeParse(body);
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The model's settings did not match the expected shape.");
  return parsed.data;
}

export async function saveModelSettings(body: ModelSettingsRequest): Promise<ModelSettings> {
  const response = await request("/api/me/model", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) });
  const parsed = modelSettingsSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The model's settings did not match the expected shape.");
  return parsed.data;
}

export async function forgetModelSettings(): Promise<void> {
  await request("/api/me/model", { method: "DELETE" });
}

/** Where the person's own conversations in a space are. */
const chatsPath = (spaceId: string) => `/api/spaces/${encodeURIComponent(spaceId)}/chats`;

/** GET /api/spaces/:spaceId/chats: the person's own conversations there, the one used last first. */
export async function listChats(spaceId: string, signal?: AbortSignal): Promise<ChatSummary[]> {
  const response = await request(chatsPath(spaceId), { signal });
  const parsed = chatListSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The conversations did not match the expected shape.");
  return parsed.data.chats;
}

/** GET /api/spaces/:spaceId/chats/:chatId: one conversation, whole; 404 when it is gone or not the person's. */
export async function readChat(spaceId: string, chatId: string, signal?: AbortSignal): Promise<Chat> {
  const response = await request(`${chatsPath(spaceId)}/${encodeURIComponent(chatId)}`, { signal });
  const parsed = chatSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The conversation did not match the expected shape.");
  return parsed.data;
}

/** DELETE /api/spaces/:spaceId/chats/:chatId. */
export async function deleteChat(spaceId: string, chatId: string): Promise<void> {
  await request(`${chatsPath(spaceId)}/${encodeURIComponent(chatId)}`, { method: "DELETE" });
}

/**
 * POST /api/chat, read as it comes: `onEvent` gets each event but the
 * pings, the first being "chat" when the message started a new
 * conversation. Ends when the server ends the stream; throws an
 * `ApiRequestError` when the server refused before the stream began (404,
 * 409) or could not be reached, or an AbortError when stopped.
 */
export async function streamChat(body: ChatRequest, onEvent: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
  const response = await request("/api/chat", {
    method: "POST",
    headers: { ...JSON_HEADERS, Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
      const data = buffer
        .slice(0, end)
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      buffer = buffer.slice(end + 2);
      if (data === "") continue;
      const parsed = chatEventSchema.safeParse(JSON.parse(data));
      if (parsed.success && parsed.data.type !== "ping") onEvent(parsed.data);
    }
  }
}
