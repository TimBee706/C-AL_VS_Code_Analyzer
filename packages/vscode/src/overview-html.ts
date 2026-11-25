// HTML of the project overview webview (UX-010). No `vscode` import: unit-tested with Vitest.
// Colours come only from VS Code theme variables, so light, dark and high-contrast themes apply.
import type { ProjectOverview } from '@cal-workbench/core';

export type Translate = (message: string, ...args: (string | number)[]) => string;

/** Commands the overview may ask the extension to run; anything else is ignored. */
export const OVERVIEW_ACTIONS = [
  'calWorkbench.setupProject',
  'calWorkbench.checkProject',
  'calWorkbench.buildProject',
  'calWorkbench.rebuildProject',
  'calWorkbench.createSymbolPackages',
  'calWorkbench.openBuildReport',
  'calWorkbench.configureAnalyzers',
  'calWorkbench.openRuleset',
  'calWorkbench.configureDefaultBuildTask',
  'calWorkbench.openConfig',
  'calWorkbench.refreshOverview',
] as const;
export type OverviewAction = (typeof OVERVIEW_ACTIONS)[number];

/** Actions that write files: disabled in untrusted workspaces (UX-013). */
export const WRITING_ACTIONS: ReadonlySet<OverviewAction> = new Set([
  'calWorkbench.setupProject',
  'calWorkbench.buildProject',
  'calWorkbench.rebuildProject',
  'calWorkbench.createSymbolPackages',
  'calWorkbench.configureAnalyzers',
  'calWorkbench.configureDefaultBuildTask',
]);

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface RenderOptions {
  t: Translate;
  trusted: boolean;
  nonce: string;
  cspSource: string;
  /** UI language of VS Code, e.g. `de`. */
  language: string;
  /** Last check run in this session (checks are not persisted). */
  lastCheck?: { at: string; exitCode: number | undefined };
}

