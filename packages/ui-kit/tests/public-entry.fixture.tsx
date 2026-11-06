// Consumer-side fixture for the kit's public entry (change add-ui-kit task
// 4.11). Compiled by `npm run typecheck` exactly as a consuming Vite app would
// compile it, so every documented export has to resolve and type-check.

import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  type ChangeDescriptor,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  type CommitState,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  cn,
  type DeviceInfo,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  describeChange,
  dropdownTriggerVariants,
  ErrorBoundary,
  type FileNode,
  FilePathHeader,
  type FileStatusFlag,
  FileTree,
  FileTreeOverflowMenu,
  FileTreeRow,
  type FileTreeRowAction,
  FileTreeRowMenu,
  FileView,
  type FileViewState,
  Form,
  FormActions,
  FormField,
  type FormFieldProps,
  FormMessage,
  type GitChange,
  type GitChangeAction,
  GitChangeRow,
  type GitChangeState,
  GitChangesPanel,
  GitCleanState,
  GitCommitBox,
  GitDiscoveryErrorState,
  GitNoRepositoryState,
  GitView,
  getDeviceInfo,
  Icon,
  type IconName,
  Input,
  iconSpriteData,
  isRightToLeft,
  NumberInput,
  OverlayScrollbar,
  Radio,
  type RepositoryState,
  ScrollableOverlay,
  ScrollShadow,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Slot,
  Switch,
  Tab,
  Tabs,
  Textarea,
  Toaster,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
  UiKitProvider,
  type UiKitStringOverrides,
  useConfirmDialog,
  useDeviceInfo,
  useFormField,
  useIsRightToLeft,
  useUiKitAlwaysShowScrollbars,
  useUiKitDirection,
  useUiKitStrings,
} from "@ttyx/ui-kit";
import styles from "@ttyx/ui-kit/styles.css";
import * as React from "react";

const overrides: UiKitStringOverrides = {
  close: "Fermer",
  errorBoundary: { title: "Oups" },
  fileView: { treeLabel: "Fichiers" },
  gitView: { staged: "Précommité" },
};

const fieldDefaults: FormFieldProps = { label: "Session name", required: true };

function FieldHint() {
  const field = useFormField();
  return (
    <span className="typography-meta">{field?.controlId ?? "no field"}</span>
  );
}

