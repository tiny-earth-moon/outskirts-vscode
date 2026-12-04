import { createOptionalView } from "./optionalView";
import * as vscode from "vscode";
import { AgentRegistry } from "./agentRegistry";
import { newSinceBaselineText } from "./baseline";
import { registerBaselineCommands } from "./baselineCommands";
import { registerConfigEditor } from "./configEditor";
import { bindDiagnostics, followSeverity, severityOverrides } from "./diagnostics";
import { FolderNode, viewState } from "./folderModel";
import { registerFixWithAgent } from "./fixWithAgent";
import { ErrorNode, isFolderNode } from "./folderTree";
import { fixCommands } from "./scanError";
import { registerIgnoreActions } from "./ignoreActions";
import { OptionsView, createOptionsView } from "./optionsView";
import { pickScanTargets } from "./pickFolder";
import { Project } from "./project";
import { ProjectList } from "./projectList";
import { ProjectRow } from "./projectsModel";
import { ProjectsTreeProvider } from "./projectsTree";
import { registerResultsFilter } from "./resultsFilterCommands";
import { ResultsStore } from "./resultsStore";
import { ResultsTreeProvider } from "./resultsTree";
import { Scanner } from "./scanCommand";
import { watchSaves } from "./scanOnSave";
import { watchStaleFiles } from "./staleWatcher";
import { createStatusBar } from "./statusBar";
import { GroupBy } from "./treeModel";
import { registerWalkthrough } from "./walkthrough";

export interface OutskirtsApi {
  readonly tree: ResultsTreeProvider;
  readonly ready: Promise<void>;
  readonly options: OptionsView;
  readonly testing?: TestingApi;
}

export interface TestingApi {
  readonly setAgentSearchPath: (directories: readonly string[] | undefined) => void;
}

type FolderTarget = FolderNode | vscode.Uri;