export function renderOverview(ov: ProjectOverview, o: RenderOptions): string {
  const { t } = o;
  const button = (action: OverviewAction, label: string, primary = false) => {
    const disabled = !o.trusted && WRITING_ACTIONS.has(action);
    return `<button data-command="${action}"${primary ? ' class="primary"' : ''}${disabled ? ` disabled title="${esc(t('Not available in untrusted workspaces'))}"` : ''}>${esc(label)}</button>`;
  };
  const row = (label: string, value: string, extra = '') => `<tr><th>${esc(label)}</th><td>${value}</td><td class="actions">${extra}</td></tr>`;
  const badge = (text: string, kind: 'ok' | 'warn' | 'error') => `<span class="badge ${kind}">${esc(text)}</span>`;

  const limits = ov.limitations.length
    ? `<section class="limits" role="status"><h2>${esc(t('Analysis is limited'))}</h2><ul>${ov.limitations.map((l) => `<li data-limit="${l.id}">${esc(limitationText(l, ov, t))}</li>`).join('')}</ul></section>`
    : `<section class="ok-note" role="status">${badge(t('No restrictions'), 'ok')} ${esc(t('Analysis runs with the configured profile and complete inputs.'))}</section>`;

  const problems = ov.configProblems.length
    ? `<section><h2>${esc(t('Configuration problems'))}</h2><ul>${ov.configProblems
        .map((p) => `<li>${badge('CAL0007', 'error')} <a href="#" data-command="calWorkbench.openConfig" data-arg="${esc(p.file)}">${esc(p.file)}${p.path ? ` (${esc(p.path)})` : ''}</a>: ${esc(p.message)}</li>`)
        .join('')}</ul></section>`
    : '';

  const profile = ov.profile.confirmed
    ? `${esc(ov.profile.displayName ?? ov.profile.id ?? '')} <code>${esc(ov.profile.id ?? '')}</code>`
    : badge(t('not confirmed'), 'warn');
  const pkg = ov.packages;
  const pkgKind = pkg.status === 'complete' ? 'ok' : pkg.status === 'missing' || pkg.status === 'stale' || pkg.status === 'partial' ? 'warn' : 'error';
  const pkgDetail = pkg.objectCount !== undefined ? ` ${esc(t('{0} objects, created {1}', pkg.objectCount, pkg.createdAt ?? ''))}` : '';
  const pkgReason = pkg.status !== 'complete' && pkg.reasons.length ? `<div class="detail">${esc(pkg.reasons.join(' '))}</div>` : '';
  const analyzers = ov.analysis.enabled && ov.analysis.analyzers.length ? ov.analysis.analyzers.map(esc).join(', ') : esc(t('cops off (core diagnostics stay on)'));
  const lb = ov.lastBuild;
  const last = lb
    ? `${badge(lb.status === 'passed' ? t('passed') : lb.status === 'failed' ? t('failed') : lb.status, lb.status === 'passed' ? 'ok' : 'error')} ${esc(t('{0} error(s), {1} warning(s)', lb.errors, lb.warnings))} · ${esc(lb.writtenAt)}${lb.outdated ? ` ${badge(t('other profile ({0})', lb.targetProfile), 'warn')}` : ''}`
    : esc(t('No build yet'));
  const lc = o.lastCheck;
  const lastCheck = lc
    ? `${badge(lc.exitCode === 0 ? t('passed') : lc.exitCode === 1 ? t('failed') : lc.exitCode === 4 ? t('cancelled') : t('tool error'), lc.exitCode === 0 ? 'ok' : 'error')} · ${esc(lc.at)}`
    : esc(t('Not checked in this session'));
  const coverage = lb?.coverage
    ? `${badge(lb.coverage.status === 'partial' ? t('partial') : t('complete for the supported scope'), lb.coverage.status === 'partial' ? 'warn' : 'ok')} <span class="detail">${esc(
        t('{0} files, {1} objects, {2} extraction gap(s), {3} unsupported construct(s), {4} unresolved name(s)', lb.coverage.filesDiscovered, lb.coverage.objectsIndexed, lb.coverage.extractionGaps, lb.coverage.unsupportedConstructs, lb.coverage.unresolvedNames),
      )}</span>`
    : esc(t('Known after the first build'));

  const body = ov.configured
    ? `<table>
${row(t('Target profile'), profile, button('calWorkbench.openConfig', t('Open calconfig.json')))}
${row(t('Encoding'), esc(ov.encoding.toUpperCase()))}
${row(t('Source roots'), `${ov.sources.include.map((s) => `<code>${esc(s)}</code>`).join(' ')} <span class="detail">${esc(t('{0} file(s)', ov.sources.files))}</span>`)}
${row(t('Symbol packages'), `${badge(pkg.status, pkgKind)}${pkgDetail}${pkgReason}`, button('calWorkbench.createSymbolPackages', t('Create symbol packages')))}
${row(t('Analyzers'), `${esc(ov.analysis.preset)} · ${analyzers}${ov.analysis.ruleset ? ` · <code>${esc(ov.analysis.ruleset)}</code>` : ''}`, `${button('calWorkbench.configureAnalyzers', t('Configure analyzers'))} ${button('calWorkbench.openRuleset', t('Open ruleset'))}`)}
${row(t('Last build'), last, button('calWorkbench.openBuildReport', t('Open build report')))}
${row(t('Last check'), lastCheck)}
${row(t('Coverage'), coverage)}
</table>
<div class="toolbar">${button('calWorkbench.checkProject', t('Check project'), true)} ${button('calWorkbench.buildProject', t('Build project'))} ${button('calWorkbench.rebuildProject', t('Rebuild project completely'))} ${button('calWorkbench.configureDefaultBuildTask', t('Use as default build task'))} ${button('calWorkbench.refreshOverview', t('Refresh'))}</div>`
    : `<p>${esc(t('This folder is not set up as a C/AL project yet. Setup asks for the NAV version, shows a preview and writes calconfig.json only after you confirm.'))}</p>
<div class="toolbar">${button('calWorkbench.setupProject', t('Set up project'), true)} ${button('calWorkbench.refreshOverview', t('Refresh'))}</div>`;

  return `<!DOCTYPE html>
<html lang="${esc(o.language)}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${o.cspSource} 'nonce-${o.nonce}'; script-src 'nonce-${o.nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(t('C/AL project overview'))}</title>
<style nonce="${o.nonce}">
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 16px 16px; }
h1 { font-size: 1.4em; font-weight: 600; } h2 { font-size: 1.1em; font-weight: 600; }
.path { color: var(--vscode-descriptionForeground); }
table { border-collapse: collapse; width: 100%; margin: 12px 0; }
th, td { text-align: left; vertical-align: top; padding: 6px 8px; border-bottom: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent)); }
th { width: 12em; font-weight: 600; } td.actions { text-align: right; white-space: nowrap; }
code { font-family: var(--vscode-editor-font-family); }
.detail { color: var(--vscode-descriptionForeground); }
.badge { display: inline-block; padding: 0 6px; border-radius: 3px; border: 1px solid var(--vscode-contrastBorder, transparent); }
.badge.ok { background: var(--vscode-testing-iconPassed); color: var(--vscode-editor-background); }
.badge.warn { background: var(--vscode-editorWarning-foreground); color: var(--vscode-editor-background); }
.badge.error { background: var(--vscode-editorError-foreground); color: var(--vscode-editor-background); }
.limits { border-left: 3px solid var(--vscode-editorWarning-foreground); padding: 4px 12px; background: var(--vscode-textBlockQuote-background); }
button { font-family: inherit; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); padding: 4px 10px; margin: 2px; cursor: pointer; }
button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
button:disabled { opacity: 0.5; cursor: default; }
button:focus-visible, a:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
a { color: var(--vscode-textLink-foreground); }
</style>
</head>
<body>
<h1>${esc(t('C/AL project overview'))}</h1>
<div class="path">${esc(ov.root)}</div>
${limits}
${problems}
${body}
<script nonce="${o.nonce}">
const vscode = acquireVsCodeApi();
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-command]');
  if (!el || el.disabled) return;
  e.preventDefault();
  vscode.postMessage({ command: el.dataset.command, arg: el.dataset.arg });
});
</script>
</body>
</html>`;
}

/** Translated text of a limitation (the core message is English and the fallback). */
export function limitationText(l: ProjectOverview['limitations'][number], ov: ProjectOverview, t: Translate): string {
  return limitText(l.id, t, ov) ?? l.message;
}

/** Translated text for a known limitation. */
function limitText(id: ProjectOverview['limitations'][number]['id'], t: Translate, ov: ProjectOverview): string | undefined {
  switch (id) {
    case 'untrusted':
      return t('Untrusted workspace: analysis only; setup, packages and builds are disabled.');
    case 'no-config':
      return t('No calconfig.json: exploration mode. Set up the project to confirm the NAV version.');
    case 'config-invalid':
      return t('calconfig.json has problems; defaults are used until they are fixed.');
    case 'profile-unconfirmed':
      return t('Target profile not set: version checks are off and a build is not complete.');
    case 'ruleset-invalid':
      return t('The ruleset is invalid; rule settings are not applied.');
    case 'no-sources':
      return t('No source files match the configured source roots.');
    case 'packages-not-current':
      return `${t('Symbol packages: {0}.', ov.packages.status)} ${ov.packages.reasons[0] ?? ''}`.trim();
    case 'coverage-partial':
      return t('Last build has partial coverage: some code could not be checked completely.');
  }
}
