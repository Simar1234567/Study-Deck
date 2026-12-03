// Run with node --test tests/smart-review.test.cjs; no installed dependencies.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function setup(){
 const html=fs.readFileSync(path.join(__dirname,'../BIO201_Appendicular_Ready_To_Study.html'),'utf8');
 const script=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n').replace(/init\(\);\s*$/,'');
 const ctx=vm.createContext({console,window:{addEventListener(){}},document:{addEventListener(){}}});
 vm.runInContext(script,ctx);
 vm.runInContext(`const c={id:'x',name:'A',action:'B',origin:'C',insertion:'D'};const d={cards:[c],progress:{}};const t=1800000000000;const fields=n=>fieldKeys(c).map((key,i)=>({key,correct:i<n}));`,ctx);
 return code=>vm.runInContext(code,ctx);
}
test('partial scores and perfect mastery require no waiting or scheduled dates',()=>{
 const run=setup();
 for(const [n,state] of [[1,'partially_known'],[3,'well_known'],[0,'needs_review'],[4,'perfect']])assert.equal(run(`recordReview(d,c,fields(${n}),t).state`),state);
 assert.equal(run('d.progress.x.due'),undefined);
 assert.equal(run('d.progress.x.intervalMs'),undefined);
 assert.equal(run("smartPool(d,'learn',t).length"),1);
 run('d.progress.x.due=t+365*DAY');
 assert.equal(run("smartPool(d,'learn',t).length"),1);
 assert.equal(run("smartPool(d,'review',t).length"),0);
 assert.equal(run('dueLabel(d,c)'), 'Ready to study');
});
test('scope cannot earn untested credit; legacy states and new backups survive',()=>{
 const run=setup();
 assert.equal(run("recordReview(d,c,[{key:'name',correct:true}],t).state"),'partially_known');
 assert.equal(run("progressState({state:'known'})"),'well_known');
 assert.equal(run("progressState({state:'review'})"),'needs_review');
 // Import uses uid; supply crypto to the VM without needing a browser.
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const imported=importDeckObject({cards:[c],progress:d.progress})[0]");
 assert.ok(run('Object.values(imported.progress)[0].due===d.progress.x.due'));
});
test('priority, full-deck interleaving and bounded retries',()=>{
 const run=setup();
 run("const many={cards:Array.from({length:40},(_,i)=>({id:String(i),name:'N'})),progress:{}};for(let i=0;i<20;i++)many.progress[String(i)]={state:'needs_review',due:t-1000};const pool=smartPool(many,'learn',t)");
 assert.equal(run('pool.length'),40);
 assert.equal(run('new Set(pool.map(c=>c.id)).size'),40);
 assert.ok(run('pool.slice(0,3).every(c=>many.progress[c.id])'));
 assert.ok(run('!many.progress[pool[3].id]'));
 run("session={queue:['a','b','c','d'],retries:{}};enqueueRetry(c,{state:'needs_review',due:t+DAY})");
 assert.equal(run('session.queue[3]'),'x');
 run("session.queue=['a'];enqueueRetry(c,{state:'needs_review',due:t+DAY});session.queue=['a'];enqueueRetry(c,{state:'needs_review',due:t+DAY})");
 assert.equal(run('session.queue.length'),1);
 run("session={queue:[],retries:{}};enqueueRetry(c,{state:'needs_review',due:t+DAY})");
 assert.equal(run('session.queue.length'),0);
});

test('shuffle preserves the current card, feedback, draft DOM and queue membership',()=>{
 const run=setup();
 run("showToast=()=>{};renderStudy=()=>{throw Error('Must not discard the answer form')};Math.random=()=>0;session={queue:['a','b','c','d'],shown:true,retries:{b:1}};feedback={correct:false}");
 run('shuffleSession()');
 assert.equal(run('session.queue[0]'),'a');
 assert.equal(run('session.queue.slice().sort().join()'),'a,b,c,d');
 assert.notEqual(run('session.queue.join()'),'a,b,c,d');
 assert.ok(run('feedback.correct===false&&session.shown&&session.retries.b===1'));
 run("session.queue=['a','b'];shuffleSession()");
 assert.equal(run('session.queue.join()'),'a,b');
 run('session=null;shuffleSession()');
});

