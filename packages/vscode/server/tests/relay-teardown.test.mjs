import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import {
  connectFacade,
  connectSession,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

async function paired(t) {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await session.session;
  await facade.paired;
  const exthost = await waitFor(() => fixture.runtime.exthosts[0], {
    message: "an extension host connection",
  });
  const management = fixture.runtime.managementConnections[0];
  return { fixture, session, facade, exthost, management };
}

async function assertEnded(
  { fixture, session, facade, exthost, management },
  reason,
) {
  if (reason) {
    const exit = await session.client.waitFor(
      (message) => message.method === "ttyx/exit",
    );
    assert.match(exit.params.reason, reason);
  }
  await session.client.whenClosed();
  await facade.client.whenClosed();
  await waitFor(() => exthost.closed, {
    message: "the extension host connection to close",
  });
  await waitFor(() => management.closed, {
    message: "the management connection to close",
  });
  await waitFor(() => exthost.socket.destroyed, {
    message: "the extension host socket to be destroyed",
  });
  assert.equal(fixture.relay.sessions.size, 0);
  const connections = fixture.runtime.connections.length;
  const exthosts = fixture.runtime.exthosts.length;
  await delay(150);
  assert.equal(fixture.runtime.connections.length, connections);
  assert.equal(fixture.runtime.exthosts.length, exthosts);
}

test("closing the editor connection ends the session and its extension host", async (t) => {
  const running = await paired(t);
  running.session.client.close();
  await assertEnded(running);
});

test("closing the facade connection ends the session and its extension host", async (t) => {
  const running = await paired(t);
  running.facade.client.close();
  await assertEnded(running, /language facade disconnected/);
});

test("closing the runtime management connection ends the session and its extension host", async (t) => {
  const running = await paired(t);
  running.management.wire.dispose();
  await assertEnded(running, /closed the management connection/);
});

test("closing the extension host connection ends the session and leaves no connection", async (t) => {
  const running = await paired(t);
  running.exthost.wire.dispose();
  await assertEnded(running, /extension host connection closed/);
});
