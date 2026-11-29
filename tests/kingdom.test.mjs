import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Game } from '../kingdom/js/game.js';
import { spells } from '../kingdom/js/combat.js';
import { initial, newRecord, historyCsv } from '../kingdom/js/storage.js';
import { backupFormat, battleGuide, readingLevels, chooseVariant, discovery, readBackup, selectRoute, routeClosing } from '../kingdom/js/campaign.js';
import { importQuestions, questionsCsv, validateBank, validateQuestion } from '../kingdom/js/question-data.js';

const read=name=>JSON.parse(readFileSync(new URL('../kingdom/data/'+name+'.json',import.meta.url)));
const stages=read('stages'), questions=read('questions');
const noop=()=>{};
const index=choices=>choices.findIndex(choice=>choice.correct);
function make(q) {
  const events={wrong:0,wins:0};
  const game=new Game(stages.find(s=>s.id===q.stageId),q,initial(),{
    toast:noop,sound:noop,persist:noop,read:noop,defeat:noop,complete:()=>events.wins++,wrong:()=>events.wrong++,
  });
  return {game,events};
}
function prepare(game) {
  const p=game.question.plan;
  for (const id of p.sources) game.notes.add(id);
  game.propose(index(p.options));
}
function advance(game,seconds) {
  for (let dt=0;dt<seconds;dt+=.02) game.tick(.02,0,0);
}
function operate(game,id) { game.operate(game.objects.find(o=>o.id===id)); }
function face(p,e) {
  const gap=Math.hypot(p.x-e.x,p.y-e.y);
  p.direction=[(e.x-p.x)/gap,(e.y-p.y)/gap];
}
function fight(game,boss) {
  const p=game.player;
  // Geometry and phase rules are exercised independently of character movement.
  p.invincible=200;
  for (let attempt=0;attempt<18 && !game.finished;attempt++) {
    const support=game.enemies.find(e=>e.arena && e.role==='support' && e.hp>0);
    if (support) {
      const hp=boss.hp;
      game.hitSpell(boss,spells.find(s=>s?.id===game.phase(boss).element));
      assert.equal(boss.hp,hp);
      assert.equal(boss.exposed,false);
      Object.assign(p,{x:support.x-19,y:support.y});
      for (let i=0;i<5 && support.hp;i++) {
        face(p,support);
        game.attack();
        advance(game,.35);
      }
      assert.equal(support.hp,0);
    }
    advance(game,1.05);
    if (p.mp<12) advance(game,4.5);
    Object.assign(p,{x:Math.max(game.stage.arena.x+16,boss.x-22),y:boss.y});
    const phase=game.phase(boss);
    if (phase.unlock && !boss.magicUnlocked) {
      if (phase.unlock==='dodge') game.dodge();
      else game.guard();
      assert.ok(boss.magicUnlocked);
      advance(game,.85);
      Object.assign(p,{x:Math.max(game.stage.arena.x+16,boss.x-22),y:boss.y});
    }
    if (!boss.exposed) {
      game.slot=spells.findIndex(spell=>spell?.id===phase.element);
      face(p,boss);
      game.cast();
      advance(game,.22);
      assert.equal(boss.status,spells[game.slot].effect);
    }
    face(p,boss);
    game.attack();
  }
  assert.equal(boss.phase,2);
  assert.ok(game.finished);
  assert.equal(game.blocked(game.stage.arena.x+4,145,6),false);
}

for (const q of questions) test('七つの封印 '+q.id+' の読解、配置、クリア',()=>{
  const {game,events}=make(q);
  const p=q.plan;
  game.propose(index(p.options));
  assert.ok(!game.flags.has('planned'));
  prepare(game);
  assert.ok(game.flags.has('planned'));
  operate(game,p.destination);
  if (game.stage.arena) {
    operate(game,'gate');
    const boss=game.enemies.find(e=>e.boss);
    assert.ok(boss && game.arenaActive);
    assert.equal(game.clear({x:315,y:145},boss),false);
    fight(game,boss);
  }
  assert.equal(events.wins,1);
});

test('誤答3回後も増援・ロックが発生せず、同じ問題を正答してクリアできる',()=>{
  const q=questions[0], {game,events}=make(q), p=q.plan;
  const roster=game.enemies.map(e=>e.id);
  for (const id of p.sources) game.notes.add(id);
  const wrong=p.options.findIndex(option=>!option.correct);
  for (let i=0;i<3;i++) game.propose(wrong);
  assert.equal(events.wrong,3);
  assert.equal(game.planAttempts,3);
  assert.deepEqual(game.enemies.map(e=>e.id),roster);
  assert.ok(!game.flags.has('planned'));
  game.propose(index(p.options));
  assert.ok(game.flags.has('planned'));
  const wrongPlace=q.rules.find(rule=>rule.wrong).target;
  for (let i=0;i<3;i++) operate(game,wrongPlace);
  operate(game,p.destination);
  assert.equal(events.wins,1);
});

