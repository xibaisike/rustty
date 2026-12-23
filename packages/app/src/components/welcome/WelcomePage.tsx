import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ttyx/ui-kit";
import { useCallback, useState } from "react";
import { VscAddSmall } from "react-icons/vsc";

import { createSession, openTerminalSession } from "../../dock/sessionActions";
import { useProjects } from "../../projects/ProjectsController";
import { isServerAvailable } from "../../server/endpoint";
import { ServerOfflinePane } from "../server/ServerOfflinePane";

/**
 * The workspace center before it holds a tab: start a session in a project.
 *
 * The active project is named by default and another registered project can
 * be chosen; the choice scopes the new session only — it does not change
 * which project the workspace acts on. A server that offers no projects
 * (the workspace file API is off, or an older build) gets a plain session.
 */
export function WelcomePage() {
  const offline = !isServerAvailable();
  const { projects, activeId } = useProjects();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // The project list is reconciled once per boot; the store is reactive, so
  // the overlay shows the projects as soon as that listing lands.
  const projectId = picked ?? activeId ?? projects[0]?.id ?? null;

  const handleCreate = useCallback(async () => {
    const sessionName = name.trim() || `session-${Date.now().toString(36)}`;
    setLoading(true);
    try {
      // The empty cwd is the project's own root; the server validates it
      // against the named project and records the project on the session.
      const options =
        projectId === null ? undefined : { project: projectId, cwd: "" };
      if (await createSession(sessionName, options)) {
        openTerminalSession(sessionName);
        setName("");
      }
    } finally {
      setLoading(false);
    }
  }, [name, projectId]);

  // The desktop shell's offline first screen: the dock chrome stays, and this
  // center names the one action that brings the app back.
  if (offline) return <ServerOfflinePane variant="welcome" />;

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto p-6">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-base font-medium">ttyd</h1>
          <p className="m-0 typography-meta text-muted-foreground">
            Terminal over the web
          </p>
        </div>
        <form
          className="flex flex-col gap-2"
          aria-busy={loading}
          onSubmit={(e) => {
            e.preventDefault();
            if (!loading) void handleCreate();
          }}
        >
          {projects.length > 0 ? (
            <Select value={projectId ?? undefined} onValueChange={setPicked}>
              <SelectTrigger aria-label="Project" className="w-full">
                <SelectValue>
                  {(current) =>
                    projects.find((project) => project.id === current)?.alias ??
                    current
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.alias}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Input
            type="text"
            aria-label="Session name"
            placeholder="Session name (optional)"
            value={name}
            maxLength={63}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <Button type="submit" disabled={loading}>
            <VscAddSmall />
            {loading ? "Starting…" : "New session"}
          </Button>
        </form>
        <p className="m-0 typography-micro text-muted-foreground">
          <kbd>Enter</kbd> starts the session — an empty name gets an auto name
        </p>
      </div>
    </div>
  );
}