export function ConsumerFixture() {
  const strings = useUiKitStrings();
  const direction = useUiKitDirection();
  const rtl = useIsRightToLeft();
  const alwaysShowScrollbars = useUiKitAlwaysShowScrollbars();
  const device: DeviceInfo = useDeviceInfo();
  const { confirm, dialog } = useConfirmDialog();
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const [checked, setChecked] = React.useState(false);
  const [number, setNumber] = React.useState(1);
  const [color, setColor] = React.useState("amber");

  return (
    <UiKitProvider strings={overrides} direction={direction}>
      <ErrorBoundary>
        <Button variant="outline" size="sm" onClick={() => toast("Saved")}>
          <Icon name="check" />
          {strings.close}
        </Button>
        <Button asChild variant="chip">
          <a href="/sessions">Sessions</a>
        </Button>
        <span
          className={cn(
            "p-2",
            buttonVariants({ size: "xs" }),
            dropdownTriggerVariants({ size: "mobile" }),
          )}
        >
          merged
        </span>
        <Slot className="text-muted-foreground">
          <span>slotted</span>
        </Slot>
        <Form className="w-80" onSubmit={(event) => event.preventDefault()}>
          <FormField
            {...fieldDefaults}
            description="Shown in the sidebar."
            error={undefined}
          >
            <Input inputSize="compact" defaultValue="ttyx-1" />
          </FormField>
          <FieldHint />
          <FormActions>
            <Button type="submit">Save</Button>
          </FormActions>
        </Form>
        <FormMessage>Standalone message</FormMessage>
        <Card>
          <CardContent className="flex flex-col gap-2">
            <Input inputSize="compact" aria-label="Filter" />
            <Textarea simple aria-label="Notes" />
            <Checkbox
              checked={checked}
              onChange={setChecked}
              ariaLabel="Watch"
            />
            <Radio
              checked={checked}
              onChange={() => setChecked(!checked)}
              ariaLabel="Fast"
            />
            <Switch
              checked={checked}
              onCheckedChange={setChecked}
              aria-label="Verbose"
            />
            <Tabs defaultValue="a" size="xs" overflow="fade" className="w-40">
              <Tab value="a">Alpha</Tab>
              <Tab value="b">Beta</Tab>
            </Tabs>
            <NumberInput
              value={number}
              onValueChange={setNumber}
              min={0}
              max={10}
              step={1}
            />
            <Skeleton className="h-4 w-32" />
            <Select value={color} onValueChange={setColor}>
              <SelectTrigger aria-label="Color">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="amber">Amber</SelectItem>
              </SelectContent>
            </Select>
            <ScrollableOverlay useScrollShadow scrollShadowSize={20}>
              <div>tall content</div>
            </ScrollableOverlay>
            <ScrollShadow size={32}>content</ScrollShadow>
            <div ref={overlayRef} className="relative h-16 overflow-hidden">
              <OverlayScrollbar
                containerRef={overlayRef}
                alwaysVisible={alwaysShowScrollbars}
                minThumbSize={28}
                hideDelayMs={800}
                className="p-0"
                disableHorizontal
                userIntentOnly
                verticalTrackStart={4}
              />
            </div>
          </CardContent>
        </Card>

        <Collapsible>
          <CollapsibleTrigger>Section</CollapsibleTrigger>
          <CollapsibleContent>inside</CollapsibleContent>
        </Collapsible>

        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>hint</span>
            </TooltipTrigger>
            <TooltipContent showArrow>Tip</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost">Actions</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem
              onSelect={() =>
                void confirm({
                  title: "Delete?",
                  message: "Now",
                  action: "Delete",
                })
              }
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <ContextMenu>
          <ContextMenuTrigger>
            <div>right-click</div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem>Copy</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>

        <Dialog>
          <DialogTrigger asChild>
            <Button>Open</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Title</DialogTitle>
              <DialogDescription>Body</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button>OK</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {dialog}

        <Command>
          <CommandInput placeholder="Search" />
          <CommandList>
            <CommandEmpty>Nothing</CommandEmpty>
            <CommandGroup heading="Group">
              <CommandItem value="one">One</CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>

        <SurfaceFixture />

        <Toaster position="bottom-right" />
      </ErrorBoundary>
      <span className="sr-only">
        {device.deviceType}
        {rtl ? "rtl" : "ltr"}
        {styles ? "" : ""}
      </span>
    </UiKitProvider>
  );
}

/** Every name in the generated sprite is a legal `IconName`. */
export const spriteNames: IconName[] = Object.keys(
  iconSpriteData,
) as IconName[];

/** The device helper works outside React too. */
export const outsideReact: DeviceInfo = getDeviceInfo();

/** The DOM-level direction read works outside React too. */
export function directionOf(element: Element): boolean {
  return isRightToLeft(element);
}

/**
 * The surface layer (change add-file-git-surfaces, task 5.1): every exported
 * surface and composable part resolves from the entry alone, with the data
 * models typed from the same import.
 */
const FILE_NODES: readonly FileNode[] = [
  {
    path: "src",
    name: "src",
    type: "directory",
    badge: { modified: 1, added: 0 },
    children: [
      {
        path: "src/a.ts",
        name: "a.ts",
        type: "file",
        status: "git-modified" satisfies FileStatusFlag,
      },
    ],
  },
];

const CHANGES: readonly GitChange[] = [
  {
    path: "src/a.ts",
    states: ["unstaged" satisfies GitChangeState, "staged"],
    index: "M",
    working_dir: "M",
    additions: 4,
    deletions: 1,
  },
];

