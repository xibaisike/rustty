import { expect, test } from '@playwright/test';
import { createSession, typeInTerminal, waitForTerminalConnected } from './helpers';

test.setTimeout(90_000);

// Start each test from a clean server-side session list.
test.beforeEach(async ({ request }) => {
  const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of data.sessions || []) {
      await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
});

interface WireSnapshot {
  state: string;
  sessions: Array<{
    name: string;
    state: string;
    processes: Array<{ pid: number; ppid?: number; command: string; cwd?: string }>;
    listeners: Array<{ protocol: string; localAddress: string; localPort: number; pid: number; command?: string }>;
  }>;
}

async function snapshot(request: any): Promise<WireSnapshot> {
  const res = await request.get('/api/sessions/processes');
  expect(res.ok()).toBe(true);
  return res.json();
}

test.describe('Process/port inspection', () => {
  test('session-owned process and listeners appear only under their session, in the API and the Info panel', async ({ page, request }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'svc');
    await page.getByRole('button', { name: 'svc', exact: true }).click();
    await waitForTerminalConnected(page);

    // UDP listener in the background, then a foreground TCP server — both
    // are children of the svc session's PTY tree.
    await typeInTerminal(page, 'python3 -c "import socket,time; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((\'127.0.0.1\', 18329)); time.sleep(600)" &');
    await page.keyboard.press('Enter');
    await typeInTerminal(page, 'python3 -m http.server 18328 --bind 127.0.0.1');
    await page.keyboard.press('Enter');

    // The all-session snapshot reports the process record and both sockets
    // under svc once polling catches up.
    await expect
      .poll(
        async () => {
          const data = await snapshot(request);
          const svc = data.sessions.find(g => g.name === 'svc');
          const ports = (svc?.listeners ?? []).map(l => l.localPort).sort();
          return ports.join(',');
        },
        { timeout: 20_000 },
      )
      .toContain('18328');

    const running = await snapshot(request);
    expect(running.state).toBe('ready');
    const svcRunning = running.sessions.find(g => g.name === 'svc')!;
    expect(svcRunning.state).toBe('running');

    // Process record: the python server is part of the session tree.
    const python = svcRunning.processes.find(p => p.command.includes('http.server 18328'));
    expect(python).toBeTruthy();
    expect(python!.pid).toBeGreaterThan(0);

    const tcp = svcRunning.listeners.find(l => l.localPort === 18328)!;
    expect(tcp.protocol).toBe('tcp');
    expect(tcp.localAddress).toBe('127.0.0.1');
    const udp = svcRunning.listeners.find(l => l.localPort === 18329)!;
    expect(udp.protocol).toBe('udp');
    expect(udp.localAddress).toBe('127.0.0.1');

    // A second session gets its own unrelated tree — the server and its
    // sockets stay confined to svc.
    await createSession(page, 'other');
    await page.getByRole('button', { name: 'other', exact: true }).click();
    // Attaching mounts the terminal and spawns the PTY lazily; the snapshot
    // transitioning to "running" proves the attach succeeded.
    await expect
      .poll(
        async () => (await snapshot(request)).sessions.find(g => g.name === 'other')?.state,
        { timeout: 15_000 },
      )
      .toBe('running');

    const confined = await snapshot(request);
    const other = confined.sessions.find(g => g.name === 'other')!;
    expect(other.processes.every(p => !p.command.includes('http.server'))).toBe(true);
    expect(other.listeners.some(l => l.localPort === 18328 || l.localPort === 18329)).toBe(false);

    // Info panel: the Ports section of the active session (svc) lists both
    // listeners with protocol and owning process. The info sections follow
    // the active session id, not the focused terminal widget.
    await page.getByRole('button', { name: 'svc', exact: true }).click();
    await expect(page.getByRole('button', { name: 'svc', exact: true })).toBeVisible();
    const ports = page.locator('[data-section=\"ports\"]');
    await expect(ports).toContainText('TCP', { timeout: 15_000 });
    await expect(ports).toContainText('127.0.0.1:18328');
    await expect(ports).toContainText('UDP');
    await expect(ports).toContainText('127.0.0.1:18329');
    await expect(ports).toContainText('http.server');

    // The Processes section renders the session's current tree.
    const processes = page.locator('[data-section=\"processes\"]');
    await expect(processes).toContainText('http.server', { timeout: 15_000 });

    // Switching focus confines both sections to the newly active session.
    await page.getByRole('button', { name: 'other', exact: true }).click();
    await expect(ports).not.toContainText('18328', { timeout: 15_000 });
    await expect(processes).not.toContainText('http.server');
  });
});