test('設定に一致する問題を全10レベルで出し、同じレベルの再挑戦では別問題になる',()=>{
  const progress=initial();
  assert.equal(progress.settings.reading,1);
  for (const level of readingLevels) {
    progress.settings.reading=level;
    for (const {id} of stages) {
      const a=chooseVariant(questions,id,progress);
      const b=chooseVariant(questions,id,progress,true);
      assert.equal(a.difficulty,level);
      assert.equal(b.difficulty,level);
      assert.notEqual(a.id,b.id);
    }
  }
});

test('分岐と証拠帳を保存・復元し、別版のバックアップをはじく',()=>{
  const routes=['disclose','protect'].map(route=>{
    const progress=initial();
    for (const stage of stages.slice(0,4)) discovery(progress,stage,questions.find(q=>q.stageId===stage.id));
    assert.ok(selectRoute(progress,route));
    assert.ok(!selectRoute(progress,route));
    const history=[newRecord(questions[0])];
    const value=JSON.parse(JSON.stringify({format:backupFormat,progress,history}));
    assert.deepEqual(readBackup(value,6),{progress,history});
    assert.throws(()=>readBackup({...value,format:'reading-dungeon-v1'},6));
    assert.ok(historyCsv(history).includes('根拠正答数'));
    return [chooseVariant(questions,5,progress).id,routeClosing(route)];
  });
  assert.notDeepEqual(routes[0],routes[1]);
});

test('公開データの到達可能性とJSON・CSV往復、無効な強調箇所の検出',()=>{
  assert.equal(stages.length,6);
  assert.deepEqual(validateBank(questions,stages),[]);
  assert.deepEqual(importQuestions(JSON.stringify(questions),false),questions);
  assert.deepEqual(importQuestions(questionsCsv(questions),true),questions);
  const bad=structuredClone(questions[0]);
  bad.plan.highlights[0].quote='本文にない語句';
  assert.ok(validateQuestion(bad,stages).length);
});

test('新版の閉鎖扉は強攻撃と氷を遮り、同じ距離の広間内では凍結後に攻撃できる',()=>{
  const {game}=make(questions.find(q=>q.id==='r3-k2-l3-1'));
  prepare(game);
  operate(game,game.question.plan.destination);
  operate(game,'gate');
  const boss=game.enemies.find(e=>e.boss);
  const {x,y}=game.stage.arena;
  Object.assign(game.player,{x:x-8,y,direction:[1,0]});
  Object.assign(boss,{x:x+20,y,rest:5,exposed:true});
  const hp=boss.hp;
  game.attack(true);
  assert.equal(boss.hp,hp);
  game.slot=1;
  game.cast();
  advance(game,.28);
  assert.equal(boss.status,null);
  assert.equal(game.projectiles.length,0);
  Object.assign(game.player,{x:x+20,y,cast:0,attack:0,direction:[1,0]});
  Object.assign(boss,{x:x+48,y,exposed:false});
  game.cast();
  advance(game,.2);
  assert.equal(boss.status,'freeze');
  game.attack(true);
  assert.ok(boss.hp<hp);
});

test('全120問の難易度、正解、目的地、資料数と文字数を照合する',()=>{
  // Each pair indexes the two destinations reviewed against its passage.
  const reviewedDestinations=[
    '01230132010123123101',
    '01231230230213022103',
    '01233012212120120321',
    '01231230231330132032',
    '01231230011201011001',
    '01231230232302232323',
  ];
  const ranges=[[20,40],[40,60],[60,90],[80,120],[100,150],[150,200],[150,210],[150,220],[170,230],[200,260]];
  assert.equal(questions.length,120);
  assert.equal(new Set(questions.map(q=>q.id)).size,120);
  for (const {id} of stages) for (const level of readingLevels) {
    assert.equal(questions.filter(q=>q.stageId===id && q.difficulty===level).length,2);
  }
  const distinct=new Set();
  for (const q of questions) {
    const variant=Number(q.id.at(-1));
    const answer=reviewedDestinations[q.stageId-1][(q.difficulty-1)*2+variant-1];
    assert.equal(q.plan.destination,'place'+answer,q.id);
    assert.equal(q.plan.options.filter(o=>o.correct).length,1,q.id);
    const sources=q.objects.filter(o=>o.text);
    assert.equal(sources.length,q.difficulty===10?2:1,q.id);
    const text=sources.map(o=>o.text).join('');
    const [min,max]=ranges[q.difficulty-1];
    assert.ok([...text].length>=min && [...text].length<=max,q.id);
    distinct.add(text);
    if (q.difficulty<=5) assert.equal(q.plan.options.length,3,q.id);
    else assert.ok(q.plan.options.length>=3 && q.plan.options.length<=4,q.id);
    const guides=battleGuide(q);
    assert.equal(guides.length,q.stageId%2?0:1);
    if (guides.length) assert.equal(guides[0].steps.length,3);
  }
  assert.equal(distinct.size,120);
});