test('updater compares numeric release versions and rejects malformed versions',()=>{
 const run=setup();
 assert.equal(run("compareVersions('1.10.0','1.9.0')"),1);
 assert.equal(run("compareVersions('1.1.0','1.1.0')"),0);
 assert.equal(run("compareVersions('1.0.9','1.1.0')"),-1);
 assert.throws(()=>run("compareVersions('not a version','1.1.0')"));
});
test('published update manifest matches the exact HTML bytes and runtime version',()=>{
 const crypto=require('node:crypto');
 const bytes=fs.readFileSync(path.join(__dirname,'../BIO201_Appendicular_Ready_To_Study.html'));
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../update-manifest.json'),'utf8'));
 const html=bytes.toString('utf8');
 assert.equal(manifest.bytes,bytes.length);
 assert.equal(manifest.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));
 assert.equal(manifest.version,html.match(/const APP_VERSION='([^']+)'/)[1]);
 assert.equal(manifest.version,html.match(/name="study-deck-version" content="([^"]+)"/)[1]);
});

test('shorter limits affect existing due dates without resetting results or postponing on increase',()=>{
 const run=setup();
 run("d.progress.x={state:'perfect',last:t,due:t+180*DAY,intervalMs:180*DAY,attempts:12};applyReviewLimit(d,2)");
 assert.equal(run('d.progress.x.due'),1800000000000+2*86400000);
 assert.ok(run('isDue(d,c,t+3*DAY)'));
 assert.equal(run('d.progress.x.attempts'),12);
 run('applyReviewLimit(d,60)');
 assert.equal(run('d.progress.x.due'),1800000000000+2*86400000);
 // Old records without explicit settings already use the default 30-day cap.
 run("delete d.reviewSettings;d.progress.x.due=t+180*DAY;applyReviewLimit(d,90)");
 assert.equal(run('d.progress.x.due'),1800000000000+30*86400000);
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const copy=importDeckObject({cards:[c],progress:d.progress,reviewSettings:d.reviewSettings})[0]");
 assert.equal(run('maxIntervalDays(copy)'),90);
 assert.ok(run('Object.values(copy.progress)[0].due===d.progress.x.due'));
});
test('iPad artifact and manifest are reproducible with the correct update channel',()=>{
 const {execFileSync}=require('node:child_process');
 execFileSync(process.execPath,[path.join(__dirname,'../scripts/prepare-update.cjs'),'--check']);
 const ipad=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 assert.match(ipad,/const APP_EDITION='ipad'/);
 assert.match(ipad,/const UPDATE_FILE='index.html'/);
 assert.match(ipad,/const UPDATE_MANIFEST='ipad-update-manifest.json'/);
 assert.match(ipad,/Study-Deck\/ipad-compatible\//);
 assert.match(ipad,/viewport-fit=cover/);
 assert.match(ipad,/iPad compatibility layer/);
});

test('immediate practice preserves the original result and records only one real review',async()=>{
 const run=setup();
 run("d.id='deck';decks=[d];activeDeckId=d.id;renderStudy=()=>{};persist=async()=>{};session={kind:'all',queue:['x','later'],completed:0,correct:0,missed:0,retries:{},shown:false};feedback={correct:false,fields:fieldKeys(c).map(key=>({key,label:key,expected:c[key],entered:'wrong',correct:false}))};const original=JSON.stringify(feedback);const originalQueue=session.queue.join()");
 run('practiceThisCard()');
 assert.equal(run('feedback'),null);
 assert.equal(run('session.queue.join()'),run('originalQueue'));
 run('feedback={correct:true,fields:fields(4)};practiceThisCard();feedback={correct:true,fields:fields(4)}');
 await run('finishAnswer()');
 assert.equal(run('JSON.stringify(feedback)'),run('original'));
 assert.equal(run('session.completed'),0);
 assert.equal(run('Object.keys(d.progress).length'),0);
 await run('finishAnswer()');
 assert.equal(run('d.progress.x.attempts'),1);
 assert.equal(run('d.progress.x.state'),'needs_review');
 assert.equal(run('session.completed'),1);
});
test('flip practice restores the answer side, scope and queue without assigning a rating',()=>{
 const run=setup();
 run("d.id='deck';decks=[d];activeDeckId=d.id;renderStudy=()=>{};session={kind:'flip',queue:['x'],shown:true};quizScope='name';feedback=null;practiceThisCard()");
 assert.equal(run('session.kind'),'practice');
 assert.equal(run('quizScope'),'all');
 assert.equal(run('session.shown'),false);
 run('endCardPractice()');
 assert.equal(run('session.kind'),'flip');
 assert.equal(run('quizScope'),'name');
 assert.equal(run('session.shown'),true);
 assert.equal(run('session.queue.join()'),'x');
 assert.equal(run('Object.keys(d.progress).length'),0);
});
test('returning from practice rechecks a corrected answer but retains untouched manual grades',()=>{
 const run=setup();
 run("d.id='deck';d.labels={name:'Name'};decks=[d];activeDeckId=d.id;renderStudy=()=>{};session={kind:'all',queue:['x'],shown:false};quizScope='name';feedback={correct:true,fields:[{key:'name',label:'Name',expected:'A',entered:'accepted wording',correct:true}]};practiceThisCard();endCardPractice()");
 assert.equal(run('feedback.correct'),true);
 run("practiceThisCard();c.name='Corrected';endCardPractice()");
 assert.equal(run('feedback.fields[0].expected'),'Corrected');
 assert.equal(run('feedback.fields[0].entered'),'accepted wording');
 assert.equal(run('feedback.correct'),false);
});

test('card layout sanitizes imported settings and preserves field order in backups',()=>{
 const run=setup();
 run("c.layout={fieldOrder:['origin','bad','origin','name'],photoWidth:1000,stacked:true};const layout=cardLayout(c)");
 assert.equal(run('layout.fieldOrder.join()'),'origin,name,action,insertion');
 assert.equal(run('layout.photoWidth'),65);
 assert.ok(run('layout.stacked'));
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const importedLayout=importDeckObject({cards:[c]})[0].cards[0].layout");
 assert.equal(run('importedLayout.fieldOrder.join()'),'origin,name,action,insertion');
 assert.equal(run('importedLayout.photoWidth'),65);
 run("d.labels={};quizScope='all'");
 assert.equal(run('userFields(c,d).map(f=>f[0]).join()'),'origin,name,action,insertion');
});

test('resume restores drafts, feedback and queue without creating review attempts',()=>{
 const run=setup();
 run("d.id='deck';d.labels={};decks=[d];activeDeckId=d.id;session={kind:'all',queue:['x'],shown:false,completed:3,correct:1,missed:2,retries:{x:1},drafts:{name:'Line one\\nLine two'}};feedback={correct:false,fields:[{key:'name',expected:'A',entered:'Wrong',correct:false}]};quizScope='name';const snapshot=makeStudyBookmark(d);const restored=restoredStudyState(d,snapshot)");
 assert.equal(run('restored.session.queue.join()'),'x');
 assert.equal(run('restored.session.drafts.name'),'Line one\nLine two');
 assert.equal(run('restored.feedback.fields[0].entered'),'Wrong');
 assert.equal(run('restored.scope'),'name');
 assert.equal(run('restored.session.completed'),3);
 assert.equal(run('Object.keys(d.progress).length'),0);
});
test('resume filters removed cards and does not apply another card’s draft or feedback',()=>{
 const run=setup();
 run("d.id='deck';d.labels={};const snapshot={schema:1,deckId:d.id,session:{kind:'all',queue:['deleted','x'],drafts:{name:'old answer'},shown:true,feedback:{fields:[{key:'name',expected:'A',entered:'old answer',correct:true}]}}};const restored=restoredStudyState(d,snapshot)");
 assert.equal(run('restored.session.queue.join()'),'x');
 assert.equal(run('restored.feedback'),null);
 assert.equal(run('Object.keys(restored.session.drafts).length'),0);
 assert.equal(run('restored.session.shown'),false);
});
test('cleared bookmark wins over older saved sessions and imports remap card IDs',()=>{
 const run=setup();
 run("d.id='deck';d.labels={};d.studySession={schema:1,deckId:d.id,savedAt:1,session:{kind:'all',queue:['x'],retries:{x:1},scope:'all'}};studyBookmarks.set(d.id,{schema:1,deckId:d.id,savedAt:2,session:null})");
 assert.equal(run('hasStudyBookmark(d)'),false);
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const imported=importDeckObject(d)[0];const restored=restoredStudyState(imported,imported.studySession)");
 assert.ok(run('restored.session.queue[0]===imported.cards[0].id'));
 assert.equal(run('restored.session.retries[imported.cards[0].id]'),1);
});

test('FSRS state survives JSON reload, predicts forgetting and never gates the whole deck',()=>{
 const run=setup();
 run('recordReview(d,c,fields(4),t)');
 assert.ok(run('d.progress.x.fsrs.stability>0'));
 assert.equal(run('d.progress.x.fsrs.reps'),1);
 assert.ok(run('priority(d,c,t+30*DAY)>priority(d,c,t+DAY)'));
 run('d.progress=JSON.parse(JSON.stringify(d.progress));recordReview(d,c,fields(0),t+DAY)');
 assert.equal(run('d.progress.x.fsrs.reps'),2);
 assert.equal(run("smartPool(d,'learn',t+DAY).length"),1);
 assert.ok(run('Number.isFinite(d.progress.x.fsrs.stability)'));
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const copy=importDeckObject({cards:[c],progress:d.progress})[0]");
 assert.equal(run('Object.values(copy.progress)[0].fsrs.reps'),2);
});
test('answer parts support reorder, partial credit, labels, overrides and resume',()=>{
 const run=setup();
 assert.equal(run("answerParts('A; B\\n\\n C, D;').length"),3);
 run("const g=gradeField('origin','Origin','Long head: scapula; Lateral head: humerus; Medial head: shaft','Lateral head: humerus\\nLong head: scapula')");
 assert.equal(run('g.parts.filter(p=>p.correct).length'),2);
 assert.equal(run("gradeField('origin','O','Long head: scapula; Medial head: humerus','Long head: humerus; Medial head: scapula').parts.filter(p=>p.correct).length"),0);
 assert.equal(run("gradeField('origin','O','A; A','A').parts.filter(p=>p.correct).length"),1);
 run("c.name='A; B; C';c.action='';c.origin='';c.insertion='';const partial=gradeField('name','Name',c.name,'C; A');recordReview(d,c,[partial],t)");
 assert.equal(run('d.progress.x.score'),2/3);
 assert.equal(run('d.progress.x.state'),'partially_known');
 run("partial.parts[1].correct=true;partial.correct=true;d.labels={name:'Name'};const restored=restoreFeedback(JSON.parse(JSON.stringify({fields:[partial]})),c,d,'all')");
 assert.equal(run('restored.fields[0].parts[1].correct'),true);
});
test('accepted wording is card-specific, invalidated by edits, undoable and portable',()=>{
 const run=setup();
 run("const field={key:'origin',expected:'Original answer',entered:'Alternative wording'};rememberFieldAnswer(c,field,true)");
 assert.ok(run("remembersAnswer(c,'origin','Original answer','Alternative wording')"));
 assert.equal(run("remembersAnswer(c,'origin','Edited answer','Alternative wording')"),false);
 assert.equal(run("remembersAnswer({},'origin','Original answer','Alternative wording')"),false);
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const copy=importedCard(c)");
 assert.ok(run("remembersAnswer(copy,'origin','Original answer','Alternative wording')"));
 run('rememberFieldAnswer(c,field,false)');
 assert.equal(run("remembersAnswer(c,'origin','Original answer','Alternative wording')"),false);
});
test('rejected wording overrides matching, survives import, and can be accepted again',()=>{
 const run=setup();
 run("d.id='deck';decks=[d];activeDeckId=d.id;session={queue:[c.id]};const f=gradeField('name','Name','Example','Example');rememberFieldAnswer(c,f,false)");
 assert.equal(run("gradeField('name','Name','Example','Example').correct"),false);
 run("globalThis.crypto={randomUUID:()=>String(Math.random())};const copy=importedCard(JSON.parse(JSON.stringify(c)))");
 assert.ok(run("remembersAnswer(copy,'name','Example','Example','rejectedAnswers')"));
 run('rememberFieldAnswer(c,f,true)');
 assert.equal(run("gradeField('name','Name','Example','Example').correct"),true);
 run("rememberFieldAnswer(c,{key:'origin',expected:'One',entered:'One'},false)");
 assert.equal(run("gradeField('origin','Origin','One; Two','Two; One').parts.filter(p=>p.correct).length"),1);
 assert.equal(run("gradeField('action','Action','One','One').correct"),true);
});
test('smart shuffle respects recall bands, current card and pinned retries',()=>{
 const run=setup();
 run("const deck={cards:['a','b','c','d','e'].map(id=>({id})),progress:Object.fromEntries(['a','b','c','d','e'].map(id=>[id,{state:'perfect'}]))};priority=(d,c)=>({a:.1,b:.1,c:.9,d:.8,e:.2}[c.id]);const shuffled=smartShuffleQueue(['a','b','c','d','e'],deck,{d:0})");
 assert.equal(run('shuffled[0]'),'a');assert.equal(run('shuffled[1]'),'c');assert.equal(run('shuffled[3]'),'d');
 assert.equal(run('shuffled.slice().sort().join()'),'a,b,c,d,e');
});
test('every Perfect card gets two extra reviews, with finite targets and persistent quotas',()=>{
 const run=setup();
 run("d.cards=Array.from({length:20},(_,i)=>({id:String(i)}));d.cards.forEach((c,i)=>d.progress[c.id]={state:i<4?'perfect':'needs_review'});session={queue:d.cards.map(c=>c.id),history:[],retries:{},completed:0};ensurePerfectRetests(d)");
 assert.equal(run('session.queue.length'),28);
 assert.ok(run("['0','1','2','3'].every(id=>session.queue.filter(x=>x===id).length===3)"));
 assert.equal(run("stateOf(d,session.queue[4])"),'perfect');
 run("const length=session.queue.length;ensurePerfectRetests(d)");assert.ok(run('session.queue.length===length'));
 run("while(session.queue.length){const id=session.queue.shift();session.history.push(id);session.completed++;ensurePerfectRetests(d)}");
 assert.equal(run('session.history.length'),28);
 run("d.progress['4'].state='perfect';ensurePerfectRetests(d)");
 assert.equal(run("session.queue.filter(id=>id==='4').length"),2);
});
test('whole-deck queues regularly interleave Perfect cards without losing any cards',()=>{
 const run=setup();
 run("const mixedDeck={cards:Array.from({length:20},(_,i)=>({id:String(i)})),progress:{}};mixedDeck.cards.forEach((c,i)=>mixedDeck.progress[c.id]={state:i<4?'perfect':'needs_review'})");
 for(const kind of ['learn','all','flip']){
  run(`const q${kind}=smartPool(mixedDeck,'${kind}')`);
  assert.equal(run(`q${kind}.length`),20);
  assert.equal(run(`new Set(q${kind}.map(c=>c.id)).size`),20);
  assert.ok(run(`[4,9,14,19].every(i=>stateOf(mixedDeck,q${kind}[i].id)==='perfect')`));
 }
});
test('pending demotion matches saved grade and practice clearly keeps saved status',()=>{
 const run=setup();
 run("recordReview(d,c,fields(4),t);session={};feedback={fields:fields(3)}");
 assert.equal(run('pendingCategory(d,c)'),'well_known');
 assert.equal(run('resultCategoryLabel(d,c)'),'Well known · Pending save');
 assert.equal(run('d.progress.x.state'),'perfect');
 run('session.practice={}');
 assert.equal(run('resultCategoryLabel(d,c)'),'Practice only · Saved: Perfect');
 run('delete session.practice;feedback.fields=fields(0)');
 assert.equal(run('pendingCategory(d,c)'),'needs_review');
 assert.equal(run('recordReview(d,c,feedback.fields,t+1000).state'),'needs_review');
});
test('Perfect retests prioritize oldest last review and rotate after each graded attempt',()=>{
 const run=setup();
 run("d.cards=['recent','oldest','middle',...Array.from({length:12},(_,i)=>'w'+i)].map(id=>({id}));d.cards.forEach(c=>d.progress[c.id]={state:c.id.startsWith('w')?'needs_review':'perfect',last:({recent:t+2000,oldest:t,middle:t+1000}[c.id]||t)});session={queue:d.cards.map(c=>c.id),history:[],retries:{},completed:0};ensurePerfectRetests(d)");
 assert.equal(run('session.queue[4]'),'oldest');
 run("session.queue.splice(session.queue.indexOf('oldest'),1);session.history.push('oldest');session.completed=5;d.progress.oldest.last=t+3000;ensurePerfectRetests(d)");
 assert.equal(run('session.queue[4]'),'middle');
 run("const current=session.queue[0],counts=JSON.stringify(session.perfectTargets);ensurePerfectRetests(d,true)");
 assert.ok(run('session.queue[0]===current&&JSON.stringify(session.perfectTargets)===counts'));
 run("d.progress.middle.last=t+3000;session.history.push('middle');ensurePerfectRetests(d)");
 assert.equal(run("session.queue.filter(id=>stateOf(d,id)==='perfect')[0]"),'recent');
});
test('groups require a clean round, and the final smaller group completes',()=>{
 const run=setup();run("session={kind:'streak',queue:['a','b','c','d','e','f','g'],completed:0,correct:0,missed:0};ensureStudyGroup()");
 run("for(let i=0;i<5;i++)advanceStudyGroup({id:session.queue[0]},i!==2)");assert.equal(run('session.queue.join()'),'a,b,c,d,e,f,g');
 assert.equal(run('session.group.round'),2);
 run("for(let i=0;i<5;i++)advanceStudyGroup({id:session.queue[0]},true)");assert.equal(run('session.queue.join()'),'f,g');
 run("advanceStudyGroup({id:'f'},true);advanceStudyGroup({id:'g'},true)");assert.equal(run('session.queue.length'),0);
});

test('mode bookmarks migrate the legacy position and preserve drafts, completion and shared progress',()=>{
 const run=setup();
 run(`
  d.id='deck';d.labels={};decks=[d];activeDeckId=d.id;
  d.progress.x={state:'well_known',attempts:7};
  const legacy={schema:1,deckId:d.id,savedAt:10,session:{
   kind:'learn',queue:['x'],drafts:{name:'whole-deck draft'},scope:'all'
  }};
  d.studySession=legacy;
  session={kind:'flip',queue:['x'],drafts:{},shown:true};stageStudyBookmark();
  session={kind:'streak',queue:['x'],drafts:{name:'group draft'},group:{ids:['x'],index:0,failed:false,round:1}};
  stageStudyBookmark();
 `);
 assert.equal(run("restoredStudyState(d,newestBookmark(d,'learn')).session.drafts.name"),'whole-deck draft');
 assert.equal(run("restoredStudyState(d,newestBookmark(d,'flip')).session.shown"),true);
 assert.equal(run("restoredStudyState(d,newestBookmark(d,'streak')).session.drafts.name"),'group draft');
 run("session.queue=[];stageStudyBookmark()");
 assert.equal(run("hasStudyBookmark(d,'streak')"),false);
 assert.equal(run("hasStudyBookmark(d,'learn')&&hasStudyBookmark(d,'flip')"),true);
 assert.equal(run('newestBookmark(d).session.kind'),'flip');
 assert.equal(run('d.progress.x.attempts'),7);
 run('studyBookmarks.set(d.id,d.studySession);d.studySession=makeStudyBookmark(d,true)');
 assert.equal(run('hasStudyBookmark(d)'),false);
 assert.equal(run("hasStudyBookmark(d,'flip')"),false);
});

test('backups remap each mode resume point, history and shared card progress together',()=>{
 const run=setup();
 run(`
  globalThis.crypto={randomUUID:()=>String(Math.random())};
  d.id='deck';d.labels={};d.progress.x={state:'perfect',attempts:11};decks=[d];activeDeckId=d.id;
  for(const mode of ['learn','all','review','flip','streak']){
   session={kind:mode,queue:['x'],history:['x'],drafts:{name:mode+' draft'},shown:false};
   stageStudyBookmark();
  }
  const imported=importDeckObject(JSON.parse(JSON.stringify(d)))[0];
  const newId=imported.cards[0].id;
 `);
 for(const kind of ['learn','all','review','flip','streak']){
  const payload=`newestBookmark(imported,'${kind}').session`;
  assert.equal(run(`${payload}.queue[0]===newId && ${payload}.history[0]===newId`),true);
  assert.equal(run(`${payload}.drafts.name`),kind+' draft');
 }
 assert.equal(run('imported.progress[newId].attempts'),11);
});

test('Cram retry feedback and waiting plans survive a mode switch and JSON backup',()=>{
 const run=setup();
 run(`
  globalThis.crypto={randomUUID:()=>String(Math.random())};
  d.id='deck';d.labels={};decks=[d];activeDeckId=d.id;
  session=createCramSession(d,t+DAY,20,t);
  session.cram.entries.x={weak:true,targets:{origin:['C']},due:t+5000};
  feedback={fields:[{key:'origin',expected:'C',entered:'C',correct:true}]};
  stageStudyBookmark();session={kind:'all',queue:['x'],drafts:{name:'other mode'}};
  feedback=null;stageStudyBookmark();
  const retry=restoredStudyState(d,newestBookmark(d,'cram'));
 `);
 assert.equal(run("retry.feedback.fields.map(f=>f.key).join()"),'origin');
 assert.equal(run("retry.feedback.fields[0].entered"),'C');
 assert.deepEqual(JSON.parse(run("JSON.stringify(studyPromptFields(c,d,'all',retry.session).map(([key,,answer])=>[key,answer]))")),[['name','A'],['action','B'],['origin','C']]);
 run(`
  session=retry.session;session.queue=[];stageStudyBookmark();
  const imported=importDeckObject(JSON.parse(JSON.stringify(d)))[0];
  const waiting=restoredStudyState(imported,newestBookmark(imported,'cram'));
 `);
 assert.equal(run("hasStudyBookmark(imported,'cram')"),true);
 assert.equal(run("waiting.session.queue.length"),0);
 assert.equal(run("waiting.session.cram.entries[imported.cards[0].id].targets.origin[0]"),'C');
 assert.equal(run("newestBookmark(imported,'all').session.drafts.name"),'other mode');
});

test('Cram retries missed parts early and reaches the last of 90 cards without a repeat backlog',()=>{
 const run=setup();
 run(`d.cards=Array.from({length:90},(_,i)=>({id:'c'+i,name:'A',action:'lift;rotate'}));
  session=createCramSession(d,t+DAY,120,t);
  const first=d.cards[0];
  const results=[{key:'name',expected:'A',correct:true},{key:'action',expected:'lift;rotate',correct:false,parts:[{expected:'lift',correct:true},{expected:'rotate',correct:false}]}];
  advanceCram(d,first,results,t+2000);
  for(let i=1;i<=3;i++)advanceCram(d,d.cards[i],[{key:'name',correct:true}],t+(i+1)*2000);`);
 assert.equal(run('session.queue[0]'),'c0');
 assert.deepEqual(JSON.parse(run('JSON.stringify(cramFieldTargets(session,first))')),{action:['rotate']});
 run("d.labels={}");
 assert.deepEqual(JSON.parse(run("JSON.stringify(studyPromptFields(first,d).map(([key,,answer])=>[key,answer]))")),[['name','A'],['action','lift;rotate']]);
 run(`advanceCram(d,first,[{key:'action',expected:'rotate',correct:true}],t+10000);
  for(let i=4;i<90;i++){
   if(session.queue[0]!==d.cards[i].id)throw Error('Unexpected repeat delayed coverage');
   advanceCram(d,d.cards[i],[{key:'name',correct:true}],t+(i+2)*2000);
  }`);
 assert.equal(run('new Set(session.history).size'),90);
 assert.equal(run('session.completed'),91);
 assert.ok(run("session.cram.entries.c0.followUp"));
});

test('Cram keeps at least four first attempts between retries while unseen cards remain',()=>{
 const run=setup();
 run(`d.cards=Array.from({length:90},(_,i)=>({id:'c'+i,name:'A'}));
  session=createCramSession(d,t+DAY,120,t);
  let firstAttempts=0,sinceRetry=0,repeats=0;
  while(firstAttempts<90){
   if(session.completed>114)throw Error('Too many retries before covering the deck');
   const card=d.cards.find(item=>item.id===session.queue[0]);
   if(session.cram.entries[card.id]){
    if(sinceRetry<4)throw Error('Retry arrived too early');
    sinceRetry=0;repeats++;
   }else{firstAttempts++;sinceRetry++}
   advanceCram(d,card,[{key:'name',correct:false}],t+(session.completed+1)*2000);
  }`);
 assert.equal(run('firstAttempts'),90);
 assert.ok(run('repeats>0 && repeats<=22'));
});

test('Cram stops for the time budget and resumes intact after backup ID remapping',()=>{
 const run=setup();
 run(`d.cards=[c,{id:'y',name:'E'}];session=createCramSession(d,t+DAY,1,t);
  advanceCram(d,c,[{key:'name',expected:'A',correct:false}],t+61000);
  const mapping={x:'xx',y:'yy'},deck2={...d,cards:[{...c,id:'xx'},{id:'yy',name:'E'}]};
  const restored=restoreCramState(remapCramState(JSON.parse(JSON.stringify(session.cram)),mapping),deck2);`);
 assert.equal(run('session.queue.length'),0);
 assert.deepEqual(JSON.parse(run('JSON.stringify(restored.entries.xx.targets)')),{name:['A']});
 run("session.cram=restored;resumeCramPlan(deck2,session,20,t+3600000)");
 assert.equal(run('session.queue[0]'),'yy');
});

test('Cram schedules a delayed Perfect spot check using exam-time forgetting risk',()=>{
 const run=setup();
 run(`d.cards=['a','b','c'].map(id=>({id,name:id}));
  d.cards.forEach(c=>{d.progress[c.id]={state:'perfect'}});
  let at=0;priority=(deck,card,now)=>{at=now;return {a:0.1,b:0.9,c:0.3}[card.id]};
  session=createCramSession(d,t+DAY,10,t);
  for(let i=0;i<3;i++){const card=d.cards.find(c=>c.id===session.queue[0]);advanceCram(d,card,[{key:'name',correct:true}],t+i*2000)}
 `);
 assert.equal(run('session.queue.length'),0);
 assert.equal(run('at'),run('t+DAY'));
 run('resumeCramPlan(d,session,10,t+6*3600000)');
 assert.equal(run('session.queue[0]'),'b');
 run("advanceCram(d,d.cards[1],[{key:'name',expected:'b',correct:false}],t+6*3600000+1000)");
 assert.ok(run('session.cram.entries.b.weak'));
});

test('Cram resume uses newer grades from another mode while keeping the open prompt',()=>{
 const run=setup();
 run(`
  d.cards=[c,{id:'y',name:'E',action:'lift; rotate'}];
  session=createCramSession(d,t+DAY,30,t);
  for(const card of d.cards){
   const parts=answerParts(card.action).map(expected=>({expected,correct:false}));
   advanceCram(d,card,[{key:'action',expected:card.action,correct:false,parts}],t+1000);
   recordReview(d,card,[{key:'action',expected:parts[0].expected,correct:true,parts:[{...parts[0],correct:true}]}],t+2000);
  }
  session.queue=['x'];
  resumeCramPlan(d,session,undefined,t+3000);
 `);
 assert.equal(run("session.queue[0]"),'x');
 assert.equal(run("session.cram.entries.x.targets.action.join()"),'B');
 assert.equal(run("session.cram.entries.y.targets.action.join()"),'rotate');
});
