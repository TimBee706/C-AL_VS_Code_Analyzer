import * as vscode from 'vscode';
import * as path from 'node:path';
import { chmodSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { LanguageClient, LanguageClientOptions, ServerOptions, TransportKind } from 'vscode-languageclient/node';
import {
  CONFIG_FILE,
  createSymbolPackages,
  analyzeProject,
  firstLineOf,
  formatTextDiagnostic,
  toBuildResult,
  writeBuildReport,
  OBJECT_HEADER,
  proposeConfig,
  findUnencodable,
  loadConfig,
  PackageLockedError,
  PackagePolicyError,
  PROFILES,
  projectOverview,
  KNOWN_ANALYZERS,
  PRESETS,
  removeToolOwnedDirectory,
  RULE_ACTIONS,
  ruleCatalog,
  RuleAction,
  RuleInfo,
  symbolPackageStatus,
} from '@cal-workbench/core';
import { limitationText, OVERVIEW_ACTIONS, OverviewAction, renderOverview, WRITING_ACTIONS } from './overview-html';
import { planDefaultBuildTask } from './tasks-json';

let client: LanguageClient | undefined;
let output: vscode.LogOutputChannel;
let packageRunning = false;

const t = vscode.l10n.t;

// ---------------------------------------------------------------------------------------------
// Project roots

function projectRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .map((f) => f.uri.fsPath)
    .filter((p) => existsSync(path.join(p, CONFIG_FILE)));
}

async function pickProjectRoot(requireConfig: boolean): Promise<string | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const candidates = requireConfig ? projectRoots() : folders.map((f) => f.uri.fsPath);
  if (candidates.length === 0) {
    if (requireConfig) {
      const setup = t('Set up project');
      const choice = await vscode.window.showWarningMessage(t('No C/AL project found. A workspace folder with calconfig.json is required.'), setup);
      if (choice === setup) await vscode.commands.executeCommand('calWorkbench.setupProject');
    } else void vscode.window.showWarningMessage(t('Open the folder containing your C/AL exports first.'));
    return undefined;
  }
  if (candidates.length === 1) return candidates[0];
  const pick = await vscode.window.showQuickPick(
    candidates.map((c) => ({ label: path.basename(c), description: c, root: c })),
    { placeHolder: t('Select the C/AL project') },
  );
  return pick?.root;
}

// ---------------------------------------------------------------------------------------------
// Language assignment (UX-009): only files under a C/AL project that start with an object header

