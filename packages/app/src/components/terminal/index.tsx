import { Component, createRef, type ChangeEvent, type DragEvent } from "react";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@ttyx/ui-kit";
import type { XtermOptions } from "./xterm";
import { Xterm } from "./xterm";
import type { StatusBarState } from "./xterm/addons/statusBar";
import type { SessionMetadata } from "./xterm/protocol/types";
import type { NavigatorState } from "./xterm/addons/osc777";
import type { DanmakuHandle, DanmakuConfig } from "./DanmakuOverlay";
import { FindBar } from "./FindBar";
import type { FindBarState } from "./xterm/searchController";
import "./xterm.scss";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import type { ITheme } from "@xterm/xterm";
import { useTerminalPalette } from "../../theme";
import { useGeneralPreferences } from "../../settings/general/store";

declare global {
  interface Window {
    danmaku: DanmakuHandle;
  }
}

interface Props extends XtermOptions {
  id: string;
  /** The resolved terminal palette; changes update xterm in place. */
  palette: ITheme;
  /** Server-pushed session context; the sole source of session cwd. */
  onSessionMetadata?: (metadata: Readonly<SessionMetadata>) => void;
  danmakuConfig?: DanmakuConfig;
}

export function SessionTerminal(
  props: Omit<Props, "palette"> & { sessionId: string },
) {
  const { publishSessionMeta } = useActiveSession();
  return (
    <ThemedTerminal
      {...props}
      onSessionMetadata={(metadata) => {
        // Threads the whole metadata frame (cwd, shell, branch) into the
        // shared active-session store; a non-null cwd keeps cwdBySession
        // (the Git panel's keying) in sync.
        publishSessionMeta(props.sessionId, metadata);
      }}
    />
  );
}

export function ThemedTerminal(props: Omit<Props, "palette">) {
  const palette = useTerminalPalette();
  const general = useGeneralPreferences();
  return (
    <Terminal
      {...props}
      palette={palette}
      termOptions={{ ...props.termOptions, ...general }}
    />
  );
}

interface State {
  modal: boolean;
  dragging: boolean;
  statusBar: StatusBarState;
  navigator: NavigatorState;
  /** Find-in-history bar state, pushed by the controller as snapshots. */
  find: FindBarState;
}

export class Terminal extends Component<Props, State> {
  private container!: HTMLElement;
  private readonly xterm: Xterm;
  private dragCounter = 0;
  private danmakuRef = createRef<DanmakuHandle>();

  constructor(props: Props) {
    super(props);
    this.state = {
      modal: false,
      dragging: false,
      statusBar: {},
      navigator: { entries: [], activeId: null },
      find: {
        open: false,
        focusRequest: 0,
        searching: false,
        activeIndex: -1,
        total: 0,
        truncated: false,
      },
    };
    this.xterm = new Xterm(
      {
        ...props,
        termOptions: {
          ...props.termOptions,
          theme: props.palette,
        },
      },
      this.showModal,
    );
    this.xterm.setStatusBarCallback((s) => {
      this.setState({ statusBar: s });
    });
    this.xterm.setSessionMetadataCallback((metadata) => {
      this.setState((prev) => ({
        statusBar: {
          ...prev.statusBar,
          cwd: metadata.cwd ?? undefined,
          gitBranch: metadata.git_branch ?? undefined,
          gitCommit: metadata.git_commit ?? undefined,
        },
      }));
      this.props.onSessionMetadata?.(metadata);
    });
    this.xterm.setNavigatorCallback((s) => this.setState({ navigator: s }));
    this.xterm.setFindStateListener((s) => this.setState({ find: s }));
  }

  override async componentDidMount() {
    await this.xterm.refreshToken();
    requestAnimationFrame(() => {
      this.xterm.open(this.container);
      this.xterm.connect();
    });
    if (this.danmakuRef.current) {
      window.danmaku = this.danmakuRef.current;
    }
  }

  override componentWillUnmount() {
    this.xterm.dispose();
  }

  override componentDidUpdate(prevProps: Props) {
    if (prevProps.palette !== this.props.palette) {
      this.xterm.setTheme(this.props.palette);
    }
    if (prevProps.termOptions !== this.props.termOptions) {
      this.xterm.updateTerminalPreferences(
        prevProps.termOptions,
        this.props.termOptions,
      );
    }
  }

  showModal = (): void => {
    this.setState({ modal: true });
  };

  sendFile = (event: ChangeEvent<HTMLInputElement>): void => {
    this.setState({ modal: false });
    const files = event.target.files;
    if (files) this.xterm.sendFile(files);
  };

  private onDragEnter = (e: DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.dragCounter++;
    if (e.dataTransfer?.types.includes("Files")) {
      this.setState({ dragging: true });
    }
  };

  private onDragOver = (e: DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  private onDragLeave = (e: DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.dragCounter--;
    if (this.dragCounter === 0) {
      this.setState({ dragging: false });
    }
  };

  private onDrop = (e: DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.dragCounter = 0;
    this.setState({ dragging: false });

    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    this.uploadFiles(files);
  };

  private uploadFiles = async (files: FileList): Promise<void> => {
    for (let i = 0; i < files.length; i++) {
      await this.uploadSingleFile(files[i]);
    }
  };

  private uploadSingleFile = async (file: File): Promise<void> => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const base64 = this.uint8ToBase64(bytes);
    const safeName = file.name.replace(/'/g, "'\\''");
    const cmd = `base64 -d > '${safeName}' << 'TTYD_UPLOAD_EOF'\n${base64}\nTTYD_UPLOAD_EOF\n`;
    this.xterm.sendData(cmd);
  };

  private uint8ToBase64(bytes: Uint8Array): string {
    const chunkSize = 8192;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
  }

  render() {
    const { id, danmakuConfig } = this.props;
    const { modal, dragging, statusBar, navigator } = this.state;

    return (
      <div id={id} className="xterm-wrapper">
        <div
          className={`xterm-container${dragging ? " xterm-dragging" : ""}`}
          ref={(el) => {
            if (el) this.container = el;
          }}
          onDragEnter={this.onDragEnter}
          onDragOver={this.onDragOver}
          onDragLeave={this.onDragLeave}
          onDrop={this.onDrop}
        >
          {dragging && (
            <div className="xterm-drop-overlay">Drop files to upload</div>
          )}
          <FindBar
            state={this.state.find}
            onQueryChange={(query, options) =>
              this.xterm.findSetQuery(query, options)
            }
            onNext={() => this.xterm.findNext()}
            onPrev={() => this.xterm.findPrev()}
            onClose={() => this.xterm.findClose()}
          />
          {/* <DanmakuOverlay ref={this.danmakuRef} config={danmakuConfig} />
          <Navigator
            state={navigator}
            onSelect={id => this.xterm.scrollToNavigatorEntry(id)}
          /> */}
          <Dialog
            open={modal}
            onOpenChange={(open) => {
              if (!open) this.setState({ modal: false });
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Upload files</DialogTitle>
                <DialogDescription>
                  Choose files to send to the terminal.
                </DialogDescription>
              </DialogHeader>
              <Button asChild className="w-full">
                <label>
                  <input
                    type="file"
                    className="sr-only"
                    multiple
                    onChange={this.sendFile}
                  />
                  Choose files…
                </label>
              </Button>
            </DialogContent>
          </Dialog>
        </div>
        {/* <StatusBar state={statusBar} /> */}
      </div>
    );
  }
}
