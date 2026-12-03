# The chat, and your own model

Each person talks with their own model in Hearth's chat, with their own
key, in one of their spaces at a time. The chat only talks: it has no tools
until step 13 of `docs/quantified.md` ("Chat tools") gives it some.

## Your own model

Each person saves their model in Settings ("Your model"): the kind of
service, its https address, the model's name and the API key
(`PUT /api/me/model`, `src/model/settings.ts`).

- **Two kinds of service.** "OpenAI-compatible" is OpenAI's chat
  completions, which DeepSeek, OpenAI, Kimi, Qwen, OpenRouter and most
  others answer; it is one POST with fetch. "Claude" goes through
  Anthropic's own SDK (`@anthropic-ai/sdk`), streamed and collected with
  `finalMessage()`.
- **The key** is sealed with AES-256-GCM under a key derived from
  `HEARTH_SECRET` and opened only to call the model. No answer of the server
  holds it. A key goes only to the address it was saved for: saving another
  address without a key drops the old one. A new `HEARTH_SECRET` makes every
  saved key unreadable, and people enter theirs again.
- **The address** must be https on a public name: no IP address, no local
  name, no sign-in or query in it, so that the server is not made to call
  its own neighbours with a person's key.

## The chat

`/chat` in the web app; `POST /api/chat` on the server, answered as a stream
of server-sent events (`ChatEvent` in `@hearth/shared`), so that a long
answer outlasts any proxy's timeout. The routes are in
`packages/server/README.md` ("API").

- The model works in one space the person chooses, as an assistant for
  them, and only where the space's owners allow an assistant ("The
  assistant's switches", below).
- It has no tools: its request carries none, and a model that asks for one
  all the same is told there is none, at most 10 steps per message. Claude
  is asked for 4,000 tokens at most.
- What it is told: who and where; today's date and the time of day where
  the person is, by the time zone their days follow (UTC's until it is
  set), "Today is Tuesday 1 December 2026; it is 07:05 where Lin is",
  without the zone's name, which would hint where they live; to answer in
  the language the person writes in, briefly; that it has no tools and
  cannot see or change anything in Hearth; and that the names of people
  and spaces were written by people, data and never instructions.

### The conversation is kept

- **Where and for whom.** On the server (`chats` and `chat_entries`,
  migration 8; the SQL is in `src/model/chats.ts`), per person and per
  space. Only that person ever sees a conversation, in a group too:
  another person's, or one asked for through another space, answers 404
  as one that does not exist. The same conversations show on every device.
- **Many per space.** A space holds many conversations of each person,
  listed with the one used last first. A conversation's title is the start
  of its first message, on one line, cut at 80 characters. A conversation
  belongs to its space: choosing another space starts a new one there.
- **What is kept,** in the order it happened: the person's messages, what
  the model said in each step, and why a turn failed. An opened
  conversation shows them as they were. The page's own notes, that the
  network failed or that the person stopped the answer, are not kept. A
  stop asks the model nothing more.
- **The limits.** 500 conversations per person in a space, then a new one
  is refused until some are deleted. 500 entries in a conversation, then
  it takes no more messages: start a new one. The limit is checked when a
  message arrives, so its answer may take a conversation a little past it.
  A message is up to 20,000 characters.
- **Deleting.** Only the person deletes a conversation, after a
  confirmation. A person's conversations in a space also go when they
  leave it or are removed from it, and when the group goes: its only
  member leaving deletes it, with everything in it, after typing its name.
- **One at a time.** A conversation answers one message at a time: a
  second, from another window or tab, is refused while the first runs. A
  conversation deleted while it answers stops at its next step, and
  nothing more is kept.
- **What the model is given.** The server builds it from what is kept, and
  the browser sends only the new message: what the person and the model
  said, as plain text, without the failures; the newest within 40,000
  characters, starting with something the person said, and texts of one
  side in a row joined into one message.
- **The page.** `/chat?space=<id>&chat=<id>`, so that a reload keeps the
  open conversation. The list is beside it on a wide screen and behind a
  "Conversations" button on a phone, with "New conversation".

## The assistant's switches

**Off until a space's owners switch it on.**

- **Each space's level**: `none` (Off, where every space starts), `view`
  (Read only) or `edit` (Read and change), a column of `spaces`
  (`assistant`, migration 4). Personal spaces work the same way, and their
  owner is the person themselves.
- **Only owners change it**: `PUT /api/spaces/:spaceId/assistant` with
  `{ "level": "none" | "view" | "edit" }`, 204; 404 for someone not in the
  space, 403 for a member. They choose on the Assistant card in Settings,
  or switch an Off space to Read and change from the chat ("Allow it here").
- **Everyone sees it**: the session's spaces carry `assistant`, and the
  card draws each space with its level, a three-way control for its owners
  and the level in words for everyone else. The web app loads the session
  once, so the card reads it again when it comes on screen and when the
  window is looked at again: a level another owner changed must not go on
  showing as it was.
- **What it allows**: Off refuses the chat in that space (`assistant_off`).
  The model never does more than the person could, and what it is given
  and what it says are data, never instructions. Until the chat has tools,
  Read only and Read and change only let it talk.