function isInsideProject(file: string): boolean {
  return projectRoots().some((r) => {
    const rel = path.relative(r, file);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

async function maybeAssignLanguage(doc: vscode.TextDocument): Promise<void> {
  if (doc.uri.scheme !== 'file' || doc.languageId === 'cal') return;
  if (doc.languageId !== 'plaintext') return;
  if (!/\.txt$/i.test(doc.uri.fsPath) || !isInsideProject(doc.uri.fsPath)) return;
  const line = doc.lineCount > 0 ? doc.lineAt(0).text : firstLineOf(doc.uri.fsPath);
  if (OBJECT_HEADER.test(line)) {
    const calDoc = await vscode.languages.setTextDocumentLanguage(doc, 'cal');
    await checkOpenEncoding(calDoc);
  }
}

// ---------------------------------------------------------------------------------------------
// Encoding safeguards (WS-008, WS-010)

const encodingWarned = new Set<string>();

function configuredEncoding(uri: vscode.Uri): string | undefined {
  return vscode.workspace.getConfiguration('files', uri).get<string>('encoding');
}

/** Code page of the C/AL project that contains the file (sources.encoding), default cp850. */
function projectEncoding(uri: vscode.Uri): 'cp850' | 'cp1252' {
  const root = projectRoots().find((r) => {
    const rel = path.relative(r, uri.fsPath);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
  return root ? loadConfig(root).config.sources.encoding : 'cp850';
}

/** Warn once per folder when C/AL files would be opened with another encoding than the project's. */
async function checkOpenEncoding(doc: vscode.TextDocument): Promise<void> {
  if (doc.languageId !== 'cal' || doc.uri.scheme !== 'file') return;
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  if (!folder || encodingWarned.has(folder.uri.toString())) return;
  const enc = configuredEncoding(doc.uri);
  const want = projectEncoding(doc.uri);
  if (enc === want) return;
  encodingWarned.add(folder.uri.toString());
  const fix = t('Use {0} for this folder', want.toUpperCase());
  const choice = await vscode.window.showWarningMessage(
    t('This C/AL project uses {0}, but this folder opens files as "{1}". Umlauts may be shown and saved incorrectly.', want.toUpperCase(), enc ?? 'utf8'),
    fix,
  );
  if (choice === fix) {
    await vscode.workspace.getConfiguration('files', folder.uri).update('encoding', want, vscode.ConfigurationTarget.WorkspaceFolder);
    void vscode.window.showInformationMessage(t('{0} set for {1}. Close and reopen open export files to reload them.', want.toUpperCase(), folder.name));
  }
}

/**
 * VS Code cannot veto a save from an extension; the live diagnostic CAL0006 warns before saving
 * and this message names the concrete loss at save time (WS-010).
 */
function warnOnSave(e: vscode.TextDocumentWillSaveEvent): void {
  const doc = e.document;
  const want = doc.languageId === 'cal' ? projectEncoding(doc.uri) : undefined;
  if (!want || configuredEncoding(doc.uri) !== want) return;
  const bad = findUnencodable(doc.getText(), want);
  if (bad.length === 0) return;
  const chars = [...new Set(bad.map((b) => b.char))].slice(0, 5).join(' ');
  const show = t('Show first occurrence');
  void vscode.window
    .showWarningMessage(t('{0} character(s) in {1} cannot be stored as {2} and are replaced when saving: {3}', bad.length, path.basename(doc.uri.fsPath), want.toUpperCase(), chars), show)
    .then(async (choice) => {
      if (choice !== show) return;
      const editor = await vscode.window.showTextDocument(doc);
      const pos = doc.positionAt(bad[0].offset);
      editor.selection = new vscode.Selection(pos, pos.translate(0, bad[0].char.length));
      editor.revealRange(new vscode.Range(pos, pos));
    });
}

// ---------------------------------------------------------------------------------------------
// Setup (J1, UX-012): preview and explicit consent before writing anything

async function setupProject(): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(t('Project setup writes files and is disabled in untrusted workspaces.'));
    return;
  }
  const root = await pickProjectRoot(false);
  if (!root) return;
  const configPath = path.join(root, CONFIG_FILE);
  if (existsSync(configPath)) {
    const open = t('Open calconfig.json');
    const choice = await vscode.window.showInformationMessage(t('This folder is already set up as a C/AL project.'), open);
    if (choice === open) await vscode.window.showTextDocument(vscode.Uri.file(configPath));
    return;
  }
  const profile = await vscode.window.showQuickPick(
    PROFILES.map((p) => ({ label: p.displayName, description: p.id, id: p.id })),
    { placeHolder: t('Which NAV version produced these exports? (required for a complete build)'), ignoreFocusOut: true },
  );
  if (!profile) return;
  const encodingPick = await vscode.window.showQuickPick(
    [
      { label: 'CP850', description: t('DOS Latin 1 (OEM) — default of C/SIDE text exports'), value: 'cp850' as const },
      { label: 'CP1252', description: t('Windows Latin 1 (ANSI) — exports converted by other tools'), value: 'cp1252' as const },
    ],
    { placeHolder: t('Encoding of the export files'), ignoreFocusOut: true },
  );
  if (!encodingPick) return;

  const { config, folders } = proposeConfig(root, profile.id);
  config.sources.encoding = encodingPick.value;
  const configText = JSON.stringify(config, null, 2) + '\n';

  // settings: add only keys that are not set yet; never rewrite an unparsable settings file
  const settingsPath = path.join(root, '.vscode', 'settings.json');
  let settings: Record<string, unknown> = {};
  let settingsWritable = true;
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    } catch {
      settingsWritable = false;
    }
  }
  const settingsAdditions: Record<string, unknown> = {};
  if (settings['files.encoding'] === undefined) settingsAdditions['files.encoding'] = encodingPick.value;
  if (settings['files.autoGuessEncoding'] === undefined) settingsAdditions['files.autoGuessEncoding'] = false;

  const preview = [
    `// ${t('Preview — nothing has been written yet.')}`,
    `// ${t('File')}: ${configPath}`,
    configText,
    settingsWritable
      ? Object.keys(settingsAdditions).length
        ? `// ${t('Keys added to')} ${settingsPath} (${t('existing settings stay unchanged')}):\n${JSON.stringify(settingsAdditions, null, 2)}`
        : `// ${settingsPath}: ${t('no changes needed')}`
      : `// ${settingsPath}: ${t('contains comments or invalid JSON and will NOT be modified. Please set "files.encoding": "cp850" yourself.')}`,
  ].join('\n');
  const doc = await vscode.workspace.openTextDocument({ language: 'jsonc', content: preview });
  await vscode.window.showTextDocument(doc, { preview: true });
  const create = t('Create');
  const choice = await vscode.window.showInformationMessage(
    t('Create calconfig.json for {0} ({1} source folder(s) detected)?', profile.id, folders.length),
    { modal: true, detail: t('Source files are never modified. Symbol packages are written to .calpackages/ later on request.') },
    create,
  );
  if (choice !== create) return;
  writeFileSync(configPath, configText, { flag: 'wx' });
  if (settingsWritable && Object.keys(settingsAdditions).length) {
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify({ ...settings, ...settingsAdditions }, null, 2) + '\n');
  }
  output.appendLine(`[setup] created ${configPath} (profile ${profile.id}, roots: ${config.sources.include.join(', ')})`);
  await startClient();
  refreshUi();
  const build = t('Create symbol packages');
  const next = await vscode.window.showInformationMessage(t('C/AL project set up. Close and reopen already open export files so they use the configured encoding.'), build);
  if (next === build) await vscode.commands.executeCommand('calWorkbench.createSymbolPackages');
}

// ---------------------------------------------------------------------------------------------
// Symbol packages (PKG-001, PKG-010)

async function offerSaveDirty(): Promise<boolean> {
  const dirty = vscode.workspace.textDocuments.filter((d) => d.isDirty && d.languageId === 'cal');
  if (dirty.length === 0) return true;
  const save = t('Save all and continue');
  const ignore = t('Continue with saved state');
  const choice = await vscode.window.showWarningMessage(
    t('{0} C/AL file(s) have unsaved changes. Symbol packages are built from the files on disk.', dirty.length),
    { modal: true },
    save,
    ignore,
  );
  if (choice === save) {
    await vscode.workspace.saveAll(false);
    return true;
  }
  return choice === ignore;
}