test('改訂前の履歴と、初回回答時間を記録したLv.10のバックアップを復元できる',()=>{
  const progress=initial();
  progress.settings.reading=10;
  const old=newRecord(questions[0]);
  delete old.firstCorrect;
  delete old.answerMs;
  const recent={...newRecord(questions.find(q=>q.difficulty===10)),attempts:2,answersCorrect:1,firstCorrect:false,answerMs:2310};
  const value={format:backupFormat,progress,history:[old,recent]};
  assert.deepEqual(readBackup(value,6),{progress,history:[old,recent]});
  assert.match(historyCsv([old,recent]),/初回回答秒/);
  assert.match(historyCsv([old,recent]),/"2.31"/);
});

for (const stageId of [2,4,6]) for (const action of stageId===2?['dodge']:['guard','dodge']) {
  test('番人 '+stageId+' の'+action+'で最終形態を解除し、時間経過・攻撃・再挑戦を確認する',()=>{
    const q=questions.find(q=>q.id==='r3-k'+stageId+'-l3-2');
    const {game}=make(q);
    prepare(game);
    operate(game,q.plan.destination);
    operate(game,'gate');
    const boss=game.activeBoss;
    const p=game.player;
    p.invincible=100;
    const first=spells.find(s=>s?.id===game.phase(boss).element);
    game.hitSpell(boss,first);
    advance(game,5);
    assert.ok(boss.exposed); // The status animation can end before a sword hit.
    game.damage(boss,boss.max);
    assert.equal(boss.phase,1);
    assert.equal(boss.exposed,false);
    game.dodge(); // A dodge in an earlier form does not unlock the last form.
    game.damage(boss,boss.max);
    assert.equal(boss.phase,2);
    game.dodge(); // This input is still on cooldown.
    assert.equal(boss.magicUnlocked,false);
    const spell=spells.find(s=>s?.id===game.phase(boss).element);
    if (stageId===2) {
      assert.equal(spell.id,'thunder');
      advance(game,1.2);
      game.guard();
      assert.equal(boss.magicUnlocked,false);
    }
    const support=game.enemies.find(e=>e.arena && e.role==='support');
    if (support) {
      game.hitSpell(boss,spell);
      assert.equal(boss.exposed,false);
      game.damage(support,support.hp);
    }
    advance(game,1.5);
    game.hitSpell(boss,spell);
    assert.equal(boss.exposed,false);
    boss.rest=30;
    game[action]();
    assert.ok(boss.magicUnlocked);
    advance(game,6);
    game.hitSpell(boss,spell);
    assert.equal(boss.status,spell.effect);
    advance(game,5);
    assert.equal(boss.status,null);
    assert.ok(boss.exposed && boss.magicUnlocked);
    game.hitSpell(boss,spell);
    assert.equal(boss.status,spell.effect);
    Object.assign(p,{x:boss.x-22,y:boss.y,direction:[1,0]});
    const hp=boss.hp;
    game.attack();
    assert.ok(boss.hp<hp && boss.hp>0);
    assert.ok(boss.exposed && boss.magicUnlocked);
    p.invincible=0;
    p.hp=1;
    game.hurt(boss);
    assert.ok(game.knockedOut);
    game.retry();
    assert.equal(game.activeBoss,undefined);
    operate(game,'gate');
    assert.equal(game.activeBoss.phase,0);
    assert.equal(game.activeBoss.magicUnlocked,false);
  });
}

test('Lv.6〜10の60問は改訂前の内容を保持する',()=>{
  const high=questions.filter(q=>q.difficulty>=6);
  assert.equal(high.length,60);
  const digest=createHash('sha256').update(JSON.stringify(high)).digest('hex');
  assert.equal(digest,'5dc0d3bab7feb9bc0d7a9c24c4b00622e7cda2a9e8558a70dae9727ac903105a');
});
