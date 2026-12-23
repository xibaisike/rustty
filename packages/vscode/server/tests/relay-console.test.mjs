import assert from "node:assert/strict";
import test from "node:test";

import {
  createOutputChannels,
  HOST_CONSOLE_ID,
  OUTPUT_APPEND_METHOD,
  OUTPUT_REGISTER_METHOD,
} from "../relay/output-channels.js";

const METHOD = "MainThreadConsole.$logExtensionHostMessage";

function fixture() {
  const sent = [];
  const channels = createOutputChannels({
    notify: (method, params) => sent.push({ method, params }),
  });
  const console_ = (severity, args) =>
    channels.handlers[METHOD]({
      type: "__$console",
      severity,
      arguments: JSON.stringify(args),
    });
  return { channels, sent, console_ };
}

test("console output of every severity reaches the console channel in order", () => {
  const { console_, sent, channels } = fixture();
  assert.ok(sent.length === 0, "no channel before the first line");

  console_("log", ["hello"]);
  console_("error", ["boom"]);
  console_("warn", ["careful"]);

  assert.deepEqual(sent, [
    {
      method: OUTPUT_REGISTER_METHOD,
      params: {
        id: HOST_CONSOLE_ID,
        name: "Extension Host Console",
        languageId: null,
        extensionId: null,
        log: false,
      },
    },
    { method: OUTPUT_APPEND_METHOD, params: { id: HOST_CONSOLE_ID, text: "[Extension Host] hello\n" } },
    { method: OUTPUT_APPEND_METHOD, params: { id: HOST_CONSOLE_ID, text: "[Extension Host] boom\n" } },
    { method: OUTPUT_APPEND_METHOD, params: { id: HOST_CONSOLE_ID, text: "[Extension Host] careful\n" } },
  ]);
  assert.equal(
    channels.contentOf(HOST_CONSOLE_ID),
    "[Extension Host] hello\n[Extension Host] boom\n[Extension Host] careful\n",
  );
});

test("console arguments render as the extension wrote them", () => {
  const { console_, sent } = fixture();

  console_("log", [{ count: 1 }]);
  console_("log", ["a", 2, null, true]);
  console_("log", ["with stack", { __$stack: "Error\n at extension.js:1" }]);
  console_("log", ["Output omitted for a large object that exceeds the limits"]);
  console_("error", []);

  const texts = sent
    .filter((message) => message.method === OUTPUT_APPEND_METHOD)
    .map((message) => message.params.text);
  assert.deepEqual(texts, [
    '[Extension Host] {"count":1}\n',
    "[Extension Host] a 2 null true\n",
    "[Extension Host] with stack\n",
    "[Extension Host] Output omitted for a large object that exceeds the limits\n",
  ]);
});

test("a console message of another shape is ignored", () => {
  const { channels, sent } = fixture();
  channels.handlers[METHOD]({ type: "__$console", severity: "log", arguments: 42 });
  channels.handlers[METHOD]({ type: "other", severity: "log", arguments: '["x"]' });
  channels.handlers[METHOD]("not a record");
  assert.deepEqual(sent, []);
  assert.equal(channels.contentOf(HOST_CONSOLE_ID), null);
});