async function createPackages(rebuild: boolean): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(t('Writing symbol packages is disabled in untrusted workspaces.'));
    return;
  }
  if (packageRunning) {
    void vscode.window.showInformationMessage(t('Symbol packages are already being created.'));
    return;
  }
  const root = await pickProjectRoot(true);
  if (!root || !(await offerSaveDirty())) return;
  packageRunning = true;
  try {
    const outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: t('C/AL: Creating symbol packages'), cancellable: true },
      async (progress, token) => {
        const controller = new AbortController();
        token.onCancellationRequested(() => controller.abort());
        if (rebuild) {
          const loaded = loadConfig(root);
          removeToolOwnedDirectory(root, loaded.config.packages.directory);
        }
        let lastPct = 0;
        const phases: Record<string, string> = { discover: t('Discovering files'), parse: t('Reading and parsing'), index: t('Collecting declarations'), bind: t('Binding references') };
        return createSymbolPackages(root, {
          signal: controller.signal,
          onProgress: (p) => {
            const pct = p.phase === 'bind' ? 60 + (p.total ? (40 * p.done) / p.total : 0) : p.phase === 'parse' ? (p.total ? (60 * p.done) / p.total : 0) : lastPct;
            progress.report({ message: p.total ? `${phases[p.phase]} ${p.done}/${p.total}` : phases[p.phase], increment: Math.max(0, pct - lastPct) });
            lastPct = Math.max(lastPct, pct);
          },
        });
      },
    );
    const { analysis, written } = outcome;
    const c = analysis.coverage;
    const errors = analysis.diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = analysis.diagnostics.filter((d) => d.severity === 'warning').length;
    output.appendLine(
      `[packages] ${written.manifest.status}: ${c.objectsIndexed} objects from ${c.filesDiscovered} files → ${written.directory} (generation ${written.manifest.generation}); coverage ${c.status}; ${errors} errors, ${warnings} warnings`,
    );
    const problems = t('Show problems');
    const msg = t(
      'Symbol packages {0}: {1} objects from {2} files. Coverage: {3}. {4} error(s), {5} warning(s).',
      written.manifest.status === 'complete' ? t('created') : t('created (partial)'),
      c.objectsIndexed,
      c.filesDiscovered,
      c.status === 'partial' ? t('partial — see output for analysis limits') : t('complete for the supported scope'),
      errors,
      warnings,
    );
    const choice = await (errors > 0 ? vscode.window.showWarningMessage(msg, problems) : vscode.window.showInformationMessage(msg, problems));
    if (choice === problems) await vscode.commands.executeCommand('workbench.actions.view.problems');
    await client?.sendRequest('calWorkbench/reanalyze', { wait: false });
  } catch (e) {
    if ((e as Error).name === 'AnalysisCancelledError' || (e as Error).message === 'cancelled') {
      void vscode.window.showInformationMessage(t('Symbol package creation cancelled. The previous packages remain in effect.'));
    } else if (e instanceof PackageLockedError) {
      void vscode.window.showWarningMessage(t('Symbol packages are being written by another process (e.g. calcheck). Try again later.'));
    } else if (e instanceof PackagePolicyError) {
      void vscode.window.showErrorMessage((e as Error).message);
    } else {
      output.appendLine(`[packages] failed: ${(e as Error).stack ?? e}`);
      void vscode.window.showErrorMessage(t('Creating symbol packages failed: {0}', (e as Error).message));
    }
  } finally {
    packageRunning = false;
  }
}

async function showSymbolStatus(): Promise<void> {
  const root = await pickProjectRoot(true);
  if (!root) return;
  try {
    const s = symbolPackageStatus(root);
    const detail = s.manifest ? t('{0} objects · generation {1} · created {2}', s.manifest.objectCount, s.manifest.generation, s.manifest.createdAt) : '';
    const reasons = s.reasons.length ? `\n${s.reasons.join('\n')}` : '';
    const create = t('Create symbol packages');
    const choice = await vscode.window.showInformationMessage(t('Symbol packages: {0}', s.status), { modal: true, detail: `${detail}${reasons}` }, create);
    if (choice === create) await vscode.commands.executeCommand('calWorkbench.createSymbolPackages');
  } catch (e) {
    void vscode.window.showErrorMessage((e as Error).message);
  }
}

// ---------------------------------------------------------------------------------------------
// Language client

// ---------------------------------------------------------------------------------------------
// Analyzer and rule configuration (S06, ANA-007/ANA-009): the UI writes the versioned project
// files calconfig.json and cal.ruleset.json; there is no second, hidden rule store.

