import { magicNames, unlockInstruction } from './combat.js';
import { Game, maxHP, maxMP } from './game.js';
import { music } from './music.js';
import { renderer } from './render.js';
import { initial, storage, newRecord, historyCsv } from './storage.js';
import { input } from './input.js';
import { backupFormat, battleGuide, chapters, chooseVariant, discovery, readBackup, readingLevels, routeClosing, selectRoute } from './campaign.js';
import { validateBank } from './question-data.js';
import { questionEditor } from './question-editor.js';

const $ = selector => document.querySelector(selector);
const modal = $('#modal');
const body = $('#dialog-body');
const draw = renderer($('#world'),$('#minimap'));
const toggleMusic=music($('#music'));
const slotLabels=['炎魔法','氷魔法','回復薬','雷魔法'];
const playfield=$('.playfield');
if (window.ResizeObserver) new ResizeObserver(([{contentRect:{width,height}}])=>{
  const canvas=$('#world');
  playfield.style.setProperty('--map-width',Math.min(width,height*canvas.width/canvas.height)+'px');
}).observe(playfield);
const touchDevice = matchMedia('(any-pointer: coarse)');
let stages, questions, game, record, panel, reading, toastTimer, audio;
let editorBank, previewSession, answerSince;
const store = storage(() => toast('ブラウザの保存を利用できません。'));
const snapshot=store.read('snapshot',{progress:initial(),history:[]});
let save=snapshot.progress, records=snapshot.history;
const writeSave=()=>!previewSession && store.write('snapshot',{progress:save,history:records});
const writeHistory=writeSave;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function paragraph(text, className) { body.append(el('p',text,className)); }
function buttons(...items) {
  const row = el('div',undefined,'actions');
  for (const [label,callback,primary,disabled] of items) {
    const button = el('button',label,primary?'primary':undefined);
    button.type = 'button';
    button.disabled = Boolean(disabled);
    button.addEventListener('click',callback);
    row.append(button);
  }
  body.append(row);
}
function toast(text) {
  clearTimeout(toastTimer);
  $('#toast').textContent = text;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; },2900);
}
function sound(kind) {
  if (!save.settings.sound || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(()=>{});
    const wave = audio.createOscillator();
    const gain = audio.createGain();
    const notes = { slash:[260,95], magic:[330,780], pickup:[490,820], hurt:[170,70], win:[350,990] };
    const [a,b] = notes[kind];
    const now = audio.currentTime;
    wave.type = kind === 'slash' ? 'square' : 'triangle';
    wave.frequency.setValueAtTime(a,now);
    wave.frequency.exponentialRampToValueAtTime(b,now+.16);
    gain.gain.setValueAtTime(.065,now);
    gain.gain.exponentialRampToValueAtTime(.001,now+.2);
    wave.connect(gain).connect(audio.destination);
    wave.start();
    wave.stop(now+.21);
  } catch {
    // Sound is optional on browsers that block playback.
  }
}
function stopReading() {
  if (!reading) return;
  reading.record.readingMs += Math.max(0,Math.round(performance.now()-reading.since));
  reading = undefined;
  writeHistory();
}
function stopAnswerClock() {
  if (answerSince===undefined) return;
  game.answerElapsed=(game.answerElapsed ?? 0)+performance.now()-answerSince;
  answerSince=undefined;
}
function open(name,title) {
  stopAnswerClock();
  stopReading();
  controls.clear();
  panel = name;
  modal.dataset.view=name;
  $('#dialog-title').textContent = title;
  $('#close').hidden = name === 'defeat';
  body.replaceChildren();
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function close() {
  stopAnswerClock();
  stopReading();
  panel = undefined;
  modal.close();
  controls.clear();
}
$('#close').addEventListener('click',close);
modal.addEventListener('cancel',event => {
  event.preventDefault();
  if (panel !== 'defeat') close();
});
window.addEventListener('pagehide',()=>{ stopAnswerClock(); stopReading(); writeHistory(); });
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) stopAnswerClock();
  else if (modal.open && panel==='plan' && !record?.attempts && body.querySelector('.answer-layout')) {
    answerSince=performance.now();
  }
});

