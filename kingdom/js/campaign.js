import { bossPhase, magicNames, unlockInstruction } from './combat.js';

export const readingLevels=Array.from({length:10},(_,i)=>i+1);
export const chapters=['消えた村人','裏切り者のいる村','呪われた森林'];

export function chooseVariant(bank,stageId,progress,repeat=false) {
  const level=progress.settings.reading;
  const variants=bank.filter(q=>q.stageId===stageId && q.difficulty===level);
  if (!variants.length) return;
  const key=stageId+':'+level;
  const previous=progress.variants[key];
  const bias=stageId>=5 && progress.route==='disclose'?1:0;
  const index=(Number.isInteger(previous)?previous+1:repeat?1:bias)%variants.length;
  progress.variants[key]=index;
  return variants[index];
}

export function discovery(progress,stage,problem) {
  progress.cleared=[...new Set([...progress.cleared,stage.id])];
  progress.archive[stage.id]={title:stage.name,text:stage.outro,problem:problem.id};
}

export function selectRoute(progress,route) {
  if (!progress.cleared.includes(4) || progress.route || !['disclose','protect'].includes(route)) return false;
  progress.route=route;
  if (route==='disclose') progress.gold+=24;
  else progress.inventory.回復薬+=2;
  return true;
}

export const routeClosing = route => route==='disclose'
  ? '記録を公開したことで村人が集まり、水路へ向かう船の資金を用意した。'
  : '証人を守るため、レナは少人数で水路を調べる準備を始めた。';

export const backupFormat = 'seven-seals/1';
export function readBackup(value,maxStage) {
  const p=value?.progress, h=value?.history;
  const nonnegative=n=>Number.isInteger(n)&&n>=0;
  const validStage=n=>Number.isInteger(n)&&n>0&&n<=maxStage;
  if (value?.format!==backupFormat || !p || !Array.isArray(h) ||
      !validStage(p.unlocked) || !Array.isArray(p.cleared) || !p.cleared.every(validStage) ||
      ![p.xp,p.gold,p.weapon,p.armor,p.inventory?.回復薬].every(nonnegative) ||
      !Number.isInteger(p.level) || p.level<1 || ![null,'disclose','protect'].includes(p.route) ||
      !p.archive || !Object.values(p.archive).every(a=>typeof a?.title==='string' && typeof a.text==='string') ||
      !p.variants || !Object.values(p.variants).every(nonnegative) ||
      !readingLevels.includes(p.settings?.reading) || !['easy','normal','hard'].includes(p.settings.combat) ||
      !['auto','on','off'].includes(p.settings.touch) || typeof p.settings.sound!=='boolean' ||
      ![18,20,22,24,26].includes(p.settings.text) ||
      h.some(r=>!r || typeof r.problem!=='string' || typeof r.type!=='string' || !validStage(r.stage) ||
        !Array.isArray(r.mistakes) || !r.mistakes.every(m=>typeof m==='string') ||
        (r.answerMs!=null && !nonnegative(r.answerMs)) ||
        (r.firstCorrect!=null && typeof r.firstCorrect!=='boolean') ||
        (r.answersCorrect!==undefined && (!nonnegative(r.answersCorrect) || r.answersCorrect>r.attempts)) ||
        !['readingMs','playMs','attempts','reasonsCorrect','evidenceCorrect','retry','defeats','hints','rereads','tacticalErrors'].every(key=>nonnegative(r[key])))) {
    throw new Error('Ver.1.0のバックアップ形式と内容を確認してください。');
  }
  return {progress:p,history:h};
}

export function battleGuide(question) {
  const enemies=[...question.enemies,...question.rules.flatMap(r=>[r.then.spawn].flat().filter(Boolean))];
  return enemies.filter(e=>e.boss).map(enemy=>({
    name:enemy.name ?? '番人',
    steps:enemy.phases.map((_,i)=>{
      const phase=bossPhase(question.stageId,enemy.phases,i);
      const unlock=unlockInstruction(phase);
      return '第'+(i+1)+'段階：'+(phase.summon?'小さな守り手を先に倒す。':'')+
        (unlock?unlock+'。':'')+magicNames[phase.element]+'を1回当てると、この形態の間は剣が有効になる。';
    }),
  }));
}