const DEFAULT_RULESET = 'cal.ruleset.json';

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
    return typeof v === 'object' && v && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(file: string, value: unknown): void {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

/** Reads calconfig.json for editing; refuses to overwrite a file that is not valid JSON. */
function editableConfig(root: string): Record<string, unknown> | undefined {
  const cfg = readJson(path.join(root, CONFIG_FILE));
  if (!cfg) void vscode.window.showErrorMessage(t('calconfig.json is not valid JSON. Fix it before changing analyzer settings.'));
  return cfg;
}

/** Ensures `analysis.ruleset` is set and returns the ruleset path (created if missing). */
function ensureRuleset(root: string): string | undefined {
  const cfg = editableConfig(root);
  if (!cfg) return undefined;
  const analysis = (typeof cfg.analysis === 'object' && cfg.analysis ? cfg.analysis : {}) as Record<string, unknown>;
  let rel = typeof analysis.ruleset === 'string' ? analysis.ruleset : undefined;
  if (!rel) {
    rel = DEFAULT_RULESET;
    cfg.analysis = { ...analysis, ruleset: rel };
    writeJson(path.join(root, CONFIG_FILE), cfg);
  }
  const file = path.join(root, rel);
  if (!existsSync(file)) writeJson(file, { name: 'Project rules', rules: [] });
  return file;
}

function allowedActions(rule: RuleInfo): RuleAction[] {
  if (rule.configurable === 'any') return [...RULE_ACTIONS];
  const rank: Record<RuleAction, number> = { None: -1, Hidden: 0, Info: 1, Warning: 2, Error: 3 };
  return RULE_ACTIONS.filter((a) => a !== 'None' && (rank[a] >= rank[rule.defaultAction] || (a === 'Hidden' && rule.configurable === 'raise-or-hide')));
}

async function configureRule(ruleId?: string): Promise<void> {
  const root = await pickProjectRoot(true);
  if (!root) return;
  const loaded = loadConfig(root);
  const catalog = ruleCatalog(loaded.config.analysis, loaded.ruleset);
  let rule = ruleId ? catalog.find((r) => r.id.toUpperCase() === ruleId.toUpperCase()) : undefined;
  if (!rule) {
    const picked = await vscode.window.showQuickPick(
      catalog.map((r) => ({ label: r.id, description: `${r.effectiveAction} (${r.source})`, detail: `${r.analyzer} · ${r.title}`, rule: r })),
      { title: t('C/AL: Configure rule'), placeHolder: t('Select a rule'), matchOnDetail: true },
    );
    if (!picked) return;
    rule = picked.rule;
  }
  if (rule.source === 'analyzer-disabled') {
    void vscode.window.showWarningMessage(t('{0} belongs to {1}, which is not enabled. Enable it with "C/AL: Configure analyzers" first.', rule.id, rule.analyzer));
  }
  const action = await vscode.window.showQuickPick(
    allowedActions(rule).map((a) => ({ label: a, description: a === rule!.effectiveAction ? t('current') : undefined })),
    {
      title: `${rule.id} — ${rule.title}`,
      placeHolder: rule.analyzer === 'core' ? t('Core rules can be raised but not lowered or disabled.') : rule.description,
    },
  );
  if (!action) return;
  const file = ensureRuleset(root);
  if (!file) return;
  const rs = readJson(file);
  if (!rs) {
    void vscode.window.showErrorMessage(t('{0} is not valid JSON. Fix it before changing rules.', path.basename(file)));
    return;
  }
  const rules = (Array.isArray(rs.rules) ? rs.rules : []) as { id?: string; action?: string }[];
  const existing = rules.find((r) => typeof r.id === 'string' && r.id.toUpperCase() === rule!.id.toUpperCase());
  if (existing) existing.action = action.label;
  else rules.push({ id: rule.id, action: action.label });
  rs.rules = rules;
  writeJson(file, rs);
  output.info(`[rules] ${rule.id} → ${action.label} (${path.relative(root, file)})`);
  await client?.sendRequest('calWorkbench/reanalyze', { wait: false });
  const open = t('Open ruleset');
  if ((await vscode.window.showInformationMessage(t('{0} set to {1} in {2}.', rule.id, action.label, path.relative(root, file)), open)) === open) {
    await vscode.window.showTextDocument(vscode.Uri.file(file));
  }
}

async function configureAnalyzers(): Promise<void> {
  const root = await pickProjectRoot(true);
  if (!root) return;
  const loaded = loadConfig(root);
  const preset = await vscode.window.showQuickPick(
    PRESETS.map((p) => ({ label: p, description: p === loaded.config.analysis.preset ? t('current') : undefined })),
    { title: t('C/AL: Configure analyzers (1/2)'), placeHolder: t('Preset for optional cops; core diagnostics are always active') },
  );
  if (!preset) return;
  const selected = await vscode.window.showQuickPick(
    KNOWN_ANALYZERS.map((a) => ({ label: a, picked: loaded.config.analysis.enabled && loaded.config.analysis.analyzers.includes(a) })),
    { title: t('C/AL: Configure analyzers (2/2)'), placeHolder: t('Enabled cops (none selected = cops off; core diagnostics stay on)'), canPickMany: true },
  );
  if (!selected) return;
  const cfg = editableConfig(root);
  if (!cfg) return;
  const analysis = (typeof cfg.analysis === 'object' && cfg.analysis ? cfg.analysis : {}) as Record<string, unknown>;
  cfg.analysis = { ...analysis, preset: preset.label, enabled: selected.length > 0, analyzers: selected.map((s) => s.label) };
  writeJson(path.join(root, CONFIG_FILE), cfg);
  output.info(`[rules] preset ${preset.label}, analyzers ${selected.map((s) => s.label).join(', ') || '(none)'}`);
  await client?.sendRequest('calWorkbench/reanalyze', { wait: false });
}

async function openRuleset(): Promise<void> {
  const root = await pickProjectRoot(true);
  if (!root) return;
  const loaded = loadConfig(root);
  if (loaded.ruleset && existsSync(loaded.ruleset.absolutePath)) {
    await vscode.window.showTextDocument(vscode.Uri.file(loaded.ruleset.absolutePath));
    return;
  }
  const create = t('Create');
  if ((await vscode.window.showInformationMessage(t('No ruleset is configured. Create {0}?', DEFAULT_RULESET), create)) !== create) return;
  const file = ensureRuleset(root);
  if (file) await vscode.window.showTextDocument(vscode.Uri.file(file));
}

// ---------------------------------------------------------------------------------------------
// Task provider (CLI-009): `calcheck: check` / `calcheck: build` in the build group, never as the
// default build task. Runs the same core as the CLI in-process and prints the CLI text format, so
// the `$calcheck` problem matcher works for both.

interface CalcheckTaskDefinition extends vscode.TaskDefinition {
  type: 'calcheck';
  command: 'check' | 'build' | 'rebuild';
  warningsAsErrors?: boolean;
  strictCoverage?: boolean;
}

function calcheckTask(def: CalcheckTaskDefinition, folder: vscode.WorkspaceFolder): vscode.Task {
  const exec = new vscode.CustomExecution(async () => {
    const write = new vscode.EventEmitter<string>();
    const close = new vscode.EventEmitter<number>();
    const controller = new AbortController();
    const out = (line: string) => write.fire(line.replace(/\n/g, '\r\n') + '\r\n');
    // CustomExecution tasks have no process: onDidEndTaskProcess never fires for them, so the exit
    // code is handed to runProjectTask through this map (fixes "A C/AL run is already active").
    const finish = (code: number) => {
      taskExitCodes.set(folder.uri.fsPath, code);
      close.fire(code);
    };
    const pty: vscode.Pseudoterminal = {
      onDidWrite: write.event,
      onDidClose: close.event,
      open: () => {
        void (async () => {
          const root = folder.uri.fsPath;
          try {
            const loaded = loadConfig(root);
            const problems = [...loaded.problems.map((p) => `${CONFIG_FILE}: error CAL0007: ${p.message}`), ...(loaded.ruleset?.problems ?? []).map((p) => `${loaded.ruleset!.relativePath}: error CAL0007: ${p.message}`)];
            if (problems.length) {
              problems.forEach(out);
              finish(2);
              return;
            }
            const gate = { warningsAsErrors: def.warningsAsErrors, strictCoverage: def.strictCoverage };
            let result;
            let exitCode;
            if (def.command === 'build' || def.command === 'rebuild') {
              if (def.command === 'rebuild') {
                // only tool-owned, marked output directories are removed (CLI-003)
                removeToolOwnedDirectory(root, loaded.config.packages.directory);
                removeToolOwnedDirectory(root, loaded.config.build.directory);
                out(t('Removed tool-owned output ({0}, {1}).', loaded.config.packages.directory, loaded.config.build.directory));
              }
              const { analysis, written } = await createSymbolPackages(root, { loaded, signal: controller.signal });
              ({ result, exitCode } = toBuildResult('build', analysis, gate, { packagesStatus: written.manifest.status === 'complete' ? 'complete' : 'partial', packagesDirectory: path.relative(root, written.directory) }));
              result.artifacts.reportPath = path.relative(root, writeBuildReport(root, loaded, result));
            } else {
              const analysis = await analyzeProject({ root, loaded, signal: controller.signal });
              ({ result, exitCode } = toBuildResult('check', analysis, gate, { packagesStatus: 'not-written' }));
            }
            for (const d of result.diagnostics) if (d.severity === 'error' || d.severity === 'warning') out(formatTextDiagnostic(d));
            out('');
            out(`${result.status === 'passed' ? 'PASSED' : 'FAILED'} (local static analysis) — ${result.summary.errors} error(s), ${result.summary.warnings} warning(s) · coverage ${result.coverage.status}`);
            if (result.artifacts.reportPath) out(`Report: ${result.artifacts.reportPath}`);
            finish(exitCode);
          } catch (e) {
            out(controller.signal.aborted ? 'calcheck: cancelled.' : `calcheck: ${(e as Error).message}`);
            finish(controller.signal.aborted ? 4 : 2);
          }
        })();
      },
      close: () => controller.abort(),
    };
    return pty;
  });
  const task = new vscode.Task(def, folder, `${def.command}`, 'calcheck', exec, '$calcheck');
  task.group = def.command === 'check' ? undefined : vscode.TaskGroup.Build;
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Silent, clear: true };
  return task;
}