function applySettings() {
  document.documentElement.style.setProperty('--reading-size',save.settings.text+'px');
  const touch = save.settings.touch === 'on' || (save.settings.touch === 'auto' && touchDevice.matches);
  const visible = Boolean(game) && touch;
  $('#touch-pad').hidden = !visible;
  document.body.classList.toggle('touch-active',visible);
}
touchDevice.addEventListener('change',applySettings);

function updateObjective() {
  const box=$('#objective');
  box.hidden=!game;
  if (!game) return;
  const {plan}=game.question;
  const missing=plan.sources.filter(id=>!game.notes.has(id));
  const title=game.objects.find(o=>o.id===plan.destination).name;
  const text=game.finished?'ミッションクリア':game.arenaActive?'番人を倒そう。':
    missing.length?missing.map(id=>game.objects.find(o=>o.id===id).name).join('と')+'を読もう。':
    !game.flags.has('planned')?'文章を読んで、行動を選ぼう。':
    game.flags.has('aligned')?'番人の門へ行こう。':title+'へ行き、調べよう。';
  const current=$('#objective-text');
  if (current.textContent!==text) current.textContent=text;
  const choose=$('#choose-action');
  choose.hidden=Boolean(missing.length || game.flags.has('planned'));
}

function updateBossGuide() {
  const guide=$('#boss-guide');
  const boss=game?.activeBoss;
  guide.hidden=!boss;
  if (!boss) return;
  const phase=game.phase(boss);
  const heading=(boss.name ?? '番人')+'　形態 '+(boss.phase+1)+' / '+boss.phases.length;
  const head=$('#boss-form');
  if (head.textContent!==heading) head.textContent=heading;
  const magic=magicNames[phase.element];
  const status=phase.unlock&&boss.magicUnlocked?magic+'が有効になった！':phase.unlock?unlockInstruction(phase):'弱点：'+magic;
  const next=game.supports(boss)?'小さな守り手を先に倒そう。':
    boss.exposed?'剣で攻撃しよう！':phase.unlock&&!boss.magicUnlocked?'この形態の間、解除状態が続きます。':magic+'を1回当てよう。';
  const statusNode=$('#boss-status');
  const instruction=$('#boss-next');
  if (statusNode.textContent!==status) statusNode.textContent=status;
  if (instruction.textContent!==next) instruction.textContent=next;
}

function updateHUD() {
  updateObjective();
  updateBossGuide();
  if (!game) return;
  const p = game.player;
  const stats = `Lv.${save.level}　HP ${p.hp}/${maxHP(save)}　MP ${Math.floor(p.mp)}/${maxMP(save)}　気力 ${Math.floor(p.stamina)}`;
  const cooldown = p.cast > 0 ? '　魔法準備中' : '';
  if ($('#stats').textContent !== stats + cooldown) $('#stats').textContent = stats + cooldown;
  const slotLabel=slotLabels[game.slot];
  if ($('#touch-slot').textContent!==slotLabel) $('#touch-slot').textContent=slotLabel;
  document.querySelectorAll('[data-slot]').forEach(button => {
    const active = +button.dataset.slot === game.slot;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',active);
  });
}
function syncScreen() {
  $('#title').hidden = Boolean(game);
  for (const name of ['restart','pause','field-notes','field-menu']) $('#'+name).hidden = !game;
  $('#clear-result').hidden = !game?.finished;
  $('#end-preview').hidden = !previewSession;
  $('#journal').disabled = !game;
  $('#chapter').textContent = game ? `${previewSession?'テストプレイ / ':''}第${game.stage.chapter}章　${chapters[game.stage.chapter-1]}` : '冒険の書';
  $('#heading').textContent = game?.stage.name ?? '失われた王国';
  $('#location').textContent = game ? '◆　'+game.stage.place : '◆　七つの封印';
  $('#mission').textContent = game?.question.mission ?? '七つの封印を追い、王国が滅びた夜の記録をたどろう。';
  if (!game) $('#stats').textContent = '';
  $('#start').textContent = save.unlocked > 1 ? '▶　冒険をつづける' : '▶　冒険をはじめる';
  applySettings();
  updateHUD();
}

