import assert from "node:assert/strict";
import test from "node:test";

import { NID } from "@ttyx/vscode-protocol";

import {
  connectFacade,
  connectSession,
  fixtureExtension,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

async function started(t, options) {
  const fixture = await startRelayFixture(t, options);
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  const result = await session.session;
  await facade.paired;
  const exthost = await waitFor(() => fixture.runtime.exthosts[0], {
    message: "an extension host connection",
  });
  return { fixture, root, session, facade, exthost, result };
}

test("a session opens a management connection, an extension host and a trusted workspace root", async (t) => {
  const { fixture, root, session, facade, exthost, result } = await started(t, {
    settings: JSON.stringify({ "fixture.setting": "from-user-data" }),
  });

  assert.equal(result.root, root);
  assert.equal(result.folder.scheme, "vscode-remote");
  assert.equal(result.folder.authority, fixture.runtime.authority);
  assert.equal(result.folder.path, root);
  assert.deepEqual(await facade.paired, { root });

  const context = fixture.runtime.managementCalls.find(
    (call) => call.kind === "context",
  );
  assert.deepEqual(context.context, {
    clientId: "renderer",
    remoteAuthority: fixture.runtime.authority,
  });
  assert.deepEqual(
    fixture.runtime.managementCalls
      .filter((call) => call.kind === "call")
      .map((call) => `${call.channelName}.${call.name}`),
    [
      "remoteextensionsenvironment.getEnvironmentData",
      "remoteExtensionsScanner.whenExtensionsReady",
      "remoteExtensionsScanner.scanExtensions",
    ],
  );

  assert.equal(exthost.startParams.env.TTYX_LSP_FACADE, fixture.relay.address);
  assert.equal(exthost.initData.version, "1.151.0");
  assert.equal(exthost.initData.remote.authority, fixture.runtime.authority);
  assert.equal(exthost.initData.remote.isRemote, true);
  assert.equal(exthost.initData.workspace.name, "workspace");
  assert.deepEqual(exthost.initData.extensions.myExtensions, [
    "fixture.language",
  ]);
  assert.deepEqual(
    exthost.initData.extensions.activationEvents["fixture.language"],
    ["*"],
  );

  const workspace = await waitFor(
    () => exthost.calls.find((call) => call.method === "$initializeWorkspace"),
    { message: "the workspace call" },
  );
  assert.equal(workspace.name, "ExtHostWorkspace");
  assert.equal(workspace.args[1], true);
  assert.equal(workspace.args[0].folders.length, 1);
  assert.equal(workspace.args[0].folders[0].uri.path, root);
  assert.equal(
    workspace.args[0].folders[0].uri.authority,
    fixture.runtime.authority,
  );

  const configuration = await waitFor(
    () =>
      exthost.calls.find((call) => call.method === "$initializeConfiguration"),
    { message: "the configuration call" },
  );
  const models = configuration.args[0];
  assert.equal(models.defaults.contents.fixture.setting, "contributed-default");
  assert.equal(models.userRemote.contents.fixture.setting, "from-user-data");
  assert.deepEqual(models.configurationScopes, []);
  assert.equal(models.folders[0][0].path, root);

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("an extension the browser kind hosts is left to ttyx's app", async (t) => {
  const { exthost } = await started(t, {
    runtimeOptions: {
      extensions: (authority) => [
        fixtureExtension(authority),
        {
          identifier: { value: "fixture.browser" },
          name: "browser",
          publisher: "fixture",
          version: "1.0.0",
          activationEvents: ["onStartupFinished"],
          extensionKind: ["ui"],
          browser: "./out/browser.js",
          main: "./out/node.js",
          contributes: {
            configuration: {
              title: "Browser",
              properties: {
                "browser.setting": { type: "string", default: "from-browser" },
              },
            },
          },
        },
      ],
    },
  });

  assert.deepEqual(exthost.initData.extensions.myExtensions, [
    "fixture.language",
  ]);
  assert.deepEqual(
    exthost.initData.extensions.allExtensions.map(
      (extension) => extension.identifier.value,
    ),
    ["fixture.language"],
  );
  assert.equal(
    exthost.initData.extensions.activationEvents["fixture.browser"],
    undefined,
  );

  const configuration = await waitFor(
    () =>
      exthost.calls.find((call) => call.method === "$initializeConfiguration"),
    { message: "the configuration call" },
  );
  assert.equal(
    configuration.args[0].defaults.contents.browser.setting,
    "from-browser",
  );
});

test("an absent settings file starts the session with defaults and reports it", async (t) => {
  const { fixture, exthost } = await started(t);
  const configuration = await waitFor(
    () =>
      exthost.calls.find((call) => call.method === "$initializeConfiguration"),
    { message: "the configuration call" },
  );
  assert.deepEqual(Object.keys(configuration.args[0].userRemote.contents), []);
  assert.equal(
    configuration.args[0].defaults.contents.fixture.setting,
    "contributed-default",
  );
  assert.match(fixture.logs.join("\n"), /User\/settings\.json/);
});

test("an unparsable settings file starts the session with defaults and reports it", async (t) => {
  const { fixture, exthost } = await started(t, { settings: "{ not json" });
  const configuration = await waitFor(
    () =>
      exthost.calls.find((call) => call.method === "$initializeConfiguration"),
    { message: "the configuration call" },
  );
  assert.deepEqual(Object.keys(configuration.args[0].userRemote.contents), []);
  assert.match(fixture.logs.join("\n"), /User\/settings\.json/);
});

for (const [name, runtimeOptions, reason] of [
  ["a refused upgrade", { refuseUpgrade: true }, /upgrade refused/],
  [
    "a refused management connection",
    { refuseManagement: true },
    /refused the management connection/,
  ],
]) {
  test(`${name} ends the session with a reason and starts no extension host`, async (t) => {
    const fixture = await startRelayFixture(t, { runtimeOptions });
    const session = connectSession(fixture.relay.address, fixture.workspace);
    await assert.rejects(
      session.session,
      /session rejected|the connection closed/,
    );
    const exit = await session.client.waitFor(
      (message) => message.method === "ttyx/exit",
    );
    assert.match(exit.params.reason, reason);
    await session.client.whenClosed();
    assert.equal(fixture.runtime.exthosts.length, 0);
    assert.equal(fixture.relay.sessions.size, 0);
  });
}

test("a startup timeout carries the extension host's last lines from the relay's channel", async (t) => {
  const file = {
    $mid: 1,
    scheme: "ttyx-log",
    authority: "",
    path: "/fixture/logs/remoteexthost.log",
    query: "",
    fragment: "",
  };
  const fixture = await startRelayFixture(t, {
    relayOptions: { timeouts: { startup: 500 } },
    runtimeOptions: {
      // The host logs a line, then stops reading: the relay's next call is
      // never acknowledged and times out. The hook stays pending so the
      // fixture makes no further calls of its own.
      exthostStarted: (record) => {
        record.wire.pause();
        void record.rpc
          .call(NID.MainThreadLogger, "$createLogger", [
            file,
            { id: "remoteexthost", name: "Extension Host (Remote)" },
          ])
          .catch(() => {});
        void record.rpc
          .call(NID.MainThreadLogger, "$log", [
            file,
            [[3, "Extension host stalled on purpose"]],
          ])
          .catch(() => {});
        return new Promise(() => {});
      },
    },
  });
  const session = connectSession(fixture.relay.address, fixture.workspace);
  t.after(() => session.client.close());
  session.session.catch(() => {});
  const exited = await session.client.waitFor(
    (message) => message.method === "ttyx/exit",
  );
  assert.match(exited.params.reason, /Extension host stalled on purpose/);
});