export function activate(context: vscode.ExtensionContext): OutskirtsApi {
  const collection = vscode.languages.createDiagnosticCollection("outskirts");
  const output = vscode.window.createOutputChannel("outskirts");
  const store = new ResultsStore();
  const projects = new ProjectList();
  const agents = new AgentRegistry();
  let viewsVisible = (): boolean => false;
  const scanner = new Scanner(store, output, () => viewsVisible());
  const tree = new ResultsTreeProvider(store, () => projects.infos, () => scanner.scanning, Date.now, () => scanner.failed);
  const statusBar = createStatusBar(store, scanner, () => projects.infos);
  const setContext = (key: string, value: unknown): void => {
    void vscode.commands.executeCommand("setContext", `outskirts.${key}`, value);
  };
  const groupBy = (mode: GroupBy): void => {
    tree.groupBy = mode;
    setContext("groupBy", mode);
    options.refresh();
  };
  const options = createOptionsView(projects, scanner, { get: () => tree.groupBy, set: groupBy }, agents);
  const resultsView = vscode.window.createTreeView("outskirts.results", { treeDataProvider: tree, showCollapseAll: true });
  const updateState = (): void => {
    setContext("state", viewState(projects.infos, store.all(), scanner.failed));
    setContext("hasResults", store.total > 0);
    resultsView.description = newSinceBaselineText(store.total, [...scanner.baselined].some((key) => store.all().has(key)));
    tree.refresh();
  };
  const target = (node: FolderTarget | undefined): Project | undefined => {
    if (node === undefined) {
      return undefined;
    }
    return projects.find(node instanceof vscode.Uri ? node.toString() : node.key);
  };
  const scanPicked = async (preselect: boolean): Promise<void> => {
    if (scanner.running) {
      void vscode.window.showWarningMessage("A scan is already running.");
      return;
    }
    const active = vscode.window.activeTextEditor?.document.uri;
    const preselected = preselect && active !== undefined ? projects.containing(active) : undefined;
    const picked = await pickScanTargets(projects.projects, preselected);
    if (picked !== undefined) {
      await scanner.scan(picked);
    }
  };
  const projectsTree = new ProjectsTreeProvider(store, () => projects.projects, () => scanner.scanning, () => scanner.failed, () => scanner.baselined);
  const projectsView = createOptionalView(
    () => vscode.window.createTreeView("outskirts.projects", { treeDataProvider: projectsTree }),
    (error) => {
      output.appendLine(`Projects view unavailable: ${error instanceof Error ? error.message : String(error)}`);
      void vscode.window
        .showWarningMessage("outskirts was updated: reload the window to show its Projects view.", "Reload Window")
        .then((choice) => (choice === undefined ? undefined : vscode.commands.executeCommand("workbench.action.reloadWindow")));
    },
  );
  viewsVisible = () => resultsView.visible || projectsView?.visible === true;
  const errorProject = (node: ErrorNode | undefined): Project | undefined => (node === undefined ? undefined : projects.find(node.key));
  const rowProject = (row: ProjectRow | undefined): Project | undefined => (row === undefined ? undefined : projects.find(row.key));
  const loggedSeverity = new Set<string>();
  const logSeverityOnce = (message: string): void => {
    if (!loggedSeverity.has(message)) {
      loggedSeverity.add(message);
      output.appendLine(message);
    }
  };
  const diagnostics = bindDiagnostics(collection, store, (key) => severityOverrides(projects.find(key)?.workspaceFolder.uri, logSeverityOnce));
  groupBy(initialGroupBy());
  const ready = projects.refresh();
  context.subscriptions.push(
    collection,
    output,
    scanner,
    tree,
    projects,
    statusBar,
    diagnostics,
    followSeverity(store, () => projects.projects, () => {
      diagnostics.render();
      options.refresh();
    }),
    watchStaleFiles(store, (key) => projects.find(key)?.uri.fsPath),
    watchSaves(store, scanner, (key) => projects.find(key), (uri) => projects.containing(uri)),
    store.onDidChange(updateState),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("outskirts.groupBy")) {
        groupBy(initialGroupBy());
      }
    }),
    projects.onDidChange(() => {
      store.retain(projects.infos.map((folder) => folder.key));
      scanner.cancelRemoved((key) => projects.find(key) !== undefined);
      updateState();
      statusBar.update();
    }),
    scanner.onDidChangeRunning((running) => {
      setContext("scanning", running);
      tree.refresh();
    }),
    options,
    agents,
    ...registerFixWithAgent(store, projects, agents),
    ...registerIgnoreActions(store),
    ...registerBaselineCommands(projects, scanner, store, output),
    registerConfigEditor(context.extensionUri, projects, context.workspaceState),
    resultsView,
    ...registerWalkthrough(context),
    ...registerResultsFilter(tree, store, resultsView, context.workspaceState),
    resultsView.onDidChangeSelection((event) => {
      const node = event.selection.at(0);
      if (node !== undefined && isFolderNode(node)) {
        options.select(node.key);
      }
    }),
    vscode.commands.registerCommand("outskirts.scan", () => scanPicked(true)),
    vscode.commands.registerCommand("outskirts.scanView", () => scanPicked(false)),
    vscode.commands.registerCommand("outskirts.scanFolder", async (node?: FolderTarget) => {
      const project = target(node);
      if (project !== undefined) {
        await scanner.scan([project]);
      }
    }),
    vscode.commands.registerCommand("outskirts.refresh", () => projects.refresh()),
    vscode.commands.registerCommand("outskirts.cancel", () => {
      scanner.cancel();
    }),
    vscode.commands.registerCommand("outskirts.clear", () => {
      scanner.forgetAll();
      store.clearAll();
      updateState();
      statusBar.update();
    }),
    vscode.commands.registerCommand("outskirts.openOutput", () => {
      output.show();
    }),
    vscode.commands.registerCommand("outskirts.scanAgain", async (node?: ErrorNode) => {
      const project = errorProject(node);
      if (project !== undefined) {
        await scanner.scan([project]);
      }
    }),
    vscode.commands.registerCommand("outskirts.fixScanError", async (node?: ErrorNode) => {
      const fixes = node?.scanError.fixes ?? [];
      if (node === undefined || fixes.length === 0) {
        return;
      }
      const picked = fixes.length === 1
        ? fixes[0]
        : (await vscode.window.showQuickPick(fixes.map((fix) => ({ label: fixCommands[fix].label, fix })), { title: "Fix the scan" }))?.fix;
      if (picked !== undefined) {
        const fix = fixCommands[picked];
        await vscode.commands.executeCommand(fix.command, ...fix.arguments(node.key));
      }
    }),
    vscode.commands.registerCommand("outskirts.clearFolder", (node?: FolderTarget) => {
      const project = target(node);
      if (project !== undefined) {
        scanner.forget(project.key);
        store.clear(project.key);
        updateState();
        statusBar.update();
      }
    }),
    vscode.commands.registerCommand("outskirts.groupByFile", () => {
      groupBy("file");
    }),
    vscode.commands.registerCommand("outskirts.groupByKind", () => {
      groupBy("kind");
    }),
    projectsTree,
    ...(projectsView === undefined ? [] : [projectsView]),
    store.onDidChange(() => { projectsTree.refresh(); }),
    projects.onDidChange(() => { projectsTree.refresh(); }),
    scanner.onDidChangeRunning(() => { projectsTree.refresh(); }),
    vscode.commands.registerCommand("outskirts.scanProject", async (row?: ProjectRow) => {
      const project = rowProject(row);
      if (project !== undefined) {
        await scanner.scan([project]);
      }
    }),
    vscode.commands.registerCommand("outskirts.scanAll", () => scanner.scan(projects.projects)),
    vscode.commands.registerCommand("outskirts.clearProject", (row?: ProjectRow) => {
      const project = rowProject(row);
      if (project !== undefined) {
        scanner.forget(project.key);
        store.clear(project.key);
        projectsTree.refresh();
        statusBar.update();
      }
    }),
    vscode.commands.registerCommand("outskirts.openConfiguration", async (row?: ProjectRow) => {
      const project = rowProject(row);
      if (project !== undefined) {
        await vscode.commands.executeCommand("outskirts.editConfiguration", project);
      }
    }),
    vscode.commands.registerCommand("outskirts.revealProject", async (row?: ProjectRow) => {
      if (row === undefined) {
        return;
      }
      options.select(row.key);
      const node = tree.getChildren().find((child) => isFolderNode(child) && child.key === row.key);
      if (node === undefined) {
        await vscode.commands.executeCommand("outskirts.results.focus");
        return;
      }
      await resultsView.reveal(node, { select: true, focus: true, expand: true });
    }),
    vscode.commands.registerCommand("outskirts.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "@ext:tiny-earth-moon.outskirts"),
    ),
  );
  const testing: TestingApi | undefined =
    context.extensionMode === vscode.ExtensionMode.Test
      ? { setAgentSearchPath: (directories) => { agents.setSearchPath(directories); } }
      : undefined;
  return { tree, ready, options, testing };
}

export function deactivate(): void {}

function initialGroupBy(): GroupBy {
  return vscode.workspace.getConfiguration("outskirts").get<string>("groupBy") === "kind" ? "kind" : "file";
}