function shuffled(items) {
  const list=items.slice();
  for (let i=list.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}
function start(id, repeat = false) {
  if (previewSession) {
    close();
    return launchGame(stages.find(s=>s.id===previewSession.draft.question.stageId),previewSession.draft.question);
  }
  const stage=stages?.find(s=>s.id===id);
  if (!stage || id>save.unlocked) return;
  if (id>=5 && !save.route) return showRoute();
  const problem=chooseVariant(questions,id,save,repeat);
  if (!problem) return toast('このミッションの資料がありません。');
  close();
  launchGame(stage,problem);
}

function showRoute() {
  open('route','取引記録をどうするか');
  paragraph('取引記録は偽印の証拠だが、証人の名も残っている。公開を選ぶと村人の協力が得られ、伏せると証人を守りながら調査できる。');
  buttons(...[
    ['村人に記録を公開する','disclose'],
    ['証人の名前を伏せる','protect'],
  ].map(([label,route])=>[label,()=>{
    if (!selectRoute(save,route)) return;
    writeSave();
    start(5);
  }]));
}

function launchGame(stage,problem) {
  const repeated=records.filter(r=>r.stage===stage.id).length;
  record={...newRecord(problem),difficulty:save.settings.reading,retry:repeated?1:0};
  records.push(record);
  writeSave();
  const plan={...problem.plan,options:shuffled(problem.plan.options)};
  game = new Game(stage,{...problem,plan},save,{
    toast, sound, wrong, read, defeat, complete, plan:showPlan, persist:writeSave,
    tactics() {
      record.tacticalErrors++;
      toast('攻撃が通らない。記録の「番人の戦い方」を見よう。');
      writeHistory();
    },
    answer(correct) {
      if (!record.attempts) record.firstCorrect=correct;
      record.attempts++;
      record.answersCorrect+=Number(correct);
      writeHistory();
    },
  });
  syncScreen();
  toast(stage.id===5?routeClosing(save.route):'画面の「次の目標」を見て進もう。');
}
function showEditor(draft) {
  if (!questions || previewSession) return;
  open('editor','保護者向け　問題管理');
  editorBank ??= store.read('question-drafts-ten-levels',questions);
  questionEditor(body,{
    bank:editorBank,published:questions,stages,draft,
    legacyDrafts:store.read('question-drafts-reading',null) ?? store.read('question-drafts-v2',null),
    save(next) {
      if (!store.write('question-drafts-ten-levels',next)) return false;
      editorBank=next;
      return true;
    },
    preview(question,originalId) {
      close();
      previewSession={game,record,records,save,draft:{question,originalId}};
      save=structuredClone(save);
      save.settings.reading=question.difficulty;
      records=[];
      start(question.stageId);
    },
  });
}

function endPreview() {
  if (!previewSession) return;
  close();
  const original=previewSession;
  previewSession=undefined;
  ({ game,record,records,save }=original);
  syncScreen();
  showEditor(original.draft);
}

function wrong(message) {
  record.mistakes.push(message);
  if (panel!=='plan') {
    const destination=game.objects.find(o=>o.id===game.question.plan.destination);
    toast(game.flags.has('aligned')?'番人の門へ行こう。':destination.name+'を調べよう。');
  }
  writeHistory();
}
const readingGlossary = {
  木札:'きふだ', 車輪:'しゃりん', 予備:'よび', 手順:'てじゅん', 荷車:'にぐるま', 修理:'しゅうり', 段差:'だんさ',
  水車小屋:'すいしゃごや', 下流:'かりゅう', 石段:'いしだん', 避難:'ひなん', 岩室:'いわむろ', 税関:'ぜいかん', 封印:'ふういん', 命令書:'めいれいしょ', 広間:'ひろま', 霧:'きり', 灯:'あかり', 覆:'おお',
  古代遺跡:'こだいいせき', 遺跡:'いせき', 洞窟:'どうくつ', 魔物:'まもの',
  冒険者:'ぼうけんしゃ', 台座:'だいざ', 扉:'とびら', 燃料:'ねんりょう',
  倉庫:'そうこ', 手当て:'てあて', 薬草:'やくそう', 番人:'ばんにん',
};
const readingTerm = new RegExp('('+Object.keys(readingGlossary).join('|')+')','g');

function passage(text,highlight,container=body) {
  const line=el('p',undefined,'reading');
  function rubyText(parent,value) {
    for (const segment of value.split(readingTerm)) {
      if (!Object.hasOwn(readingGlossary,segment)) parent.append(segment);
      else {
        const ruby=el('ruby',segment);
        ruby.append(el('rt',readingGlossary[segment]));
        parent.append(ruby);
      }
    }
  }
  const match=highlight?text.indexOf(highlight):-1;
  if (match<0) rubyText(line,text);
  else {
    rubyText(line,text.slice(0,match));
    const mark=el('mark');
    rubyText(mark,highlight);
    line.append(mark);
    rubyText(line,text.slice(match+highlight.length));
  }
  container.append(line);
}

function read(note, reread = false, fromJournal = false) {
  open('reading',note.name);
  if (reread) record.rereads += 1;
  writeHistory();
  reading = {record,since:performance.now()};
  passage(note.text,game.planAttempts>=2 ? game.question.plan.highlights.find(h=>h.source===note.id)?.quote:undefined);
  if (!game.flags.has('planned') && game.question.plan.sources.every(id=>game.notes.has(id))) buttons(['行動を選ぶ',showPlan]);
  if (note.delivery && !game.finished && !fromJournal) {
    if (game.flags.has(note.id)) paragraph('この依頼は達成済みです。','muted');
    else buttons(['品物を届ける',()=>{
      const before = record.mistakes.length;
      game.operate(note);
      if (!game.finished && record.mistakes.length === before) close();
      else if (!game.finished && before === 0) paragraph('依頼を読み直し、品物と数を確認しよう。','muted');
    },true]);
  }
}
function showPlan() {
  if (!game) return;
  const {plan,hints}=game.question;
  const notes=plan.sources.map(id=>game.objects.find(o=>o.id===id));
  open('plan','行動を選ぶ');
  if (game.flags.has('planned')) {
    paragraph($('#objective-text').textContent);
    return;
  }
  const missing=notes.filter(note=>!game.notes.has(note.id));
  if (missing.length) {
    paragraph(game.stage.place+'で、先に次の資料を読もう。');
    for (const note of missing) {
      const [x,y]=game.stage.start;
      const horizontal=note.x>x+15?'右':note.x<x-15?'左':'';
      const vertical=note.y>y+10?'下':note.y<y-10?'上':'';
      const location=horizontal||vertical ? '出発地点の'+horizontal+vertical : '出発地点の近く';
      paragraph(note.name+' — '+location);
    }
    return;
  }
  const failures=game.planAttempts;
  const layout=el('div',undefined,'answer-layout');
  const sources=el('section',undefined,'answer-sources');
  sources.setAttribute('aria-label','回答に必要な文章');
  for (const note of notes) {
    sources.append(el('h3',note.name));
    passage(note.text,failures>=2?plan.highlights.find(h=>h.source===note.id)?.quote:undefined,sources);
  }
  const response=el('section',undefined,'answer-response');
  response.setAttribute('aria-label','質問と選択肢');
  response.append(el('h3',plan.prompt,'prompt'));
  if (failures===1) response.append(el('p','もう一度、文章を読もう。','clue'));
  if (failures===2) response.append(el('p','色のついた文に注目しよう。','clue'));
  if (failures>=3) response.append(el('p','ヒント　'+hints[0],'clue'));
  const choices=el('div',undefined,'rows plan-choices');
  plan.options.forEach((option,index)=>{
    const button=el('button',option.text);
    button.type='button';
    button.addEventListener('click',()=>{
      stopAnswerClock();
      if (!record.attempts) record.answerMs=Math.round(game.answerElapsed ?? 0);
      game.propose(index);
      if (game.flags.has('planned')) {
        updateObjective();
        open('answer-result','正解');
        passage(game.question.explanation);
        paragraph('次の目標　'+$('#objective-text').textContent,'clue');
        buttons(['冒険に戻る',close,true]);
      } else {
        if (game.planAttempts===2 || game.planAttempts===3) {
          record.hints++;
          writeHistory();
        }
        showPlan();
      }
    });
    choices.append(button);
  });
  response.append(choices);
  layout.append(sources,response);
  body.append(layout);
  if (!record.attempts) answerSince=performance.now();
}

function journal() {
  if (!game) return;
  open('journal','ミッション・冒険の記録');
  paragraph(game.question.mission);
  const notes=game.objects.filter(o=>game.notes.has(o.id));
  if (!notes.length) paragraph('まだ読んだ文章はありません。マップの人や本を調べよう。','muted');
  for (const note of notes) buttons([note.name,()=>read(note,true,true)]);
  if (!game.flags.has('planned') && game.question.plan.sources.every(id=>game.notes.has(id))) buttons(['行動を選ぶ',showPlan]);
  if (battleGuide(game.question).length) buttons(['番人の戦い方',showBattleGuide]);
  if (Object.keys(save.archive).length) buttons(['これまでの物語',archivePanel]);
}

function showBattleGuide() {
  const guide=battleGuide(game.question);
  open('battle-guide','番人の戦い方');
  for (const boss of guide) {
    body.append(el('h3',boss.name));
    for (const step of boss.steps) paragraph(step);
  }
  buttons(['冒険に戻る',close,true]);
}
function prologue() {
  open('prologue','序章　鐘が途切れた夜');
  passage('王国は七つの封印で守られていた。ある夜、封印が破られ、明け方には王城の灯が消えた。生き残ったあなたに残されたのは、補修係が結ぶ赤い糸と、村へ向かえと書かれた紙切れだけ。');
  passage('村の鐘番レナなら、その夜に何が起きたか知っているかもしれない。だがクロウ村に着くと、鐘だけがひとりでに鳴り、広場に人の姿はなかった。');
  buttons(['タイトルに戻る',close,true]);
}
function archivePanel() {
  open('archive','王国の証拠帳');
  for (const entry of Object.values(save.archive)) {
    body.append(el('h3',entry.title));
    passage(entry.text);
  }
  buttons(['現地の資料に戻る',journal]);
}
function defeat() {
  record.defeats += 1;
  writeHistory();
  open('defeat','冒険者は力尽きた');
  paragraph('体力と魔力を回復して、入口からこのミッションを続けよう。');
  buttons(['入口へ戻る',()=>{
    game.retry();
    close();
  },true],['別の問題に挑戦',()=>start(game.stage.id,true)]);
}
function complete() {
  record.cleared = true;
  record.firstSuccess = !record.mistakes.length;
  const id = game.stage.id;
  discovery(save,game.stage,game.question);
  save.unlocked = Math.min(stages.length,Math.max(save.unlocked,id+1));
  $('#clear-result').hidden = false;
  showClearResult();
  writeSave();
  writeHistory();
  sound('win');
}
function showClearResult() {
  if (!game?.finished) return;
  const id = game.stage.id;
  open('complete',id===stages.length?'第3章までクリア':'ミッションクリア');
  passage(game.question.explanation);
  paragraph(record.firstSuccess?'初回成功　・　回復薬を1つ獲得':`読解の誤答 ${record.mistakes.length}回　・　回復薬を1つ獲得`);
  if (previewSession) buttons(['問題の編集に戻る',endPreview,true],['テストをやり直す',()=>start(id,true)]);
  else {
    if (id===stages.length) paragraph(routeClosing(save.route));
    buttons(id<stages.length?(id===4&&!save.route?['取引記録の扱いを決める',showRoute,true]:['次のミッション',()=>start(id+1),true]):['章を選ぶ',stageMenu,true],
    ['もう一度挑戦',()=>start(id,true)]);
  }
  $('#dialog-title').focus();
}
function spellMenu() {
  open('spells','魔法・道具');
  const slots=el('div',undefined,'rows');
  slotLabels.forEach((label,index)=>{
    const button=el('button',label);
    button.setAttribute('aria-pressed',String(game.slot===index));
    button.addEventListener('click',()=>{
      game.slot=index;
      close();
    });
    slots.append(button);
  });
  body.append(slots);
  buttons(['メニューへ戻る',pause]);
}
function minimapMenu() {
  open('map','周辺地図');
  const image=el('canvas');
  const map=$('#minimap');
  image.width=map.width;
  image.height=map.height;
  image.className='menu-map';
  image.setAttribute('aria-label',map.getAttribute('aria-label'));
  image.getContext('2d').drawImage(map,0,0);
  body.append(image);
  buttons(['メニューへ戻る',pause]);
}
function pause() {
  if (!game) return;
  open('pause','冒険メニュー');
  buttons(['冒険にもどる',close,true],['魔法・道具',spellMenu],['所持品・装備',bag],
    ['冒険の記録',journal],['周辺地図',minimapMenu],['設定',settings]);
  const bgm=el('button',$('#music').textContent);
  bgm.setAttribute('aria-pressed',$('#music').getAttribute('aria-pressed'));
  bgm.addEventListener('click',async()=>{
    await toggleMusic();
    bgm.textContent=$('#music').textContent;
    bgm.setAttribute('aria-pressed',$('#music').getAttribute('aria-pressed'));
  });
  const more=el('div',undefined,'actions');
  more.append(bgm);
  body.append(more);
  if (previewSession) buttons(['テストプレイ終了',endPreview]);
  if (game.finished) buttons(['クリア結果',showClearResult]);
  buttons(['ステージ選択',stageMenu],['もう一度挑戦',()=>start(game.stage.id,true)],['タイトルに戻る',()=>{
    close();
    game=undefined;
    syncScreen();
  }]);
}
function stageMenu() {
  if (previewSession) return endPreview();
  open('stages','ステージ選択');
  if (!stages) return paragraph('ステージデータを読み込んでいます。');
  const rows = el('div',undefined,'rows');
  for (const stage of stages) {
    const status = save.cleared.includes(stage.id)?' ✓':stage.id>save.unlocked?' 鍵付き':'';
    const button = el('button',`第${stage.chapter}章　${stage.name}${status}`);
    button.disabled = stage.id>save.unlocked;
    button.addEventListener('click',()=>start(stage.id));
    rows.append(button);
  }
  body.append(rows);
}
function bag() {
  open('bag','所持品・装備');
  paragraph(`Lv.${save.level}　経験値 ${save.xp}/${save.level*45}　所持金 ${save.gold} G`);
  paragraph(`剣 +${save.weapon}　防具 +${save.armor}`);
  const items = Object.entries({...save.inventory,...game?.inventory}).filter(([,n])=>n>0);
  paragraph(items.map(([name,n])=>name+' × '+n).join('　') || '所持アイテムなし');
  if (!save.charm) buttons(['護符を買う（25 G）',()=>{
    if (save.gold<25) return;
    save.gold-=25;
    save.charm=true;
    writeSave();
    bag();
  },false,save.gold<25]);
  else paragraph('護符を装備中。戦闘で受けるダメージを1軽減します。');
  buttons(['回復薬を買う（10 G）',()=>{
    if (save.gold<10) return;
    save.gold-=10;
    save.inventory.回復薬++;
    writeSave();
    bag();
  },false,save.gold<10]);
  for (const [key,label] of [['weapon','剣'],['armor','防具']]) {
    const cost = 20 + save[key]*15;
    buttons([`${label}を強化（${cost} G）`,()=>{
      if (save.gold<cost) return;
      save.gold-=cost;
      save[key]+=1;
      writeSave();
      sound('pickup');
      bag();
    },false,save.gold<cost]);
  }
}
function confirmClear(key) {
  if (previewSession) return;
  const history = key==='history';
  open('confirm',history?'学習履歴の削除':'冒険の初期化');
  paragraph(history?'このブラウザに保存された学習履歴をすべて削除します。':'ステージ進行、レベル、装備、所持品、設定を初期化します。');
  buttons(['キャンセル',history?historyPanel:settings,true],['削除を実行',()=>{
    if (history) {
      records = [];
      writeHistory();
      if (game && !game.finished) {
        close();
        game = undefined;
        syncScreen();
      }
      historyPanel();
    } else {
      save = initial();
      writeSave();
      game = undefined;
      syncScreen();
      close();
    }
  }]);
}
function settings() {
  open('settings','設定');
  const form = el('div',undefined,'settings');
  const fields = [
    ['reading','読解の難易度',readingLevels.map(n=>[n,'Lv.'+n])],
    ['combat','戦闘の難易度',[['easy','やさしい'],['normal','ふつう'],['hard','むずかしい']]],
    ['text','文章の文字サイズ',[18,20,22,24,26].map(n=>[n,n+' px'])],
    ['touch','タッチ操作',[['auto','自動'],['on','表示'],['off','非表示']]],
    ['sound','効果音',[['true','あり'],['false','なし']]],
  ];
  for (const [key,title,choices] of fields) {
    const label = el('label',title);
    const select = el('select');
    for (const [value,name] of choices) {
      const option = el('option',name);
      option.value = value;
      select.append(option);
    }
    select.value = save.settings[key];
    select.addEventListener('change',()=>{
      save.settings[key] = key==='reading'||key==='text'?+select.value:key==='sound'?select.value==='true':select.value;
      writeSave();
      applySettings();
    });
    label.append(select);
    form.append(label);
  }
  body.append(form);
  paragraph('読解レベルは、次にステージを始めるときに反映されます。','muted');
  buttons(['冒険を初期化',()=>confirmClear('progress')],['セーブのバックアップ・復元',backupPanel]);
}
function backupPanel() {
  if (previewSession) return;
  open('backup','セーブのバックアップ・復元');
  paragraph('この版の進行と学習履歴をまとめて保存します。復元すると、現在のVer.1.0のデータが置き換わります。');
  buttons(['バックアップを書き出す',()=>{
    const blob=new Blob([JSON.stringify({format:backupFormat,progress:save,history:records},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const link=el('a');
    link.href=url;
    link.download='seven-seals-save.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }]);
  const file=el('input');
  file.type='file';
  file.accept='.json';
  file.setAttribute('aria-label','復元するバックアップ');
  body.append(file);
  buttons(['内容を確認',async()=>{
    try {
      if (!file.files[0]) throw new Error('ファイルを選んでください。');
      const next=readBackup(JSON.parse(await file.files[0].text()),stages.length);
      if (panel!=='backup' || !file.isConnected) return;
      open('restore','バックアップの復元');
      paragraph(`ミッションクリア ${next.progress.cleared.length}件、学習履歴 ${next.history.length}件。`);
      buttons(['復元する',()=>{
        if (!store.write('snapshot',next)) return;
        stopReading();
        save=next.progress;
        records=next.history;
        game=undefined;
        syncScreen();
        close();
      },true],['キャンセル',backupPanel]);
    } catch(error) { if (file.isConnected) paragraph(error.message); }
  }]);
}

const rate = (list, test) => list.length ? Math.round(100*list.filter(test).length/list.length)+'%' : '—';
function table(headers, rows) {
  const wrapper = el('div',undefined,'scroll');
  const table = el('table');
  const head = table.createTHead().insertRow();
  for (const label of headers) head.append(el('th',label));
  const tbody = table.createTBody();
  for (const row of rows) {
    const tr = tbody.insertRow();
    for (const value of row) tr.append(el('td',value));
  }
  wrapper.append(table);
  body.append(wrapper);
}
function historyPanel() {
  open('history','保護者向け　学習履歴');
  const success = r=>r.firstSuccess;
  paragraph(`プレイ ${records.length} 回　・　初回成功率 ${rate(records,success)}　・　ヒント使用率 ${rate(records,r=>r.hints>0)}`);
  const revised=records.filter(r=>Number.isInteger(r.answersCorrect));
  const first=revised.filter(r=>typeof r.firstCorrect==='boolean');
  paragraph('回答の初回正解率 '+rate(first,r=>r.firstCorrect));
  const answers=revised.reduce((n,r)=>n+r.attempts,0);
  const correct=revised.reduce((n,r)=>n+r.answersCorrect,0);
  const retries=records.reduce((n,r)=>n+r.retry,0);
  const seconds=Math.round(records.reduce((n,r)=>n+r.playMs,0)/1000);
  const defeats=records.reduce((n,r)=>n+r.defeats,0);
  paragraph(`行動の正答率 ${answers?Math.round(correct*100/answers)+'%':'—'}　再挑戦 ${retries}回　操作 ${seconds}秒　戦闘での敗北 ${defeats}回`);
  paragraph('初回成功は、読解に関する誤った行動をせずにクリアした記録です。割合には未クリアの挑戦も含みます。','muted');
  const dimensions = [
    ['問題の種類',[...new Set(records.map(r=>r.type))].sort(),(r,k)=>r.type===k],
    ['問題ID',[...new Set(records.map(r=>r.problem))].sort(),(r,k)=>r.problem===k],
    ['読解レベル',readingLevels,(r,k)=>r.difficulty===k],
  ];
  for (const [title,labels,match] of dimensions) {
    table([title,'挑戦数','クリア率','初回成功率'],labels.map(label=>{
      const group = records.filter(r=>match(r,label));
      return [label,group.length,rate(group,r=>r.cleared),rate(group,success)];
    }));
  }
  body.append(el('h3','プレイ履歴'));
  table(['日時','ミッション','問題','難易度','回答','結果','誤答','ヒント','初回回答秒','戦闘失敗'],records.slice().reverse().map(r=>[
    new Date(r.date).toLocaleString('ja-JP'),stages?.find(s=>s.id===r.stage)?.name ?? r.stage,r.problem,'Lv.'+r.difficulty,
    r.firstCorrect===true?'初回正解':r.answersCorrect?'正解':r.answersCorrect===undefined?'旧形式':r.attempts?'誤答':'未回答',r.cleared?'クリア':'未クリア',
    r.mistakes.length?r.mistakes.join(' / '):'0',r.hints,r.answerMs==null?'—':(r.answerMs/1000).toFixed(1),r.defeats,
  ]));
  buttons(['CSV出力',()=>{
    const url = URL.createObjectURL(new Blob([historyCsv(records)],{type:'text/csv;charset=utf-8'}));
    const link = el('a');
    link.href = url;
    link.download = 'reading-history.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  },true],['学習履歴を削除',()=>confirmClear('history')]);
}

function playable() { return Boolean(game && !modal.open && !game.knockedOut); }
function perform(action) {
  if (!playable()) return;
  if (action==='journal') return journal();
  if (action==='pause') return pause();
  if (game.finished) {
    if (action==='interact') showClearResult();
    return;
  }
  if (action==='cycle') game.slot = (game.slot+1)%4;
  else if (action.startsWith('slot')) game.slot = +action.at(-1);
  else if (action==='attack') game.attack();
  else if (action==='cast') game.cast();
  else if (action==='strong') game.attack(true);
  else if (action==='heal') game.heal();
  else if (action==='guard') game.guard();
  else if (action==='dodge') game.dodge();
  else if (action==='interact') game.interact();
}
const controls = input({playable,action:perform});
for (const [selector,callback] of [
  ['#choose-action',showPlan],['#prologue',prologue],['#journal',journal],['#field-notes',journal],['#pause',pause],['#field-menu',pause],
  ['#bag',bag],['#restart',()=>start(game.stage.id,true)],
  ['#clear-result',showClearResult],['#end-preview',endPreview],
  ['#start',()=>save.unlocked>1?stageMenu():start(1)],
  ['[data-panel="stages"]',stageMenu],['[data-panel="history"]',historyPanel],
  ['[data-panel="settings"]',settings],
  ['[data-panel="editor"]',()=>showEditor()],
]) $(selector).addEventListener('click',callback);
document.querySelectorAll('[data-slot]').forEach(button=>{
  button.addEventListener('click',()=>perform('slot'+button.dataset.slot));
});
let prev = 0;
function frame(time) {
  const step = Math.min(.04,(time-prev)/1000);
  prev = time;
  if (playable() && !game.finished) {
    record.playMs+=Math.round(step*1000);
    if (Math.floor(record.playMs/10000)!==Math.floor((record.playMs-Math.round(step*1000))/10000)) writeHistory();
    game.tick(step,...controls.movement());
    if (controls.attacking() && playable()) game.attack();
  }
  if (stages) draw(game,game?.stage ?? stages[0],time/1000);
  updateHUD();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
syncScreen();
try {
  [stages,questions] = await Promise.all(['stages','questions'].map(async name=>{
    const response = await fetch('./data/'+name+'.json');
    if (!response.ok) throw new Error(name);
    return response.json();
  }));
  const last=store.read('published-easier-reading',null);
  if (last && !validateBank(last,stages).length) questions=last;
  if (navigator.onLine) {
    try {
      const update=await fetch('./data/questions.json?refresh=1&reading=4',{cache:'no-cache',signal:AbortSignal.timeout(2400)});
      if (update.ok) {
        const received=await update.json();
        if (!validateBank(received,stages).length) {
          questions=received;
          if (JSON.stringify(last)!==JSON.stringify(received)) store.write('published-easier-reading',received);
        }
      }
    } catch {
      // The bundled or last validated edition is available offline.
    }
  }
  if (validateBank(questions,stages).length) throw new Error('question bank');
  $('#start').disabled = false;
} catch {
  $('#load-error').textContent = '冒険データを読み込めません。ページを再読み込みしてください。';
}
if ('serviceWorker' in navigator && stages) {
  navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