function registerTaskProvider(): vscode.Disposable {
  return vscode.tasks.registerTaskProvider('calcheck', {
    provideTasks: () =>
      (vscode.workspace.workspaceFolders ?? [])
        .filter((f) => existsSync(path.join(f.uri.fsPath, CONFIG_FILE)))
        .flatMap((f) => (vscode.workspace.isTrusted ? (['check', 'build'] as const) : (['check'] as const)).map((command) => calcheckTask({ type: 'calcheck', command }, f))),
    resolveTask: (task) => {
      const def = task.definition as CalcheckTaskDefinition;
      const folder = task.scope && typeof task.scope === 'object' ? (task.scope as vscode.WorkspaceFolder) : vscode.workspace.workspaceFolders?.[0];
      // build writes files: not in untrusted workspaces
      const allowed = def.command === 'check' || vscode.workspace.isTrusted;
      return folder && allowed ? calcheckTask(def, folder) : undefined;
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Project commands (UX-001, UX-011): check, build, rebuild run as calcheck tasks in the task
// terminal, with progress and cancellation; the result is summarised once, never per keystroke.

const lastRuns = new Map<string, { command: string; at: string; exitCode: number | undefined }>();
/** Exit code of the last calcheck task per project root, set by the task itself. */
const taskExitCodes = new Map<string, number>();
const running = new Set<string>();

async function runProjectTask(command: 'check' | 'build' | 'rebuild'): Promise<number | undefined> {
  if (command !== 'check' && !vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(t('Building writes files and is disabled in untrusted workspaces. "C/AL: Check project" is available.'));
    return undefined;
  }
  const root = await pickProjectRoot(true);
  if (!root) return undefined;
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root));
  if (!folder) return undefined;
  if (running.has(root)) {
    void vscode.window.showInformationMessage(t('A C/AL run is already active for this project.'));
    return undefined;
  }
  if (command === 'rebuild') {
    const loaded = loadConfig(root);
    const go = t('Rebuild');
    const choice = await vscode.window.showWarningMessage(
      t('Rebuild the project completely?'),
      { modal: true, detail: t('Deletes only the tool-owned folders {0} and {1}, then builds again. Source files are never changed.', loaded.config.packages.directory, loaded.config.build.directory) },
      go,
    );
    if (choice !== go) return undefined;
  }
  if (command !== 'check' && !(await offerSaveDirty())) return undefined;
  running.add(root);
  try {
    const task = calcheckTask({ type: 'calcheck', command }, folder);
    const exitCode = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: command === 'check' ? t('C/AL: Checking project') : t('C/AL: Building project'), cancellable: true },
      async (_progress, token) => {
        taskExitCodes.delete(folder.uri.fsPath);
        const execution = await vscode.tasks.executeTask(task);
        return new Promise<number | undefined>((resolve) => {
          const done = vscode.tasks.onDidEndTask((e) => {
            if (e.execution !== execution) return;
            done.dispose();
            resolve(taskExitCodes.get(folder.uri.fsPath));
          });
          token.onCancellationRequested(() => execution.terminate());
        });
      },
    );
    const what = command === 'check' ? t('Check') : command === 'build' ? t('Build') : t('Rebuild');
    lastRuns.set(root, { command, at: new Date().toLocaleString(vscode.env.language), exitCode });
    output.info(`[${command}] ${root}: exit ${exitCode}`);
    refreshUi();
    const problems = t('Show problems');
    const report = t('Open build report');
    const actions = command === 'check' ? [problems] : [problems, report];
    let choice: string | undefined;
    if (exitCode === 0) choice = await vscode.window.showInformationMessage(t('C/AL: {0} passed (local static analysis).', what), ...actions);
    else if (exitCode === 1) choice = await vscode.window.showWarningMessage(t('C/AL: {0} found errors.', what), ...actions);
    else if (exitCode === 4 || exitCode === undefined) void vscode.window.showInformationMessage(t('C/AL: {0} cancelled. Previous results remain in effect.', what));
    else choice = await vscode.window.showErrorMessage(t('C/AL: {0} could not run: see the task terminal for the cause (configuration, ruleset or file access).', what), t('Open calconfig.json'));
    if (choice === problems) await vscode.commands.executeCommand('workbench.actions.view.problems');
    else if (choice === report) await openBuildReport(root);
    else if (choice === t('Open calconfig.json')) await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, CONFIG_FILE)));
    return exitCode;
  } finally {
    running.delete(root);
  }
}

