const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const ui=read('src/ui-react/components/settings/UpdateNotice.tsx');
const css=read('src/ui-react/styles/update-notice.css');
for(const unnecessary of ['game-update-emblem','game-update-accent','game-update-notes','game-update-hint','state.notes','updates.title','updates.panelTitle']){
  assert(!ui.includes(unnecessary),'Redundant update card content: '+unnecessary);
}
for(const needed of ['updates.currentVersion','updates.latestVersion','updates.download','updates.later','updates.portableRestart','updates.install','updates.retry','state.percent','aria-live="polite"','snapshot.tour.isTourActive']){
  assert(ui.includes(needed),'Missing essential update functionality: '+needed);
}
assert(ui.includes("snapshot.direction === 'rtl' ? '←' : '→'"));
assert(css.includes('grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)'));
const settings=read('src/ui-react/components/settings/AppSettingsButton.tsx');
assert(settings.includes('game-update-inline-status'));
assert(settings.includes("updates.state.phase === 'current' ? t('updates.current')"));
assert(ui.includes('visible: !settingsOpen'));
assert(!ui.includes('visible: manual ||'));
console.log('Compact update notice PASS: only one status, versions, progress and actions; bilingual direction and portable behavior retained.');

assert(ui.includes('state.appliedVersion !== state.currentVersion'));
assert(ui.includes('setAppliedToastVersion(undefined), 5000'));
assert(ui.includes("t('updates.applied')"));
assert(css.includes('.game-update-success'));
