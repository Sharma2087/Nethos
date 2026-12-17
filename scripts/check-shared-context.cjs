// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Reuse the walkthrough's isolated server and window, with all session readers off.
module.exports = async function checkSharedContext({ dir, nativeTheme, run, until, visible, click, button, has, key, checkSize, capture }) {
  assert.match(path.basename(dir), /^nethos-walkthrough-/);
  assert.equal(process.env.NETHOS_DATA, path.join(dir, 'profile'));
  const folder = path.join(dir, 'harbor-api');
  fs.mkdirSync(folder);
  // A local repository makes Branches and Health available in the same project.
  const git = (...args) => require('node:child_process').execFileSync('git', ['-C', folder,
    '-c', 'user.name=Harbor', '-c', 'user.email=harbor@example.invalid', ...args],
    { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'Initial API', '--allow-empty');
  git('switch', '-qc', 'feature/api-compat');
  fs.writeFileSync(path.join(folder, 'api.json'), '{"error":{"message":"Invalid address"}}\n');
  git('add', 'api.json');
  git('commit', '-qm', 'Keep the error message for older clients');
  git('switch', '-q', 'main');
  if (await run(() => !!document.querySelector('.widget-maker[open]'))) {
    await click('.widget-maker[open] [aria-label="Close"]');
  }
  // A first-time tracker setup has to survive both folder mapping and a failed read.
  await click('.guide-launch');
  await button('Try sample workspace','.guide-choices');
  await button('Ask','.sample-steps');
  await button('Connect a tracker','.sample-footer');
  await visible('.project-editor[open] .folder-add input');
  await run(folder => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [group, value] of [['.form-grid', 'Harbor API'], ['.folder-add', folder]]) {
      const input = document.querySelector('.project-editor ' + group + ' input');
      setValue.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, folder);
  await has('.project-preview-count', '0 threads');
  await run(()=>{
    const fetchLocal=window.fetch.bind(window);
    window.restoreProjectRead=()=>{window.fetch=fetchLocal;delete window.restoreProjectRead;};
    window.fetch=(url,init)=>new URL(url,location.href).pathname==='/api/project'
      ? Promise.resolve(Response.json({error:'Offline'},{status:503})) : fetchLocal(url,init);
  });
  await click('.project-editor .modal-foot .primary');
  await visible('.loading [role=alert] button');
  await run(()=>window.restoreProjectRead());
  await click('.loading [role=alert] button');
  await has('.plan-nav [aria-pressed=true]','Trackers');
  await click('.project-tabs button[data-guide="coord"]');
  await visible('.coord-bar .sc-trigger');

  const dialog = 'dialog.sc-modal[open]';
  const start = dialog + '.sc-start .sc-empty';
  const palette = selector => run(q => {
    const style = getComputedStyle(document.querySelector(q));
    const names = ['--overlay', '--panel', '--ink', '--action-fill', '--field-surface'];
    return Object.fromEntries(names.map(name => [name, style.getPropertyValue(name).trim()]));
  }, selector);
  for (const scheme of ['dark', 'light']) {
    nativeTheme.themeSource = scheme;
    await until(value => document.documentElement.dataset.scheme === value, scheme);
    const expected = await palette(':root');
    await click('.coord-bar .sc-trigger');
    await has(dialog + ' #sc-title', 'Harbor API');
    await has(start + ' .btn.primary', 'Set goal');
    await has(start + ' .link-quiet', 'Browse sent replies');
    await checkSize(dialog + ', .sc-empty, .sc-modal .modal-head');
    assert.deepEqual(await palette(dialog), expected, scheme + ' shared context should use the app palette');
    // A literal background can bypass the theme even with the right tokens.
    const colors = await run(q => {
      const probe = document.createElement('span');
      probe.style.cssText = 'background:var(--overlay);color:var(--ink)';
      document.body.append(probe);
      const read = node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color];
      const colors = { expected: read(probe), actual: read(document.querySelector(q)) };
      probe.remove();
      return colors;
    }, dialog);
    assert.deepEqual(colors.actual, colors.expected, scheme + ' dialog background and text');

    // A tinted scrim changes the entire workspace even when all dialog tokens match.
    const backdrop = await run(q => getComputedStyle(document.querySelector(q), '::backdrop').backgroundColor, dialog);
    const [r, g, b, alpha] = backdrop.match(/[\d.]+/g).map(Number);
    assert.ok(alpha > 0 && alpha < 1 && Math.max(r,g,b) - Math.min(r,g,b) <= 8, scheme + ' backdrop: ' + backdrop);
    await capture('context-' + scheme, dialog);

    const info = dialog + ' .view-info[aria-label="About Shared context"]';
    await visible(info);
    await run(q => document.querySelector(q).focus(), info);
    await key('Space');
    const lesson = '.view-help-dialog[open] ';
    await has(lesson + 'h2', 'Share one decision across threads');
    await has(lesson + '.lesson-frame', 'error.message');
    await has(lesson + '.lesson-frame', 'Awaiting check-in');
    await has(lesson + '.lesson-frame', 'Received');
    await checkSize(lesson + '.lesson-frame, ' + lesson + '.help-action');
    await capture('context-help-' + scheme, '.view-help-dialog[open]');
    await click(lesson + '.help-steps summary');
    await has(lesson + '.help-steps', 'Check the code or tests');
    await key('Escape');
    await until(() => !document.querySelector('.view-help-dialog[open]'));
    await visible(start);
    await click(start + ' .btn.primary');
    await visible('.sc-modal.sc-editing .sc-editor .field');
    assert.deepEqual(await palette(dialog), expected, scheme + ' project brief should keep the same palette');
    await key('Escape');
    await visible(start);
    await key('Escape');
    await until(() => !document.querySelector('.sc-modal[open]'));
    assert.deepEqual(await palette(':root'), expected);
  }
  console.log('Shared context appearance, keyboard help and project brief passed');
};
