import { rm, stat } from "node:fs/promises";
import * as vscode from "vscode";
import { acceptArguments, baselinePath, configValue, configuredBaseline, withBaselineKey } from "./baseline";
import { ConfigFile, readConfigFile } from "./baselineConfig";
import { newFileFormat, supportsConfigMigrate } from "./configRunner";
import { formatTwoPath } from "./configValues";
import { readEffectiveConfig } from "./effectiveConfig";
import { resolveExecutable } from "./executable";
import { pickOneProject } from "./pickFolder";
import { Project } from "./project";
import { ProjectList } from "./projectList";
import { ProjectRow } from "./projectsModel";
import { ResultsStore } from "./resultsStore";
import { Scanner } from "./scanCommand";
import { probeVersion } from "./versionProbe";

interface Located {
  root: string;
  executable: string;
  key: string;
  config: ConfigFile;
  configured: string | undefined;
  file: string;
}

export function registerBaselineCommands(projects: ProjectList, scanner: Scanner, store: ResultsStore, output: vscode.OutputChannel): vscode.Disposable[] {
  const resolve = async (row: ProjectRow | undefined, placeholder: string): Promise<Project | undefined> =>
    row === undefined ? pickOneProject(projects.projects, placeholder) : projects.find(row.key);
  return [
    vscode.commands.registerCommand("outskirts.acceptBaseline", async (row?: ProjectRow) => {
      const project = await resolve(row, "Project whose current results to accept as baseline");
      if (project !== undefined) {
        await guard(() => accept(project, scanner, store, output));
      }
    }),
    vscode.commands.registerCommand("outskirts.clearBaseline", async (row?: ProjectRow) => {
      const project = await resolve(row, "Project whose baseline to delete");
      if (project !== undefined) {
        await guard(() => clear(project, output));
      }
    }),
  ];
}

async function locate(project: Project, output: vscode.OutputChannel): Promise<Located> {
  const root = project.uri.fsPath;
  const settings = vscode.workspace.getConfiguration("outskirts", project.workspaceFolder.uri);
  const executable = resolveExecutable(settings.inspect<string>("path"));
  const version = await probeVersion(executable, root);
  const effective = await readEffectiveConfig(executable, root, settings.get<string[]>("arguments", []), version.state === "found" ? version.version : undefined, (line) => {
    output.appendLine(line);
  });
  if ("error" in effective) {
    throw effective.error;
  }
  const config = await readConfigFile(root);
  const configured = effective.values === undefined ? undefined : configuredBaseline(effective.values);
  const key = effective.values?.format === 2 ? formatTwoPath("baseline") : "baseline";
  return { root, executable, key, config, configured, file: baselinePath(root, configured) };
}

async function accept(project: Project, scanner: Scanner, store: ResultsStore, output: vscode.OutputChannel): Promise<void> {
  const located = await locate(project, output);
  const shown = configValue(located.root, located.file);
  if (located.configured === undefined && (await exists(located.file))) {
    const replace = "Replace";
    const choice = await vscode.window.showWarningMessage(
      `${shown} already exists and is not the baseline of the configuration. Replace it with the current results of ${project.name}?`,
      { modal: true },
      replace,
    );
    if (choice !== replace) {
      return;
    }
  }
  const written = await scanner.scanWith([project], { arguments: acceptArguments(located.file), skipBuild: store.all().has(project.key) });
  if (!written) {
    return;
  }
  if (located.configured !== undefined) {
    await scanner.scanWith([project], { skipBuild: true });
    return;
  }
  const use = `Use it in ${located.config.name}`;
  const choice = await vscode.window.showInformationMessage(
    `The results of ${project.name} are recorded in ${shown}. Scans hide them once ${located.config.name} names it as baseline.`,
    use,
  );
  if (choice === use) {
    await writeBaselineKey(located, configValue(located.root, located.file));
    await scanner.scanWith([project], { skipBuild: true });
  }
}

async function clear(project: Project, output: vscode.OutputChannel): Promise<void> {
  const located = await locate(project, output);
  const shown = configValue(located.root, located.file);
  if (!(await exists(located.file))) {
    void vscode.window.showInformationMessage(`${project.name} has no baseline file (${shown}).`);
    return;
  }
  const remove = "Delete";
  const removeBoth = `Delete and Remove from ${located.config.name}`;
  const buttons = located.configured === undefined ? [remove] : [remove, removeBoth];
  const detail = located.configured === undefined ? undefined : `Delete alone keeps ${located.key}: ${located.configured} in ${located.config.name}, and the next scan will fail until the file exists again.`;
  const choice = await vscode.window.showWarningMessage(`Delete the baseline ${shown} of ${project.name}?`, { modal: true, detail }, ...buttons);
  if (choice === undefined) {
    return;
  }
  await rm(located.file);
  if (choice === removeBoth) {
    await writeBaselineKey(located, undefined);
  }
}

async function writeBaselineKey(located: Located, value: string | undefined): Promise<void> {
  const config = await readConfigFile(located.root);
  const uri = vscode.Uri.file(config.path);
  if (vscode.workspace.textDocuments.some((document) => document.uri.fsPath === uri.fsPath && document.isDirty)) {
    throw new Error(`${config.name} has unsaved changes in an editor. Save or revert them, then try again.`);
  }
  const format = config.text === undefined ? await newFileFormat(supportsConfigMigrate(located.executable, located.root)) : 1;
  const updated = withBaselineKey(config.text, format, value);
  if (updated !== config.text) {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(updated, "utf8"));
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function guard(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
  }
}