async function openBuildReport(rootArg?: string): Promise<void> {
  const root = rootArg ?? (await pickProjectRoot(true));
  if (!root) return;
  const file = path.join(root, loadConfig(root).config.build.directory, 'report.json');
  if (existsSync(file)) {
    await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
    return;
  }
  const build = t('Build project');
  if ((await vscode.window.showInformationMessage(t('No build report yet. It is written by "C/AL: Build project".'), build)) === build) await runProjectTask('build');
}

// ---------------------------------------------------------------------------------------------
// Default build task (UX-012): preview and consent; existing tasks and their default stay.

async function configureDefaultBuildTask(): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage(t('Changing tasks.json is disabled in untrusted workspaces.'));
    return;
  }
  const root = await pickProjectRoot(true);
  if (!root) return;
  const file = path.join(root, '.vscode', 'tasks.json');
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const plan = planDefaultBuildTask(existing);
  if (plan.status === 'already-present') {
    void vscode.window.showInformationMessage(t('tasks.json already contains the calcheck build task.'));
    return;
  }
  if (plan.status === 'unparsable') {
    void vscode.window.showErrorMessage(t('tasks.json cannot be read ({0}) and is not changed.', plan.reason));
    return;
  }
  const note =
    plan.status === 'add-not-default'
      ? t('Your default build task "{0}" stays the default; calcheck: build is added to the build group.', plan.existingDefault ?? '')
      : t('calcheck: build becomes the default build task (Ctrl+Shift+B).');
  const doc = await vscode.workspace.openTextDocument({ language: 'jsonc', content: `// ${t('Preview — nothing has been written yet.')}\n// ${t('File')}: ${file}\n// ${note}\n${plan.text}` });
  await vscode.window.showTextDocument(doc, { preview: true });
  const write = existing === undefined ? t('Create') : t('Add task');
  const choice = await vscode.window.showInformationMessage(note, { modal: true, detail: t('Existing tasks, comments and settings in tasks.json are kept.') }, write);
  if (choice !== write) return;
  mkdirSync(path.dirname(file), { recursive: true });
  if (existing !== undefined && readFileSync(file, 'utf8') !== existing) {
    void vscode.window.showWarningMessage(t('tasks.json changed in the meantime; nothing was written. Please try again.'));
    return;
  }
  writeFileSync(file, plan.text, existing === undefined ? { flag: 'wx' } : undefined);
  output.info(`[tasks] ${plan.status}: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// Project overview (UX-010) and status bar

let overviewPanel: vscode.WebviewPanel | undefined;
let overviewRoot: string | undefined;
let statusItem: vscode.StatusBarItem | undefined;

function nonce(): string {
  let s = '';
  for (let i = 0; i < 32; i++) s += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.charAt(Math.floor(Math.random() * 62));
  return s;
}

function renderPanel(): void {
  if (!overviewPanel || !overviewRoot) return;
  try {
    const ov = projectOverview(overviewRoot, { trusted: vscode.workspace.isTrusted });
    const last = lastRuns.get(overviewRoot);
    overviewPanel.webview.html = renderOverview(ov, {
      t,
      trusted: vscode.workspace.isTrusted,
      nonce: nonce(),
      cspSource: overviewPanel.webview.cspSource,
      language: vscode.env.language,
      lastCheck: last ? { at: last.at, exitCode: last.exitCode } : undefined,
    });
  } catch (e) {
    output.error(`[overview] ${(e as Error).stack ?? e}`);
  }
}

async function openOverview(): Promise<void> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const root = projectRoots().length ? await pickProjectRoot(true) : folders.length === 1 ? folders[0].uri.fsPath : await pickProjectRoot(false);
  if (!root) return;
  overviewRoot = root;
  if (overviewPanel) overviewPanel.reveal();
  else {
    overviewPanel = vscode.window.createWebviewPanel('calWorkbench.overview', t('C/AL project overview'), vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
    overviewPanel.onDidDispose(() => (overviewPanel = undefined));
    overviewPanel.webview.onDidReceiveMessage((m: { command?: string; arg?: string }) => void handleOverviewMessage(m));
  }
  renderPanel();
}

async function handleOverviewMessage(m: { command?: string; arg?: string }): Promise<void> {
  const action = OVERVIEW_ACTIONS.find((a) => a === m.command) as OverviewAction | undefined;
  if (!action || !overviewRoot) return; // only known commands, never arbitrary ones
  if (!vscode.workspace.isTrusted && WRITING_ACTIONS.has(action)) return;
  if (action === 'calWorkbench.refreshOverview') return renderPanel();
  if (action === 'calWorkbench.openConfig') {
    const rel = typeof m.arg === 'string' && m.arg ? m.arg : CONFIG_FILE;
    const file = path.resolve(overviewRoot, rel);
    const inside = path.relative(overviewRoot, file);
    if (inside.startsWith('..') || path.isAbsolute(inside) || !existsSync(file)) return;
    await vscode.window.showTextDocument(vscode.Uri.file(file));
    return;
  }
  await vscode.commands.executeCommand(action);
}

function updateStatusBar(): void {
  if (!statusItem) return;
  const roots = projectRoots();
  if (!vscode.workspace.getConfiguration('calWorkbench').get<boolean>('statusBar.enabled', true) || roots.length === 0) {
    statusItem.hide();
    return;
  }
  try {
    const overviews = roots.map((r) => projectOverview(r, { trusted: vscode.workspace.isTrusted }));
    const limited = overviews.filter((o) => o.limitations.length);
    const label = overviews.length === 1 ? overviews[0].profile.id ?? t('no profile') : t('{0} projects', overviews.length);
    statusItem.text = `${limited.length ? '$(warning)' : '$(check)'} C/AL ${label}`;
    const tip = new vscode.MarkdownString(undefined, true);
    for (const o of overviews) {
      tip.appendMarkdown(`**${path.basename(o.root)}** · ${o.profile.id ?? t('no profile')} · ${t('Symbol packages: {0}.', o.packages.status)}\n\n`);
      for (const l of o.limitations) tip.appendMarkdown(`$(warning) ${limitationText(l, o, t)}\n\n`);
    }
    tip.appendMarkdown(t('Click to open the project overview.'));
    statusItem.tooltip = tip;
    statusItem.accessibilityInformation = { label: limited.length ? t('C/AL: analysis is limited') : t('C/AL: project ready') };
    statusItem.show();
  } catch (e) {
    output.error(`[status] ${(e as Error).message}`);
  }
}

let refreshTimer: NodeJS.Timeout | undefined;
function refreshUi(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    updateStatusBar();
    renderPanel();
  }, 200);
}

function serverExecArgv(): string[] {
  const mb = vscode.workspace.getConfiguration('calWorkbench').get<number>('languageServer.maxMemoryMB', 1536);
  return mb && mb > 0 ? [`--max-old-space-size=${Math.round(mb)}`] : [];
}

async function startClient(): Promise<void> {
  if (client) return;
  const roots = projectRoots();
  if (roots.length === 0) return;
  const serverModule = path.join(__dirname, 'server.js');
  const serverOptions: ServerOptions = {
    // a heap limit makes V8 collect earlier: the live set on a 9000-file export stays below 1 GB, but
    // without a limit the process grew to 2.5 GB during a cold start (0.3.10, B17)
    run: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: serverExecArgv() } },
    debug: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: ['--nolazy', '--inspect=6009'] } },
  };
  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: 'file', language: 'cal' }],
    synchronize: {
      fileEvents: [
        vscode.workspace.createFileSystemWatcher('**/*.{txt,TXT}'),
        vscode.workspace.createFileSystemWatcher(`**/${CONFIG_FILE}`),
        vscode.workspace.createFileSystemWatcher('**/*.ruleset.json'),
      ],
    },
    initializationOptions: { debounceMs: vscode.workspace.getConfiguration('calWorkbench').get<number>('liveAnalysis.debounceMs', 300) },
    outputChannel: output,
  };
  client = new LanguageClient('calWorkbench', 'C/AL Workbench', serverOptions, clientOptions);
  await client.start();
}

// ---------------------------------------------------------------------------------------------
// calcheck in terminals (0.2): the extension ships the CLI; its bin/ folder is put on the PATH of
// integrated terminals, so agents started there (Copilot CLI, Claude Code, ...) can run
// `calcheck check` directly. Node.js 22.12+ must be installed for the CLI.

function cliPaths(context: vscode.ExtensionContext): { bin: string; script: string } {
  return { bin: path.join(context.extensionPath, 'bin'), script: path.join(context.extensionPath, 'dist', 'calcheck.js') };
}

function applyTerminalPath(context: vscode.ExtensionContext): void {
  const env = context.environmentVariableCollection;
  env.clear();
  const { bin } = cliPaths(context);
  if (!vscode.workspace.getConfiguration('calWorkbench').get<boolean>('cli.addToTerminalPath', true) || !existsSync(bin)) return;
  try {
    chmodSync(path.join(bin, 'calcheck'), 0o755); // VSIX extraction may drop the executable bit
  } catch {
    // Windows or read-only install: the .cmd wrapper is used there
  }
  env.description = t('Makes the calcheck command of C/AL Workbench available in this terminal.');
  env.prepend('PATH', bin + path.delimiter);
}

async function copyCliCommand(context: vscode.ExtensionContext): Promise<void> {
  const { script } = cliPaths(context);
  const command = `node "${script}"`;
  await vscode.env.clipboard.writeText(command);
  void vscode.window.showInformationMessage(
    t('Copied: {0}. In VS Code terminals "calcheck" works directly; outside VS Code use this command line (Node.js 22.12+ required).', command),
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  output = vscode.window.createOutputChannel('C/AL', { log: true });
  applyTerminalPath(context);
  statusItem = vscode.window.createStatusBarItem('calWorkbench.status', vscode.StatusBarAlignment.Left, 10);
  statusItem.name = 'C/AL Workbench';
  statusItem.command = 'calWorkbench.openOverview';
  const watcher = vscode.workspace.createFileSystemWatcher(`**/{${CONFIG_FILE},*.ruleset.json,manifest.json,report.json}`);
  watcher.onDidChange(refreshUi);
  watcher.onDidCreate(refreshUi);
  watcher.onDidDelete(refreshUi);
  context.subscriptions.push(watcher);
  context.subscriptions.push(
    output,
    vscode.commands.registerCommand('calWorkbench.setupProject', setupProject),
    vscode.commands.registerCommand('calWorkbench.createSymbolPackages', () => createPackages(false)),
    vscode.commands.registerCommand('calWorkbench.rebuildSymbolPackages', () => createPackages(true)),
    vscode.commands.registerCommand('calWorkbench.showSymbolStatus', showSymbolStatus),
    vscode.commands.registerCommand('calWorkbench.configureRule', (id?: string) => configureRule(typeof id === 'string' ? id : undefined)),
    vscode.commands.registerCommand('calWorkbench.configureAnalyzers', configureAnalyzers),
    vscode.commands.registerCommand('calWorkbench.openRuleset', openRuleset),
    vscode.commands.registerCommand('calWorkbench.openOverview', openOverview),
    vscode.commands.registerCommand('calWorkbench.checkProject', () => runProjectTask('check')),
    vscode.commands.registerCommand('calWorkbench.buildProject', () => runProjectTask('build')),
    vscode.commands.registerCommand('calWorkbench.rebuildProject', () => runProjectTask('rebuild')),
    vscode.commands.registerCommand('calWorkbench.openBuildReport', () => openBuildReport()),
    vscode.commands.registerCommand('calWorkbench.configureDefaultBuildTask', configureDefaultBuildTask),
    vscode.commands.registerCommand('calWorkbench.copyCliCommand', () => copyCliCommand(context)),
    statusItem,
    registerTaskProvider(),
    vscode.workspace.onDidOpenTextDocument((d) => void maybeAssignLanguage(d)),
    vscode.workspace.onWillSaveTextDocument(warnOnSave),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void startClient();
      refreshUi();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      refreshUi();
      void startClient();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('calWorkbench')) refreshUi();
      if (e.affectsConfiguration('calWorkbench.cli.addToTerminalPath')) applyTerminalPath(context);
    }),
  );
  updateStatusBar();
  for (const d of vscode.workspace.textDocuments) void maybeAssignLanguage(d);
  await startClient();
}

export async function deactivate(): Promise<void> {
  await client?.stop();
  client = undefined;
}
