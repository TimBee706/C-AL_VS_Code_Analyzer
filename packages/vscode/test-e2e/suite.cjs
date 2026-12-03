// Runs inside the VS Code extension host.
const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, pred, timeoutMs = 30000) {
  const start = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timeout waiting for: ${what}`);
    await sleep(200);
  }
}
const codeOf = (d) => (typeof d.code === 'object' && d.code ? d.code.value : d.code);
function positionOf(doc, needle, inner = 0) {
  const idx = doc.getText().indexOf(needle);
  assert.ok(idx >= 0, `'${needle}' not found`);
  return doc.positionAt(idx + inner);
}

exports.run = async function run() {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const step = (m) => console.log(`[e2e] ${m}`);

  // 1. CP850 is used to open the export (WS-008) and the file becomes a C/AL document (UX-009)
  const tableUri = vscode.Uri.file(path.join(root, 'Tables/TAB50000.TXT'));
  const cuUri = vscode.Uri.file(path.join(root, 'Codeunits/COD50000.TXT'));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(tableUri));
  const table = await waitFor('table opened as cal', () => vscode.workspace.textDocuments.find((d) => d.uri.fsPath === tableUri.fsPath && d.languageId === 'cal'));
  assert.ok(table.getText().includes('Straße'), 'CP850 umlaut decoded');
  step('table opened as C/AL with CP850');

  // 2. F1: Create symbol packages (PKG-001, PKG-010). The completion notification is not awaited.
  const manifest = path.join(root, '.calpackages', 'manifest.json');
  void vscode.commands.executeCommand('calWorkbench.createSymbolPackages');
  await waitFor('manifest written', () => fs.existsSync(manifest));
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.equal(m.objectCount, 3);
  assert.equal(m.status, 'complete');
  step('symbol packages created via command');

  // 3. Definition navigation from the codeunit to the table field
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(cuUri));
  const cu = await waitFor('codeunit opened as cal', () => vscode.workspace.textDocuments.find((d) => d.uri.fsPath === cuUri.fsPath && d.languageId === 'cal'));
  const pos = positionOf(cu, 'EXIT(Customer.Name)', 'EXIT(Customer.'.length + 1);
  const locs = await waitFor('definition result', async () => {
    const r = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', cu.uri, pos);
    return r && r.length ? r : undefined;
  });
  const target = locs[0].uri ?? locs[0].targetUri;
  const range = locs[0].range ?? locs[0].targetRange;
  assert.equal(target.fsPath.toLowerCase(), tableUri.fsPath.toLowerCase());
  assert.equal(table.getText(range), 'Name');
  step('definition navigates to field');

  // 4. Invalid field -> real diagnostic in Problems; fix -> diagnostic disappears
  const errorsOf = () => vscode.languages.getDiagnostics(cu.uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error);
  const nameRange = new vscode.Range(pos.translate(0, -1), pos.translate(0, 3));
  assert.equal(cu.getText(nameRange), 'Name');
  let edit = new vscode.WorkspaceEdit();
  edit.replace(cu.uri, nameRange, 'Nmae');
  await vscode.workspace.applyEdit(edit);
  const errs = await waitFor('CAL0101 diagnostic', () => (errorsOf().length ? errorsOf() : undefined));
  assert.equal(codeOf(errs[0]), 'CAL0101');
  assert.equal(errs[0].range.start.line, nameRange.start.line);
  assert.equal(errs[0].range.start.character, nameRange.start.character);
  step('invalid field reported in Problems');
  edit = new vscode.WorkspaceEdit();
  edit.replace(cu.uri, nameRange, 'Name');
  await vscode.workspace.applyEdit(edit);
  await waitFor('diagnostic cleared', () => errorsOf().length === 0);
  step('fix clears the diagnostic');

  // 5. S09: calcheck tasks and F1 commands of UX-001 are registered. The provider offers check and
  // build; rebuild deletes output and runs only via the F1 command after a confirmation
  // (calWorkbench.rebuildProject below) or a tasks.json entry.
  const tasks = await vscode.tasks.fetchTasks({ type: 'calcheck' });
  assert.deepEqual(tasks.map((x) => x.definition.command).sort(), ['build', 'check']);
  const commands = await vscode.commands.getCommands(true);
  for (const c of ['setupProject', 'openOverview', 'createSymbolPackages', 'rebuildSymbolPackages', 'showSymbolStatus', 'checkProject', 'buildProject', 'rebuildProject', 'openBuildReport', 'configureAnalyzers', 'configureRule', 'openRuleset'])
    assert.ok(commands.includes(`calWorkbench.${c}`), c);
  step('tasks and commands registered');

  // 6. S09: the project overview opens as a webview
  await vscode.commands.executeCommand('calWorkbench.openOverview');
  await waitFor('overview tab', () =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes('calWorkbench.overview')),
  );
  step('project overview opened');
};