const TREE_STATE: FileViewState = { status: "ready" };
const COMMIT: CommitState = { status: "blocked", reason: "Nothing staged" };
const REPOSITORY: RepositoryState = {
  state: "ready",
  repository: "ttyx",
  branch: "main",
  ahead: 1,
  behind: 0,
};
const ROW_ACTION: FileTreeRowAction = {
  id: "reveal",
  label: "Reveal",
  onSelect: () => {},
};
const CHANGE_ACTION: GitChangeAction = "stage";

function describeTheFirstChange(): ChangeDescriptor | null {
  return describeChange(CHANGES[0]);
}

function SurfaceFixture() {
  const [expanded, setExpanded] = React.useState<readonly string[]>(["src"]);
  const [message, setMessage] = React.useState("");
  const descriptor = describeTheFirstChange();

  return (
    <div className="flex h-full min-h-0 gap-2">
      <FileView
        nodes={FILE_NODES}
        expandedPaths={expanded}
        selectedPath="src/a.ts"
        state={TREE_STATE}
        path="src/a.ts"
        candidates={["docs/a.ts"]}
        rowActions={() => [ROW_ACTION]}
        onToggle={(node, open) =>
          setExpanded((current) =>
            open
              ? [...current, node.path]
              : current.filter((p) => p !== node.path),
          )
        }
        onSelect={() => {}}
        onActivate={() => {}}
        onRequestChildren={() => {}}
        onRetry={() => {}}
        onNavigate={() => {}}
        headerActions={<Button size="xs">Save</Button>}
        toolbar={<Button size="xs">Refresh</Button>}
      >
        <Input aria-label="Editor pane" />
      </FileView>

      <FilePathHeader
        path="src/a.ts"
        candidates={["docs/a.ts"]}
        rootLabel="Workspace"
        onNavigate={() => {}}
      />

      <FileTree
        nodes={FILE_NODES}
        expandedPaths={expanded}
        pendingPaths={["src"]}
        rowActions={() => [ROW_ACTION]}
      />
      <FileTreeRowMenu node={FILE_NODES[0]} actions={[ROW_ACTION]}>
        <FileTreeRow
          node={FILE_NODES[0]}
          depth={0}
          expanded
          actions={[ROW_ACTION]}
          basePaddingPx={8}
        />
      </FileTreeRowMenu>
      <FileTreeOverflowMenu
        node={FILE_NODES[0]}
        actions={[ROW_ACTION]}
        label="More actions"
      />

      <GitView
        repository={REPOSITORY}
        changes={CHANGES}
        message={message}
        commit={COMMIT}
        expandedDirectories={[]}
        pendingPaths={["src/a.ts"]}
        onMessageChange={setMessage}
        onCommit={(value) => toast(value)}
        onSelect={() => {}}
        onAction={(change, action) => toast(`${action} ${change.path}`)}
        onToggleGroup={(group, open) => toast(`${group} ${open}`)}
        onToggleDirectory={(path, open) => toast(`${path} ${open}`)}
        headerActions={<Button size="xs">Fetch</Button>}
        toolbar={<Button size="xs">Refresh</Button>}
      >
        <pre>diff</pre>
      </GitView>

      <GitChangesPanel
        changes={CHANGES}
        groups={["staged" satisfies GitChangeState]}
        expandedDirectories={["src"]}
      />
      <GitChangeRow
        change={CHANGES[0]}
        actions={[CHANGE_ACTION]}
        busy
        pendingAction={CHANGE_ACTION}
      />
      <GitCommitBox
        message={message}
        commit={COMMIT}
        onMessageChange={setMessage}
        onCommit={setMessage}
      />
      <GitNoRepositoryState onInitialize={() => {}} className="mt-2" />
      <GitDiscoveryErrorState message="Git did not answer" onRetry={() => {}} />
      <GitCleanState />

      <span className="sr-only">
        {descriptor?.code}
        {descriptor?.descriptionKey}
      </span>
    </div>
  );
}
