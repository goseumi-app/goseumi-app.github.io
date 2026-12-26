/* 고슴이 자동 점검 — 푸시할 때마다 GitHub Actions가 돌린다.
   사람이 눈으로 못 잡는 것만 본다: 데이터 무결성 · 전 화면 렌더 · 글자 대비 · 뒤로가기 · 백업 왕복 · 오프라인.
   실패하면 실행 요약(Summary)에 표로 뜬다. 로컬에서는 `node tests/check.mjs` */
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';

/* 저장소 루트에 있어도, tests/ 안에 있어도 www 를 찾는다 */
let ROOT = path.dirname(fileURLToPath(import.meta.url));
if (!fs.existsSync(path.join(ROOT, 'www'))) ROOT = path.resolve(ROOT, '..');
const WWW = path.join(ROOT, 'www');
const MIME = {'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.css':'text/css; charset=utf-8',
  '.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2','.xml':'application/xml','.txt':'text/plain; charset=utf-8'};

const results = [];
const ok  = (name, detail='') => results.push({pass:true,  name, detail});
const bad = (name, detail='') => results.push({pass:false, name, detail});

/* ─────────────── 1. 브라우저 없이 볼 수 있는 것 ─────────────── */
const html = fs.readFileSync(path.join(WWW,'index.html'),'utf8');
const js   = (html.match(/<script>([\s\S]*)<\/script>/)||[])[1] || '';

if (!js) bad('스크립트 추출'); else ok('스크립트 추출', (js.length/1024|0)+'KB');

const grab = (re, what) => { const m = js.match(re); if(!m){ bad('데이터 파싱: '+what); return null; }
  try { return JSON.parse(m[1]); } catch(e){ bad('데이터 파싱: '+what, e.message); return null; } };
const PLAYS = grab(/const PLAYS = (\[[\s\S]*?\]);\n/, 'PLAYS');
/* DAILY(관찰 원문)는 2026-08-30에 소스에서 제거됨 — 아래에서 «없음»을 검사한다 */
const PARTNER = grab(/const PARTNER_DEFAULT=(\{[\s\S]*?\})\s*;/, 'PARTNER_DEFAULT');

if (PLAYS) {
  const ns = PLAYS.map(p=>p.n);
  const dupN = ns.filter((v,i)=>ns.indexOf(v)!==i);
  const names = PLAYS.map(p=>p.name);
  const dupName = names.filter((v,i)=>names.indexOf(v)!==i);
  const noSrc = PLAYS.filter(p=>(!p.src||!p.src.length)&&!p.ref).map(p=>p.n);   /* 기록(src) 또는 연구 출처(ref) 중 하나는 반드시 */
  const refBad = PLAYS.filter(p=>p.ref&&!/CDC|WHO|소아과학회|질병관리청/.test(p.ref)).map(p=>p.n);
  const noHow = PLAYS.filter(p=>!p.how||!p.name||!p.mat).map(p=>p.n);
  const endOf = p => p.to==null ? p.m : p.to;          /* 9개월부터는 구간 놀이(m~to) */
  const maxM = Math.max(...PLAYS.map(endOf));
  dupN.length   ? bad('놀이 번호 중복', dupN.join(',')) : ok('놀이 '+PLAYS.length+'개 · 번호 중복 없음');
  dupName.length? bad('놀이 이름 중복', dupName.join(',')) : ok('놀이 이름 중복 없음');
  noSrc.length  ? bad('출처 없는 놀이', noSrc.join(',')) : ok('모든 놀이에 출처 있음 (기록 '+PLAYS.filter(p=>p.src&&p.src.length).length+' · 연구 기반 '+PLAYS.filter(p=>p.ref).length+')');
  refBad.length ? bad('연구 출처가 공식기관이 아님', refBad.join(',')) : null;
  noHow.length  ? bad('필수 항목 빠진 놀이', noHow.join(',')) : ok('놀이 필수 항목(이름·준비물·해보기) 모두 있음');
  /* 목록 루프에 월령 상한이 상수로 박히면 새 월령 놀이가 통째로 숨는다 (v16에서 실제로 일어났다) */
  const hard = js.match(/for\(let m=0;m<=(\d+);m\+\+\)/g);
  hard ? bad('놀이 목록 루프에 월령이 상수로 박힘', hard.join(' ')+' — 최대 월령은 '+maxM)
       : ok('놀이 목록 루프가 데이터에서 월령을 가져옴 (최대 '+maxM+'개월)');
  /* 0~최대 월령의 모든 달에 네 영역 놀이가 있어야 «영역별 하나씩» 추천이 빈칸 없이 나온다 */
  const holes = [];
  for (let mm=0; mm<=maxM; mm++) {
    const ds = new Set(PLAYS.filter(p=>p.m<=mm&&mm<=endOf(p)).map(p=>p.dom));
    const miss = ['인지','신체','사회정서','언어'].filter(d=>!ds.has(d));
    if (miss.length) holes.push(mm+'개월('+miss.join('·')+')');
  }
  const overlap = PLAYS.filter(p=>p.to!=null&&PLAYS.some(q=>q!==p&&q.to!=null&&q.m!==p.m&&q.m<=p.to&&p.m<=q.to)).map(p=>p.n);
  holes.length ? bad('놀이가 비는 달·영역', holes.slice(0,6).join(', '))
    : overlap.length ? bad('월령 구간이 겹침', overlap.slice(0,8).join(','))
    : ok('0~'+maxM+'개월 모든 달에 네 영역 놀이가 있음 (구간 겹침 없음)');
}

{ /* 관찰 원문이 소스에 다시 들어오지 않는지 — 사생활 회귀 방지 */
  const hasDaily = /const DAILY *=/.test(js);
  const recDays = js.match(/const REC_DAYS=(\d+)/);
  if (hasDaily) bad('관찰 원문 유출', 'DAILY가 소스에 다시 들어옴 — 2026-08-30 제거 결정 위반');
  else if (!recDays) bad('REC_DAYS 상수 없음');
  else ok('관찰 원문 없음 (기록 일수 표기만 D'+recDays[1]+')');
}

if (PARTNER) {
  const badUrl = Object.entries(PARTNER).filter(([k,v])=>!/^https:\/\/link\.coupang\.com\//.test(v));
  badUrl.length ? bad('파트너스 링크 형식 이상', badUrl.map(([k])=>k).join(',')) : ok('파트너스 링크 '+Object.keys(PARTNER).length+'개 형식 정상');
}

/* 준비물 «찾아보기» 버튼 — 앱의 SHOP-KEYWORD 규칙을 그대로 돌려 본다 (홈페이지 도구도 같은 구간을 쓴다).
   · 별칭은 이미 있는 파트너스 링크(또는 곧 만들 링크)의 깔끔한 이름을 가리킬 것  · 살 물건이 아닌 준비물(계단·반려동물…)에는 버튼이 없을 것
   · «A 또는 B»처럼 다듬지 않은 말이 버튼 이름이 되지 않을 것 */
if (PLAYS && PARTNER) {
  const m = js.match(/\/\* SHOP-KEYWORD-BEGIN[^*]*\*\/([\s\S]*?)\/\* SHOP-KEYWORD-END \*\//);
  if (!m) bad('준비물 버튼 규칙(SHOP-KEYWORD) 없음');
  else {
    let f; try { f = new Function(m[1]+'\nreturn {matKeyword, SHOP_ALIAS, SHOP_NONE};')(); } catch(e){ bad('준비물 버튼 규칙 실행 오류', e.message); }
    if (f) {
      const NOT_GOODS = /반려동물|계단|아빠 다리|열린 문|창가|유아차|^없음|^집에|부모|목소리| 또는 |이나 /;
      const deadAlias = Object.entries(f.SHOP_ALIAS).filter(([a,t])=>f.SHOP_NONE.includes(t) || NOT_GOODS.test(t));
      let np=0, ns=0, nn=0; const silly=[], search=new Set();
      for (const p of PLAYS) { const k = f.matKeyword(p.mat, p.shop);
        if (!k) { nn++; continue; }
        if (PARTNER[k]) np++; else { ns++; search.add(k); }
        if (!PARTNER[k] && NOT_GOODS.test(k)) silly.push('#'+p.n+' «'+k+'»'); }
      if (deadAlias.length) bad('준비물 버튼 별칭이 이상한 곳을 가리킴', deadAlias.map(([a,t])=>a+'→'+t).join(', '));
      else if (silly.length) bad('살 물건이 아닌 준비물에 쇼핑 버튼', silly.join(', '));
      else ok('준비물 버튼 — 파트너스 '+np+' · 쿠팡 검색 '+ns+' · 없음 '+nn+' (살 물건 아닌 준비물엔 버튼 없음)', search.size? '검색만: '+[...search].join(', ') : '');
    }
  }
}

/* 장난감 추천(TOY-REC) — 놀이 카드의 «🧸 이 놀이에 쓸 수 있는 장난감 (선택)».
   · 링크는 전부 파트너스 링크(link.coupang.com)  · 월령 게이트: 쿠팡 표기 최소연령(min) ≤ 놀이 시작 월령
   · 화면 문구에 브랜드·모델명·효능/과장 표현이 없을 것  · 어느 놀이에도 안 쓰이는 장난감·없는 놀이/장난감을 가리키는 연결이 없을 것
   · 카드를 그리는 toyBlock에 공정위 문구와 «사용 연령·KC» 안내가 함께 있을 것 */
if (PLAYS) {
  const tm = js.match(/\/\* TOY-REC-BEGIN[^*]*\*\/([\s\S]*?)\/\* TOY-REC-END \*\//);
  if (!tm) bad('장난감 추천 구간(TOY-REC) 없음');
  else {
    let f; try { f = new Function(tm[1]+'\nreturn {TOYS, TOY_PLAYS};')(); } catch(e){ bad('장난감 추천 구간 실행 오류', e.message); }
    if (f) {
      const {TOYS, TOY_PLAYS} = f; const problems=[]; const used=new Set(); let links=0;
      const BRANDS = /하베브릭스|브이텍|VTech|핑크퐁|아기상어|아띠래빗|에듀플레이|쿠쿠토이즈|졸리베이비|Jollybaby|오즈토이|내친구아리|콤비|Combi|키저스|말랑하니|리틀클라우드|피셔프라이스|Fisher/i;
      const CLAIMS = /발달에 (좋|도움)|두뇌|지능|천재|영재|효과|증명|입증|똑똑|창의력|집중력|IQ|1위|최고|베스트|인기|강력 ?추천/;
      const textBad = (where, x) => { if (BRANDS.test(x)) problems.push(where+': 브랜드명 «'+x.match(BRANDS)[0]+'»'); if (CLAIMS.test(x)) problems.push(where+': 효능·과장 표현 «'+x.match(CLAIMS)[0]+'»'); };
      for (const [k,t] of Object.entries(TOYS)) {
        if (!/^https:\/\/link\.coupang\.com\/a\/[A-Za-z0-9]+$/.test(t.u||'')) problems.push(k+': 파트너스 링크 형식 아님');
        if (!t.n || !t.d) problems.push(k+': 이름·설명이 비어 있음');
        if (typeof t.min !== 'number') problems.push(k+': min(쿠팡 표기 최소연령) 없음');
        textBad(k, (t.n||'')+' '+(t.d||''));
      }
      for (const [n, arr] of Object.entries(TOY_PLAYS)) {
        const p = PLAYS.find(q=>q.n===+n);
        if (!p) { problems.push('#'+n+': 없는 놀이'); continue; }
        if (!Array.isArray(arr) || !arr.length || arr.length>3) problems.push('#'+n+': 장난감은 1~3개');
        const seen = new Set();
        for (const [k, line] of (arr||[])) {
          const t = TOYS[k]; used.add(k); links++;
          if (!t) { problems.push('#'+n+': 없는 장난감 '+k); continue; }
          if (seen.has(k)) problems.push('#'+n+': '+k+' 중복'); seen.add(k);
          if (t.min > p.m) problems.push('#'+n+': '+k+' 최소연령 '+t.min+'개월 > 놀이 시작 '+p.m+'개월');
          if (!line) problems.push('#'+n+': '+k+' 쓰는 법 문구 없음'); else textBad('#'+n+' '+k, line);
        }
      }
      const orphans = Object.keys(TOYS).filter(k=>!used.has(k));
      if (orphans.length) problems.push('어느 놀이에도 안 쓰인 장난감: '+orphans.join(','));
      const fn = (js.match(/function toyBlock\(p\)\{[\s\S]*?\n\}/)||[''])[0];
      if (!fn.includes('쿠팡 파트너스 활동의 일환으로')) problems.push('toyBlock에 공정위 문구 없음');
      if (!fn.includes('사용 연령') || !fn.includes('KC')) problems.push('toyBlock에 연령·KC 안내 없음');
      problems.length ? bad('장난감 추천 규칙', problems.slice(0,6).join(' · '))
        : ok('장난감 추천 — 장난감 '+Object.keys(TOYS).length+'종 · 놀이 '+Object.keys(TOY_PLAYS).length+'개 · 연결 '+links+'건 (전부 파트너스 링크 · 월령 게이트 통과 · 브랜드·효능 문구 없음 · 카드에 공정위·연령·KC 안내)');
    }
  }
}

/* 절대 금지선 — 「앱 방향」 메모에 적힌 것. 코드에 다시 기어들어오는 걸 막는다.
   숫자는 «지금 허용된 등장 횟수». 새로 늘면 실패한다. 왜 허용인지는 옆에 적어둔다. */
const ALLOWED = {
  'K-DST':0, 'KDST':0, 'M-CHAT':0, '발달지연':0, '자폐':0, '심화평가':0,
  '스크리닝':0, '조기발견':0, '정상 범위입니다':0, '또래 수준':0,
  '또래 비교':1,   // 설정 «이 앱이 하지 않는 것» 목록 (부정문)
  '발달 점수':1,   // 같은 문장
  '선별검사':1     // 면책 문구 «소아청소년과에서 발달선별검사를 받으세요» — 병원으로 보내는 말이라 허용
};
const over = Object.entries(ALLOWED)
  .map(([w,n])=>[w, js.split(w).length-1, n])
  .filter(([w,got,exp])=>got!==exp);
over.length ? bad('금지 표현 등장 횟수가 달라짐', over.map(([w,g,e])=>`${w} ${g}회(허용 ${e})`).join(', '))
            : ok('금지 표현 검사 통과 (판정·선별 문구 '+Object.keys(ALLOWED).length+'종)');

const sw = fs.readFileSync(path.join(WWW,'sw.js'),'utf8');
sw.trim().length > 200 ? ok('서비스워커 있음 (오프라인)') : bad('sw.js가 비어 있음 — 오프라인에서 안 열린다');

/* ─────────────── 2. 실제 브라우저에서 ─────────────── */
const srv = http.createServer((q,r)=>{
  let p = decodeURIComponent(q.url.split('?')[0]); if(p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if(!f.startsWith(WWW) || !fs.existsSync(f)){ r.writeHead(404); return r.end(''); }
  r.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'});
  r.end(fs.readFileSync(f));
});
await new Promise(r=>srv.listen(8123,r));
const BASE = 'http://localhost:8123/index.html';
/* CI에서는 playwright가 받은 기본 브라우저를 쓰고, 로컬에서는 PW_CHROME 로 경로를 넘긴다 */
const launchOpts = {args:['--no-sandbox']};
if (process.env.PW_CHROME) launchOpts.executablePath = process.env.PW_CHROME;
const browser = await chromium.launch(launchOpts);
const VIEWS = ['home','plays','food','log','sleep','er','moon','events','map','vax','backup','summary','settings'];
const CHILD = JSON.stringify({birth:'2025-12-25',due:null,domain:'인지',reason:'play',name:'아기'});

/* 행사 목록은 실제 사이트 대신 이 커밋의 assets/events.json으로 받는다 — 인터넷이 되는 CI와 막힌 로컬이 같은 자료로 돌게.
   2026-11-02: 실제 자료가 생기자 CI에서만 «목록을 못 받았을 때» 검사가 실패했다(fresh 안에서 진짜 목록을 이미 받아 버림) */
const EV_LIVE = 'https://goseumi-app.github.io/assets/events.json*';
const EV_FILE = path.join(ROOT, 'assets', 'events.json');
async function newCtx(opts) {
  const c = await browser.newContext(opts);
  await c.route(EV_LIVE, r => fs.existsSync(EV_FILE) ? r.fulfill({ path: EV_FILE, contentType: 'application/json; charset=utf-8' }) : r.abort());
  return c;
}
/* before(ctx): 첫 화면을 열기 전에 해 둘 일 — 예: 행사 목록 받기를 처음부터 막기 */
async function fresh(opts={}, before) {
  const ctx = await newCtx({viewport:{width:412,height:900}, colorScheme:'light', ...opts});
  if (before) await before(ctx);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e=>errs.push(e.message));
  await page.goto(BASE);
  await page.evaluate(c=>localStorage.setItem('siwoo.child', c), CHILD);
  await page.reload(); await page.waitForTimeout(500);
  return {ctx, page, errs};
}

/* 1-☆. 행사 목록 파일(assets/events.json) — 자동 작업이 만든 자료가 앱이 읽을 수 있는 꼴인지. 비어 있어도 되지만 깨져 있으면 안 된다.
   아이 앱이므로: 링크는 http(s)만, 글에 HTML 없음, 만 7세(84개월) 이상 전용 행사 없음, 지난 행사는 일주일 넘게 남아 있지 않음 */
{
  const f = path.join(ROOT, 'assets', 'events.json');
  if (!fs.existsSync(f)) bad('행사 목록 파일', 'assets/events.json 이 없다 — 빈 파일({"events":[]})이라도 있어야 앱이 404를 만나지 않는다');
  else {
    let d = null, err = '';
    try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { err = 'JSON 깨짐: ' + e.message; }
    if (!d || !Array.isArray(d.events)) bad('행사 목록 파일', err || 'events 배열이 없다');
    else {
      const probs = [];
      const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      const SIDO = ['서울','경기','인천','부산','대구','광주','대전','울산','세종','강원','충북','충남','전북','전남','경북','경남','제주'];
      d.events.forEach((e, i) => {
        const tag = '#' + i + ' ' + String(e.title || '').slice(0, 20);
        if (typeof e.title !== 'string' || !e.title.trim()) probs.push(tag + ' 제목 없음');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(e.start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(e.end || '')) probs.push(tag + ' 날짜 꼴');
        else if (e.end < weekAgo) probs.push(tag + ' 지난 행사(' + e.end + ')');
        if (e.url != null && !/^https?:\/\/[^\s"'<>]+$/.test(e.url)) probs.push(tag + ' 링크 꼴');
        if (e.img != null && !/^https?:\/\//.test(e.img)) probs.push(tag + ' 그림 링크 꼴');
        if (/<[a-z!\/]/i.test([e.title, e.place, e.ageText, e.fee].join(' '))) probs.push(tag + ' 글에 HTML');
        if (e.ageMin != null && (typeof e.ageMin !== 'number' || e.ageMin >= 84)) probs.push(tag + ' 연령 하한 ' + e.ageMin);
        if (e.ageMax != null && typeof e.ageMax !== 'number') probs.push(tag + ' 연령 상한 꼴');
        if (e.sido != null && !SIDO.includes(e.sido)) probs.push(tag + ' 시도 이름 ' + e.sido);
        if (!['seoul','data_event','data_fest','tour','kopis'].includes(e.src)) probs.push(tag + ' 출처 ' + e.src);
        if (e.kid != null && ![0, 1, 2, 3].includes(e.kid)) probs.push(tag + ' 아이 맞춤 점수 ' + e.kid);
      });
      if (JSON.stringify(d).length > 3_000_000) probs.push('파일이 3MB를 넘음');
      probs.length ? bad('행사 목록 파일', probs.length + '건: ' + probs.slice(0, 4).join(' / '))
        : ok('행사 목록 파일 — ' + d.events.length + '건' + (d.updated ? ' (' + d.updated + ' 기준)' : ' (아직 비어 있음)') + ' · 링크 http(s)만 · HTML 없음 · 만 7세 이상 전용 없음');
    }
  }
}

/* 1-★. 달빛어린이병원 데이터 — 개수·좌표 범위·실시간 문구 금지 */
{
  const mm = js.match(/const MOON=\[([\s\S]*?)\n\];/);
  if (!mm) bad('달빛 데이터', 'MOON 배열이 없다');
  else {
    let rows=[]; try { rows = eval('['+mm[1]+']'); } catch(e){ bad('달빛 데이터', '파싱 실패: '+e.message); }
    const n = rows.length;
    const badCoord = rows.filter(r=>r[4]!=null && !(r[4]>32.9&&r[4]<38.8&&r[5]>124.4&&r[5]<131.1));
    const noTel = rows.filter(r=>!/\d{7,}/.test(String(r[3]).replace(/\D/g,'')));
    const live = /진료중|진료종료/.test(mm[1]);   /* 실시간 배지를 구워 넣으면 거짓말이 된다 */
    if (n < 160) bad('달빛 데이터', '병원 수가 '+n+'개 — 160개 미만이면 목록이 깨진 것');
    else if (badCoord.length) bad('달빛 데이터', '좌표가 한국 밖: '+badCoord.slice(0,3).map(r=>r[0]).join(', '));
    else if (noTel.length) bad('달빛 데이터', '전화번호 형식 이상: '+noTel.slice(0,3).map(r=>r[0]).join(', '));
    else if (live) bad('달빛 데이터', '«진료중/종료» 실시간 문구가 구워져 있음 — 시각에 따라 거짓이 된다');
    else ok('달빛어린이병원 '+n+'곳 — 좌표·전화·문구 정상');
  }
}

/* 2-1. 전 화면 렌더 + 오류 */
{
  const {ctx,page,errs} = await fresh();
  const blank = [];
  for (const v of VIEWS) {
    await page.evaluate(x=>go(x, x==='browse'?'all':undefined), v);
    await page.waitForTimeout(90);
    const n = await page.evaluate(()=>document.querySelector('main').innerText.trim().length);
    if (n < 40) blank.push(v+'('+n+'자)');
  }
  blank.length ? bad('빈 화면', blank.join(', ')) : ok('전 화면 렌더 '+VIEWS.length+'개 정상');
  errs.length ? bad('자바스크립트 오류', errs.slice(0,3).join(' / ')) : ok('자바스크립트 오류 0건');
  await ctx.close();
}

/* 2-2. 글자 대비 — 낮/밤중 모드 전 화면 */
{
  const {ctx,page} = await fresh();
  const fails = [];
  for (const mode of ['off','on']) {
    await page.evaluate(m=>{night.mode=m; save(); applyNight(); render()}, mode);
    for (const v of VIEWS) {
      await page.evaluate(x=>go(x), v); await page.waitForTimeout(420);  /* 탭 전환 애니메이션(0.18s)+페이드(0.3s)가 끝나야 색이 확정된다 */
      const bad_ = await page.evaluate(()=>{
        const lum=c=>{const m=(c.match(/[\d.]+/g)||[0,0,0]).map(Number).slice(0,3)
          .map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});
          return .2126*m[0]+.7152*m[1]+.0722*m[2]};
        const bgOf=el=>{let e=el;while(e){const c=getComputedStyle(e).backgroundColor;
          if(c&&c!=='rgba(0, 0, 0, 0)'&&c!=='transparent')return c;e=e.parentElement}return 'rgb(255,255,255)'};
        const out=[];
        document.querySelectorAll('main *, nav.bottom *, header *').forEach(el=>{
          const txt=[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join('').trim();
          if(!txt||txt.length<2)return;
          const s=getComputedStyle(el);
          if(s.display==='none'||s.visibility==='hidden'||+s.opacity<0.3)return;
          const r=el.getBoundingClientRect(); if(r.width<4||r.height<4)return;
          const l1=lum(s.color), l2=lum(bgOf(el));
          const c=(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
          const big=parseFloat(s.fontSize)>=18.66&&+s.fontWeight>=700||parseFloat(s.fontSize)>=24;
          if(c<(big?3:4.5)) out.push(txt.slice(0,20)+' ('+c.toFixed(2)+', ['+(el.className||el.tagName)+'])');
        });
        return [...new Set(out)];
      });
      bad_.forEach(x=>fails.push(`${mode==='on'?'밤':'낮'}/${v}: ${x}`));
    }
  }
  fails.length ? bad('글자 대비 4.5 미만 '+fails.length+'곳', fails.slice(0,6).join(' · '))
               : ok('글자 대비 — 낮·밤중 모드 '+VIEWS.length+'화면 모두 통과');
  await ctx.close();
}

/* 2-3. 밤중 모드에서 하단 탭이 화면에 붙어 있나 (filter가 fixed를 깨뜨린 적 있다) */
{
  const {ctx,page} = await fresh();
  await page.evaluate(()=>{night.mode='on'; save(); applyNight(); go('map')});
  await page.waitForTimeout(300);
  const r = await page.evaluate(()=>{ window.scrollTo(0,600);
    const b=document.querySelector('nav.bottom').getBoundingClientRect();
    return {inView: b.bottom<=innerHeight+2 && b.top>=0, top:Math.round(b.top), h:innerHeight}; });
  r.inView ? ok('밤중 모드에서도 하단 탭이 화면에 고정')
           : bad('밤중 모드에서 하단 탭이 화면 밖', 'top='+r.top+' / 화면 '+r.h);
  await ctx.close();
}

/* 2-3b. 놀이 카드 전부 — «**»가 글자 그대로 보이지 않고(v28에서 «수학의 눈» 19곳에 그대로 보였다), 장난감 칸이 데이터대로 나오는지 */
{
  const {ctx,page,errs} = await fresh();
  const r = await page.evaluate(()=>{
    const stars=[], wrong=[], noAd=[];
    for (const p of PLAYS) {
      go('card', p.n);
      const main = document.querySelector('main');
      if (main.innerText.includes('**')) stars.push('#'+p.n);
      const want = (typeof TOY_PLAYS!=='undefined' && TOY_PLAYS[p.n]) || [];
      const box = main.querySelector('.toybox'); const links = box ? [...box.querySelectorAll('a.shopbtn')] : [];
      if (links.length !== want.length) wrong.push('#'+p.n+' ('+links.length+'/'+want.length+')');
      else if (want.length) {
        const hrefs = links.map(a=>a.getAttribute('href'));
        if (want.some((w,i)=>hrefs[i]!==TOYS[w[0]].u)) wrong.push('#'+p.n+' 링크');
        if (!box.innerText.includes('쿠팡 파트너스 활동의 일환으로')) noAd.push('#'+p.n);
      }
    }
    return {stars, wrong, noAd, n:PLAYS.length};
  });
  r.stars.length ? bad('놀이 카드에 ** 표시가 그대로 보임', r.stars.slice(0,8).join(','))
                 : ok('놀이 카드 '+r.n+'장 — «**» 표시가 그대로 보이는 곳 없음');
  r.wrong.length || r.noAd.length ? bad('장난감 칸이 데이터와 다름', (r.wrong.concat(r.noAd.map(x=>x+' 공정위 문구 없음'))).slice(0,6).join(' · '))
                                  : ok('놀이 카드의 장난감 칸이 데이터와 같음 (장난감 있는 놀이에만 · 링크 일치 · 공정위 문구 함께)');
  errs.length ? bad('놀이 카드 렌더 중 자바스크립트 오류', errs.slice(0,2).join(' / ')) : null;
  await ctx.close();
}

/* 2-4. 폰 뒤로가기 */
{
  const ctx = await newCtx({viewport:{width:412,height:900}});
  await ctx.addInitScript(()=>{ window.__exit=0; window.__h=[];
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',
      Plugins:{App:{addListener:(n,f)=>{if(n==='backButton')window.__h.push(f);return{remove(){}}},exitApp:()=>{window.__exit++}}}}; });
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.evaluate(c=>localStorage.setItem('siwoo.child', c), CHILD);
  await page.reload(); await page.waitForTimeout(500);
  const press = async()=>{ await page.evaluate(()=>window.__h.forEach(f=>f({canGoBack:true}))); await page.waitForTimeout(180); };
  const bound = await page.evaluate(()=>hwBack.bound);
  await page.evaluate(()=>{go('plays'); }); await page.waitForTimeout(120);
  await page.evaluate(()=>{go('card',12);}); await page.waitForTimeout(120);
  await press(); const v1 = await page.evaluate(()=>view);
  await press(); const v2 = await page.evaluate(()=>view);
  await press(); const e1 = await page.evaluate(()=>window.__exit);   /* 홈에서 1회 → 경고만 */
  await press(); const e2 = await page.evaluate(()=>window.__exit);   /* 곧바로 한 번 더 → 종료 */
  (bound && v1==='plays' && v2==='home' && e1===0 && e2===1)
    ? ok('폰 뒤로가기 — 이전 화면 → 홈 → 한 번 더 물어본 뒤 종료')
    : bad('폰 뒤로가기 동작 이상', `연결=${bound} 1회=${v1} 2회=${v2} 홈1회종료=${e1} 홈2회종료=${e2}`);
  await ctx.close();
}

/* 2-5. 백업 왕복 + 합치기 멱등 */
{
  const {ctx,page} = await fresh();
  page.on('dialog', d=>d.accept());
  await page.evaluate(()=>{
    logs=[{date:'2026-08-20',input:'가',output:'나',note:'',doms:['인지']}];
    vax={rec:{bcg_0:1},flu:[]}; playLogs=[]; sleeps=[]; growth=[]; appts=[]; miles={}; save();
  });
  const backup = await page.evaluate(()=>backupJSON());
  await page.evaluate(()=>{ logs=[]; vax={rec:{},flu:[]}; save(); });
  await page.evaluate(()=>{go('backup'); bkTab='in'; render()}); await page.waitForTimeout(150);
  await page.evaluate(t=>{ document.querySelector('#bkIn').value=t; bkRestore() }, backup);
  await page.waitForTimeout(300);
  const restored = await page.evaluate(()=>({l:logs.length, v:Object.keys(vax.rec).length}));
  (restored.l===1 && restored.v===1) ? ok('백업 → 지움 → 되살리기 왕복 정상')
    : bad('백업 되살리기 실패', JSON.stringify(restored));
  /* 같은 백업을 두 번 합쳐도 안 늘어나야 한다 */
  for (let i=0;i<2;i++){
    await page.evaluate(()=>{go('backup'); bkTab='in'; render()}); await page.waitForTimeout(120);
    await page.evaluate(t=>{ document.querySelector('#bkIn').value=t; bkMerge() }, backup);
    await page.waitForTimeout(250);
  }
  const after = await page.evaluate(()=>logs.length);
  after===1 ? ok('합치기 — 같은 백업을 두 번 넣어도 안 늘어남') : bad('합치기에서 기록이 중복됨', after+'건');
  await ctx.close();
}

/* 2-5d. 쓰던 글이 버튼 한 번에 지워지지 않나 — 2026-10-17 제보: 놀이 «한 줄»을 먼저 쓰고 «어땠나요?»·«컨디션»을 누르면 글이 사라졌다.
   원인은 버튼이 화면 전체를 다시 그리는 것. 같은 원인이 있던 지나간 잠 적기·오늘 쓰기·첫 설정도 함께 본다 */
try {
  const {ctx,page,errs} = await fresh();
  page.on('dialog', d=>d.accept());
  page.setDefaultTimeout(4000);   /* 버튼이 없으면 30초 기다리지 말고 바로 ❌ */
  const lost = [];
  /* ① 놀이 한 줄 → 반응 → 컨디션 → 저장 */
  await page.evaluate(()=>{ playLogs=[]; logs=[]; save(); go('feedback', PLAYS[0].n); }); await page.waitForTimeout(120);
  await page.fill('#fbNote','왼손으로만 집었다');
  await page.click('.emobtn >> nth=0'); await page.click('.condbtn >> nth=1');
  const fbv = await page.inputValue('#fbNote');
  if (fbv!=='왼손으로만 집었다') lost.push('놀이 한 줄 '+JSON.stringify(fbv));
  const picked = await page.evaluate(()=>({res:fb.res, cond:fb.cond, on:document.querySelectorAll('.emobtn.on,.condbtn.on').length}));
  if (!(picked.res && picked.cond && picked.on===2)) lost.push('반응·컨디션 표시 '+JSON.stringify(picked));
  await page.click('button.pri:has-text("저장")'); await page.waitForTimeout(150);
  const saved = await page.evaluate(()=>({pl:playLogs.slice(-1)[0]||{}, lg:logs.slice(-1)[0]||{}}));
  if (!(saved.pl.res===picked.res && saved.pl.cond===picked.cond && saved.lg.output==='왼손으로만 집었다')) lost.push('놀이 저장 '+JSON.stringify(saved));
  /* ② 지나간 잠 — 시각을 적고 «밤잠»을 눌러도 13:00~14:30으로 돌아가지 않는다 */
  await page.evaluate(()=>{ go('sleep'); slForm=true; render(); }); await page.waitForTimeout(120);
  await page.fill('#slAddS','21:10'); await page.fill('#slAddE','06:40');
  await page.click('.condbtn:has-text("밤잠")');
  const sv = (await page.inputValue('#slAddS'))+'~'+(await page.inputValue('#slAddE'));
  if (sv!=='21:10~06:40') lost.push('지나간 잠 '+sv);
  /* ③ 오늘 쓰기 — 오늘 기록 하나를 지워도 쓰던 칸·영역이 남고, 저장하면 비워진다 */
  await page.evaluate(()=>{ logs=[{date:todayStr(),input:'지울 것',output:'',note:'',doms:[]}]; save(); logMode='write'; go('log'); }); await page.waitForTimeout(120);
  await page.fill('#lgIn','공 세 개'); await page.fill('#lgOut','큰 공만 만짐');
  await page.click('#lgDoms .condbtn >> nth=0');
  await page.click('button.ghost:has-text("지움")'); await page.waitForTimeout(150);
  const lv = await page.evaluate(()=>[$('#lgIn').value, $('#lgOut').value, document.querySelectorAll('#lgDoms .condbtn.on').length, logs.length]);
  if (!(lv[0]==='공 세 개' && lv[1]==='큰 공만 만짐' && lv[2]===1 && lv[3]===0)) lost.push('오늘 쓰기 '+JSON.stringify(lv));
  await page.click('button.pri:has-text("저장")'); await page.waitForTimeout(150);
  const lc = await page.evaluate(()=>[$('#lgIn').value, logs.length, (logs[0]||{}).doms]);
  if (!(lc[0]==='' && lc[1]===1 && (lc[2]||[]).length===1)) lost.push('오늘 쓰기 저장 '+JSON.stringify(lc));
  await ctx.close();
  /* ④ 첫 설정 — 생일·이름을 적고 «예정일보다 이르게»를 눌러도 남는다 */
  const c2 = await newCtx({viewport:{width:412,height:900}});
  const p2 = await c2.newPage(); const e2 = []; p2.on('pageerror', e=>e2.push(e.message)); p2.setDefaultTimeout(4000);
  await p2.goto(BASE); await p2.waitForTimeout(400);
  await p2.fill('#obBirth','2026-03-01'); await p2.fill('#obName','봄이');
  await p2.click('button.ghost:has-text("예정일보다")'); await p2.waitForTimeout(100);
  const ov = [await p2.inputValue('#obBirth'), await p2.inputValue('#obName'), await p2.locator('#obDue').count()];
  if (!(ov[0]==='2026-03-01' && ov[1]==='봄이' && ov[2]===1)) lost.push('첫 설정 '+JSON.stringify(ov));
  await c2.close();
  const allErr = errs.concat(e2);
  (lost.length || allErr.length)
    ? bad('쓰던 글이 버튼 한 번에 지워짐', lost.concat(allErr.slice(0,2)).join(' / '))
    : ok('쓰던 글 보존 — 놀이 한 줄·지나간 잠·오늘 쓰기·첫 설정에서 버튼을 눌러도 남음');
} catch(e) { bad('쓰던 글이 버튼 한 번에 지워짐', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5e. 이유식 식단 지우기 — 2026-10-17 제보: 보여 주려고 짜 본 식단이 «하루 요약»(시트에 붙여 넣는 글)에 계속 섞여 나왔다.
   지우면 요약·달력에서 빠지고, 먹어본 음식은 남고, 다른 버튼이나 앱을 다시 열어도 식단이 몰래 되살아나지 않아야 한다 */
try {
  const {ctx,page,errs} = await fresh();
  page.on('dialog', d=>d.accept());
  page.setDefaultTimeout(4000);
  const probs = [];
  const before = await page.evaluate(()=>{
    ['쌀','소고기','애호박','양배추','브로콜리'].forEach(n=>feed.tried[n]={d:'이전',r:'ok'});
    buildMonth(todayStr()); save();
    return {days:Object.keys(feed.plan).length, dig:/이유식/.test(dayDigest()), cal:calMarks(todayStr()).f};
  });
  if (!(before.days>=28 && before.dig && before.cal)) probs.push('준비(식단 만들기) 실패 '+JSON.stringify(before));
  await page.evaluate(()=>go('food')); await page.waitForTimeout(150);
  await page.click('button.ghost:has-text("식단 지우기")'); await page.waitForTimeout(150);
  const after = await page.evaluate(()=>({days:Object.keys(feed.plan).length, dig:/이유식/.test(dayDigest()), cal:calMarks(todayStr()).f,
    tried:Object.keys(feed.tried).length, card:/30초면/.test(document.querySelector('main').innerText)}));
  if (!(after.days===0 && !after.dig && !after.cal && after.tried===5 && after.card)) probs.push('지운 뒤 '+JSON.stringify(after));
  /* 하루 몇 끼·단계 바꾸기·새 재료 관찰 시작/끝 — 식단이 없으면 새로 만들지 않는다 */
  await page.evaluate(()=>{ window.prompt=()=> '2'; setMeals(); stageOverride(); watchStart('달걀노른자'); feed.watch.start=addDays(todayStr(),-3); watchDone('ok'); });
  await page.waitForTimeout(150);
  const regrow = await page.evaluate(()=>Object.keys(feed.plan).length);
  if (regrow) probs.push('다른 버튼이 식단을 다시 만듦 ('+regrow+'일)');
  /* 손으로 만든 빈 날 + 다시 열기 — 옛 형식 자동 이행이 한 달 치를 되살리지 않는다. 끼니 없는 날은 요약에 «이유식»이 안 나온다 */
  await page.evaluate(()=>{ feed.plan[todayStr()]={meals:[{items:[]}],test:null,manual:1}; save(); });
  const emptyDig = await page.evaluate(()=>/이유식/.test(dayDigest()));
  if (emptyDig) probs.push('끼니 없는 날에 요약 «이유식» 제목');
  await page.reload(); await page.waitForTimeout(500);
  const reopened = await page.evaluate(()=>Object.keys(feed.plan).length);
  if (reopened!==1) probs.push('다시 열었더니 식단 '+reopened+'일');
  /* 다시 만들 수는 있어야 한다 */
  await page.evaluate(()=>{ feed.plan={}; feed.watch=null; save(); go('food'); }); await page.waitForTimeout(150);
  await page.click('button.sec:has-text("한 달 식단 만들기")'); await page.waitForTimeout(150);
  const again = await page.evaluate(()=>({days:Object.keys(feed.plan).length, dig:/이유식/.test(dayDigest())}));
  if (!(again.days>=28 && again.dig)) probs.push('다시 만들기 '+JSON.stringify(again));
  (probs.length || errs.length)
    ? bad('이유식 식단 지우기 이상', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('이유식 식단 지우기 — 하루 요약·달력에서 빠지고, 먹어본 음식은 남고, 다른 버튼·다시 열기로 되살아나지 않음');
  await ctx.close();
} catch(e) { bad('이유식 식단 지우기 이상', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5f. 추천이 같은 놀이를 되풀이하지 않나 — 2026-10-17 제보 «매번 같은 놀이». 영역별 풀을 한 바퀴 돌기 전에는 같은 놀이가 다시 나오면 안 된다.
   날짜를 하루씩 밀어 가며 9개월 아이의 추천을 10일치 뽑는다. 쉬기로 한 놀이(관심 없음 3회)는 2주 동안 빠져야 한다 */
try {
  const {ctx,page,errs} = await fresh();
  page.setDefaultTimeout(4000);
  const r = await page.evaluate(()=>{
    const real=todayStr; const base=real();
    const days=[]; for(let i=0;i<10;i++) days.push(addDays(base,i));
    const byDom={}; const seq=[];
    const cur=playsAt(Math.min(monthAge(),MAX_PLAY_M)); const start=Math.min.apply(null,cur.map(p=>p.m));
    const pool=PLAYS.filter(p=>(p.m<=monthAge()&&monthAge()<=pEnd(p))||(start>0&&p.m<=start-1&&start-1<=pEnd(p)));
    /* 첫날 추천 중 하나를 «세 번 관심 없음»으로 쉬게 한다 — 그 영역의 풀은 하나 줄어든다 */
    sugCache={}; playLogs=[]; playState={};
    const first=suggestToday(); const restN=first[0]; const restDom=(PLAYS.find(p=>p.n===restN)||{}).dom;
    playState[restN]={level:0,sad:0,skip:0,happy:0,rest:base,restDays:14};
    DOMS.forEach(d=>byDom[d]=pool.filter(p=>p.dom===d&&p.n!==restN).length);
    sugCache={};
    for(const d of days){ todayStr=()=>d; seq.push(suggestToday()); }
    todayStr=real;
    return {byDom, seq, restN};
  });
  const probs=[];
  if (!r.seq.every(l=>l.length===4)) probs.push('영역별 4개가 아님: '+JSON.stringify(r.seq.map(l=>l.length)));
  /* 영역별로: 풀 크기 k만큼의 연속 추천 안에 중복이 없어야 한다 */
  const DOMS=['인지','신체','사회정서','언어'];
  r.seq[0].forEach((_,col)=>{
    const picks=r.seq.map(l=>l[col]);
    /* 각 열이 어느 영역인지는 놀이 번호로 알아낸다 */
    const dom=(PLAYS.find(p=>p.n===picks[0])||{}).dom; const k=Math.min(r.byDom[dom]||1, picks.length);
    const win=picks.slice(0,k); const dup=win.length-new Set(win).size;
    if (dup) probs.push(dom+' 영역 '+k+'일 안에 중복 '+dup+'건: '+win.join(','));
  });
  if (r.seq.some(l=>l.includes(r.restN))) probs.push('쉬기로 한 놀이 #'+r.restN+'가 2주 안에 다시 추천됨');
  (probs.length||errs.length) ? bad('추천이 같은 놀이를 되풀이함', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('추천 순환 — 9개월 아이 10일치, 영역별 풀('+DOMS.map(d=>r.byDom[d]).join('·')+'개)을 다 돌기 전엔 중복 없음 · 쉬는 놀이 제외');
  await ctx.close();
} catch(e) { bad('추천이 같은 놀이를 되풀이함', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5g. 하루 요약은 쓴 글을 자르지도 빼지도 않는다 — 2026-10-26 제보: 시트·Gemini에 붙이려고 보낸 요약에서 기록이 문장 중간에 끊겼다.
   요약이 관찰 기록을 «반응(없으면 자극)» 한 칸만, 80자에서 말없이 잘라 넣고 있었다. 자극·생각 칸은 빠졌고, 생각만 적은 기록은 통째로 빠졌다.
   (공개 저장소라 실제 기록 대신 지어낸 문장으로 검사한다) */
try {
  const {ctx,page,errs} = await fresh();
  page.setDefaultTimeout(4000);
  const r = await page.evaluate(()=>{
    const y=addDays(todayStr(),-1);
    const long='블록을 통에 넣었다가 다시 꺼내기를 여러 번 했다. 통을 흔들어 소리를 듣고 웃었고, 뚜껑을 덮으려고 손바닥으로 몇 번이나 눌렀다. 마지막에는 통을 엎어서 블록을 전부 쏟았다.';
    const p=PLAYS.find(x=>x.m<=9&&9<=pEnd(x));
    logs=[
      {date:y,input:'',output:long,note:'',doms:[]},
      {date:y,input:'워커를 밀어 주며 걷게 함',output:'방향은 아직 못 잡지만 다섯 걸음',note:'다음엔 장난감을 앞에 둬 볼까',doms:[]},
      {date:y,input:'',output:'',note:'생각만 적은 기록',doms:[]},
      {date:y,input:'놀이 '+p.n+' · '+p.name,output:'한 줄 메모\n둘째 줄',note:'',doms:[]}];
    playLogs=[{date:y,n:p.n,res:'happy'}];
    return {d:dayDigest(y), name:p.name, len:long.length};
  });
  const d=r.d, probs=[];
  if (r.len<=80) probs.push('검사 문장이 80자 이하 — 검사가 의미 없음');
  /* ① 80자를 넘는 글이 끝까지 들어간다 */
  if (!d.includes('블록을 전부 쏟았다.')) probs.push('긴 글이 잘림');
  /* ② 자극 → 반응, 생각까지 세 칸이 다 들어간다 */
  if (!(d.includes('워커를 밀어 주며 걷게 함 → 방향은 아직 못 잡지만 다섯 걸음') && d.includes('다음엔 장난감을 앞에 둬 볼까'))) probs.push('자극 또는 생각 칸이 빠짐');
  /* ③ 생각만 적은 기록도 빠지지 않는다 */
  if (!d.includes('생각만 적은 기록')) probs.push('생각만 적은 기록이 빠짐');
  /* 놀이 «한 줄»에는 어느 놀이였는지 붙고, 여러 줄 글은 들여쓰기가 이어진다 */
  if (!d.includes('🧸 '+r.name+' → 한 줄 메모\n    둘째 줄')) probs.push('놀이 한 줄에 놀이 이름이 없거나 둘째 줄 들여쓰기가 깨짐');
  (probs.length||errs.length) ? bad('하루 요약이 쓴 글을 자르거나 뺌', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('하루 요약 — 80자 넘는 글도 끝까지, 자극→반응→생각 세 칸, 생각만 적은 기록, 놀이 한 줄의 놀이 이름까지 다 들어감');
  await ctx.close();
} catch(e) { bad('하루 요약이 쓴 글을 자르거나 뺌', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5i. 잘하는 놀이는 빨리 넘어가기 — 2026-12-26 요청 «아이마다 발달 속도가 달라서 잘하는 건 빨리 넘어가고 싶다».
   점수(10점 만점)를 남긴 최근 prog.n번의 평균이 prog.min 이상이면 익힘 → 추천에서 빠지고 그 영역엔 다음 구간 놀이가 나온다.
   «이미 잘해요»(체크)는 점수 없이 바로 익힘, «다시 추천에 넣기»는 처음부터 다시 센다. 점수 없는 예전 기록·백업은 그대로 돌아야 한다 */
try {
  const {ctx,page,errs} = await fresh();
  page.on('dialog', d=>d.accept());
  page.setDefaultTimeout(4000);
  const r = await page.evaluate(()=>{
    const out={}; const y=k=>addDays(todayStr(),-k);
    const mk=(n,sc)=>sc.map((s,i)=>({date:y(sc.length-i),n:n,res:'happy',cond:null,score:s}));
    sugCache={}; playLogs=[]; playState={}; prog={n:3,min:8};
    const first=suggestToday(); const a=first[0], b=first[1];
    const domA=PLAYS.find(p=>p.n===a).dom;
    /* ① 3번 평균 8.7 → 익힘, 7.7 → 아님, 2번뿐 → 아님 */
    playLogs=mk(a,[9,8,9]).concat(mk(b,[7,8,8]));
    out.aM=isMastered(a); out.bM=isMastered(b);
    playLogs=playLogs.concat(mk(first[2],[10,10])); out.cM=isMastered(first[2]);
    prog.n=2; out.cM2=isMastered(first[2]); prog.n=3;
    /* ② 익힌 놀이는 다음 날 추천에서 빠지고, 같은 영역 놀이가 대신 나온다 */
    sugCache={}; const next=suggestToday();
    out.nextLen=next.length; out.aGone=!next.includes(a);
    out.domA=next.some(n=>PLAYS.find(p=>p.n===n).dom===domA);
    /* ③ 다시 추천에 넣기 → 판정 처음부터, 점수 기록은 남음 */
    unmaster(a); out.aAfterUn=isMastered(a); out.scoresKept=playLogs.filter(l=>l.n===a&&l.score!=null).length;
    /* ④ 이미 잘해요 → 바로 익힘 */
    markKnown(b); out.bKnown=isMastered(b);
    /* ⑤ 지금 구간의 한 영역을 다 익히면 그 영역은 다음 구간 놀이로 */
    playLogs=[]; playState={}; sugCache={};
    const m=Math.min(monthAge(),MAX_PLAY_M), cur=playsAt(m), bandEnd=Math.max.apply(null,cur.map(pEnd));
    const start=Math.min.apply(null,cur.map(p=>p.m));
    const pool=PLAYS.filter(p=>(p.m<=m&&m<=pEnd(p))||(start>0&&p.m<=start-1&&start-1<=pEnd(p)));
    pool.filter(p=>p.dom===domA).forEach(p=>{ pstate(p.n).known=todayStr(); });
    const adv=suggestToday(); const pa=adv.map(n=>PLAYS.find(p=>p.n===n)).find(p=>p.dom===domA);
    out.adv=pa?pa.m>bandEnd:false; out.advLen=adv.length;
    /* ⑥ 예전 백업(점수·prog 없음)도 되살아나고 기준은 그대로 */
    prog={n:4,min:9};
    applyBackup({child:child,logs:[],playLogs:[{date:y(1),n:a,res:'happy',cond:null}],playState:{}});
    out.oldOk=playLogs.length===1&&prog.n===4&&!isMastered(a);
    /* ⑦ 새 백업 왕복 — 점수·이미 잘해요·기준이 함께 간다 */
    playLogs=mk(a,[9,9,9,9]); playState={}; pstate(b).known=todayStr();
    const j=backupJSON(); playLogs=[]; playState={}; prog={n:3,min:8};
    applyBackup(JSON.parse(j));
    out.rt=isMastered(a)&&isMastered(b)&&prog.n===4&&prog.min===9;
    /* ⑧ 합치기로 «이미 잘해요»가 넘어온다 */
    playState={}; mergeBackup(JSON.parse(j)); out.mergeKnown=isMastered(b);
    prog={n:3,min:8}; store.set('prog',prog);
    return out;
  });
  /* ⑨ 화면: 반응 + 점수 9점 → 저장하면 기록에 score 9, 세 번째 고득점이면 오늘 추천에서 그 칸만 바뀐다 */
  const ui = await page.evaluate(()=>{ playLogs=[]; playState={}; logs=[]; sugCache={};
    const s=suggestToday(); const n=s[0];
    playLogs=[{date:addDays(todayStr(),-2),n:n,res:'happy',cond:null,score:9},{date:addDays(todayStr(),-1),n:n,res:'happy',cond:null,score:8}];
    save(); go('feedback',n); return {n:n, before:s.slice()}; });
  await page.waitForTimeout(120);
  await page.click('.emobtn >> nth=0');
  await page.click('.scorebtn >> nth=3'); await page.click('.scorebtn >> nth=3');   /* 두 번 누르면 풀린다 */
  const unset = await page.evaluate(()=>fb.score);
  await page.click('.scorebtn >> nth=8');
  await page.click('button.pri:has-text("저장")'); await page.waitForTimeout(150);
  const after = await page.evaluate(n=>({sc:(playLogs.slice(-1)[0]||{}).score, m:isMastered(n), today:sugCache[todayStr()].l, msg:document.querySelector('main').innerText}), ui.n);
  await page.evaluate(n=>go('card',n), ui.n); await page.waitForTimeout(150);
  const cardTxt = await page.evaluate(()=>document.querySelector('main').innerText);
  const probs=[];
  if(!r.aM) probs.push('3번 평균 8.7점인데 익힘이 아님');
  if(r.bM) probs.push('3번 평균 7.7점인데 익힘');
  if(r.cM) probs.push('2번만 기록했는데 익힘');
  if(!r.cM2) probs.push('기준을 2번으로 바꿨는데 익힘이 아님');
  if(!(r.nextLen===4&&r.aGone&&r.domA)) probs.push('익힌 놀이가 추천에 남거나 그 영역 칸이 빔 '+JSON.stringify(r));
  if(r.aAfterUn||r.scoresKept!==3) probs.push('다시 추천에 넣기가 이상함 '+r.aAfterUn+'/'+r.scoresKept);
  if(!r.bKnown) probs.push('«이미 잘해요»가 익힘이 안 됨');
  if(!(r.adv&&r.advLen===4)) probs.push('한 영역을 다 익혔는데 다음 구간 놀이가 안 나옴');
  if(!r.oldOk) probs.push('점수 없는 예전 백업에서 문제');
  if(!r.rt) probs.push('백업 왕복에서 점수·익힘·기준이 빠짐');
  if(!r.mergeKnown) probs.push('합치기에서 «이미 잘해요»가 안 넘어옴');
  if(unset!==null) probs.push('점수를 두 번 눌러도 안 풀림');
  if(after.sc!==9) probs.push('화면에서 고른 점수가 저장 안 됨 '+after.sc);
  if(!after.m) probs.push('세 번째 고득점 뒤 익힘이 아님');
  if(after.today.includes(ui.n)||after.today.length!==4) probs.push('익힌 놀이가 오늘 추천에 남음 '+JSON.stringify(after.today));
  if(after.today.filter((x,i)=>x!==ui.before[i]).length!==1) probs.push('오늘 추천의 다른 칸까지 바뀜');
  if(!/익혔어요/.test(after.msg)) probs.push('저장 안내에 익힘 문구가 없음');
  if(!/익힌 놀이예요/.test(cardTxt)) probs.push('카드에 익힘 표시가 없음');
  (probs.length||errs.length) ? bad('놀이 점수·익힘(빨리 넘어가기)', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('놀이 점수·익힘 — 최근 3번 평균 8점 이상이면 추천에서 빠지고 다음 놀이로, 이미 잘해요·다시 넣기·예전 백업·합치기 정상');
  await ctx.close();
} catch(e) { bad('놀이 점수·익힘(빨리 넘어가기)', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5h. «이번 주말 어디 갈까» — 지어낸 행사 몇 개를 넣어 거르기가 맞는지. 아이 10개월·인천 기준:
   주말에 열리는 인천 전연령 행사는 나오고, 36개월 이상 행사·다른 지역 행사·지난 행사는 빠지고, «나이 맞는 것만»을 끄면 36개월 행사가 나온다.
   네트워크 없이(목록을 못 받은 상태) 홈·행사 화면이 오류 없이 그려지는지도 본다. (공개 저장소라 행사 이름은 전부 «예시») */
try {
  const {ctx,page,errs} = await fresh({}, c => c.route('**/assets/events.json*', r => r.abort()));   /* 받아오기 실패 상황 — 첫 화면부터 */
  page.setDefaultTimeout(4000);
  const offline = await page.evaluate(async ()=>{
    child.birth = addDays(todayStr(), -305); save();                       /* 생후 10개월쯤 */
    go('home'); const home1 = document.querySelector('main').innerText;
    go('events'); const ev1 = document.querySelector('main').innerText;
    return { homeHasCard: /이번 주말 어디 갈까/.test(home1), evScreen: /지역/.test(ev1) };
  });
  const probs = [];
  if (offline.homeHasCard) probs.push('목록이 없는데 홈에 행사 카드가 떴다');
  if (!offline.evScreen) probs.push('행사 화면이 안 그려짐');
  const r = await page.evaluate(()=>{
    const t = todayStr(); const [sat, sun] = evWeekend();
    const mk = (id, title, sido, start, end, ageMin, ageMax, free) => ({ id, src:'seoul', title, place:'예시 장소', sido, gu:null, start, end, ageMin, ageMax, ageText: ageMin==null?null:(ageMin+'개월 이상'), free, fee:null, url:'https://example.com/'+id, img:null, kind:'체험' });
    evData = { updated: t, window:[t, addDays(t, 60)], count: 6, sources:{seoul:{ok:true,n:6}}, events: [
      mk('a', '예시 인천 전연령 주말 행사', '인천', sat, sun, 0, null, true),
      mk('b', '예시 인천 36개월 이상 행사', '인천', sat, sun, 36, null, false),
      mk('c', '예시 서울 전연령 주말 행사', '서울', sat, sun, 0, null, true),
      mk('d', '예시 인천 지난 행사', '인천', addDays(t, -20), addDays(t, -10), 0, null, true),
      mk('e', '예시 인천 3주 뒤 행사', '인천', addDays(t, 20), addDays(t, 21), 0, null, null),
      mk('f', '예시 인천 연령 표기 없음 주말 행사', '인천', sat, sun, null, null, null),
    ] };
    evPref.at = Date.now(); evPref.regions = ['인천']; evPref.span = 'wk'; evPref.age = true; evPref.free = false; evSavePref();
    const names = L => L.map(e => e.id).join('');
    const wk = names(evList('wk')), wkNoAge = (evPref.age = false, names(evList('wk'))), m1 = (evPref.age = true, names(evList('1m')));
    evPref.free = true; const free = names(evList('wk')); evPref.free = false;
    go('home'); const home = document.querySelector('main').innerText;
    go('events'); const evs = document.querySelector('main').innerText;
    const navOn = !!document.querySelector('nav.bottom button[data-v="events"].on');     /* 행사 화면은 아래 메뉴 «나들이» 탭 */
    go('home');
    const nb = document.querySelector('nav.bottom button[data-v="events"]');
    if (nb) nb.click(); const navGoes = view === 'events';
    return { wk, wkNoAge, m1, free, homeCard: /이번 주말 어디 갈까[\s\S]*예시 인천 전연령 주말 행사/.test(home), listShown: /예시 인천 전연령 주말 행사/.test(evs) && !/예시 서울 전연령/.test(evs), hasShare: /목록 보내기/.test(evs),
      navOn, navHas: !!nb && /나들이/.test(nb.textContent), navGoes, plainText: !/[«»]/.test(evs) };
  });
  if (r.wk !== 'af') probs.push('주말·인천·10개월 거르기 ' + JSON.stringify(r.wk) + ' (기대 af)');
  if (r.wkNoAge !== 'abf') probs.push('나이 거르기 끄면 ' + JSON.stringify(r.wkNoAge) + ' (기대 abf)');
  if (r.m1 !== 'afe' && r.m1 !== 'aef') probs.push('한 달 안 ' + JSON.stringify(r.m1) + ' (기대 a·f·e)');
  if (r.free !== 'a') probs.push('무료만 ' + JSON.stringify(r.free) + ' (기대 a)');
  if (!r.homeCard) probs.push('홈 카드에 주말 행사가 안 보임');
  if (!r.listShown) probs.push('행사 화면 목록이 조건대로 안 나옴');
  if (!r.hasShare) probs.push('공유 단추 없음');
  if (!r.navOn) probs.push('행사 화면에서 아래 «나들이» 탭이 켜지지 않음');
  if (!r.navHas) probs.push('아래 메뉴에 «나들이»가 없음 (설정·놀이 탭 안에서 찾아야 하던 문제 — 2026-11-01·02 두 번 지적)');
  if (!r.navGoes) probs.push('아래 «나들이»를 눌러도 행사 화면으로 안 감');
  /* 아래 메뉴가 여섯 칸 — 좁은 폰(360px)에서도 칸마다 44px 이상, 글자가 한 줄 */
  await page.setViewportSize({ width: 360, height: 760 });
  const fit = await page.evaluate(() => [...document.querySelectorAll('nav.bottom button')].map(b => { const rc = b.getBoundingClientRect(); return { v: b.dataset.v, w: Math.round(rc.width), h: Math.round(rc.height), wrap: b.scrollHeight > b.clientHeight + 2 }; }));
  await page.setViewportSize({ width: 412, height: 900 });
  const tight = fit.filter(x => x.w < 44 || x.h < 44 || x.wrap);
  if (tight.length) probs.push('360px 폰에서 아래 메뉴 칸이 좁거나 글자가 넘침 ' + JSON.stringify(tight));
  if (!r.plainText) probs.push('행사 화면 글에 «» 꺾쇠가 남음 (짧고 평범한 말로)');
  /* 아이 맞춤(kid 2·3)이 먼저, «누구나»·모름(kid 0·1)은 «더 보기» 뒤에 접힌다 — 첫 서울 자료에 일반 미술 전시가 백 개 넘게 섞였던 것 */
  const fold = await page.evaluate(() => {
    evData.events.forEach(e => { e.kid = e.id === 'a' ? 3 : (e.id === 'f' ? 0 : 1); });
    evPref.regions = ['인천']; evPref.span = 'wk'; evPref.age = true; evPref.free = false; evSavePref(); evMore = false;
    const order = evList('wk').map(e => e.id).join('');
    go('events'); const t1 = document.querySelector('main').innerText;
    const btn = [...document.querySelectorAll('main button')].find(b => /더 보기/.test(b.textContent) && /누구나/.test(b.textContent));
    if (btn) btn.click(); const t2 = document.querySelector('main').innerText;
    go('home'); const home = document.querySelector('main').innerText;
    return { order, aShown: /예시 인천 전연령 주말 행사/.test(t1), fHidden: !/예시 인천 연령 표기 없음 주말 행사/.test(t1), hasBtn: !!btn,
      fShown: /예시 인천 연령 표기 없음 주말 행사/.test(t2), homeFirst: /이번 주말 어디 갈까[^]*?예시 인천 전연령 주말 행사/.test(home) };
  });
  if (fold.order !== 'af') probs.push('아이 맞춤 순서 ' + JSON.stringify(fold.order) + ' (기대 af)');
  if (!fold.aShown || !fold.fHidden || !fold.hasBtn || !fold.fShown) probs.push('누구나 접기 이상 ' + JSON.stringify(fold));
  if (!fold.homeFirst) probs.push('홈 카드에 아이 맞춤 행사가 먼저 안 나옴');
  /* 출처 표시 — KOPIS 자료를 쓰면 «(재)예술경영지원센터 공연예술통합전산망(www.kopis.or.kr)»을 밝혀야 한다(KOPIS 이용 제한 안내: 출처가 없으면 서비스 중단). 관광공사 자료도 이름이 보여야 한다 */
  const credit = await page.evaluate(() => {
    const has = () => { go('events'); const t = document.querySelector('main').innerText; return { kopis: /공연예술통합전산망\(www\.kopis\.or\.kr\)/.test(t), tour: /한국관광공사/.test(t) }; };
    evData.sources = { seoul:{ok:true,n:1}, tour:{ok:true,n:1}, kopis:{ok:true,n:1} };
    const a = has();
    /* 그날 KOPIS가 막혀 지난 자료를 이어 쓴 판(fetch.mjs carryOver, 2026-11-05) — KOPIS 자료가 보이는 동안은 출처도 보여야 한다 */
    evData.sources = { seoul:{ok:true,n:1}, tour:{ok:true,n:1}, kopis:{ok:true,n:1,carried:'2026-11-02',note:'오늘 받기 실패'} };
    const b = has();
    return { kopis: a.kopis && b.kopis, tour: a.tour && b.tour };
  });
  if (!credit.kopis) probs.push('KOPIS 자료를 쓰는데 출처 문구가 없음');
  if (!credit.tour) probs.push('한국관광공사 자료 이름이 안 보임');
  (probs.length || errs.length) ? bad('«이번 주말 어디 갈까» 거르기 이상', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('«이번 주말 어디 갈까» — 아이 개월·지역·기간·무료 거르기 정확, 아이 맞춤 먼저·누구나는 접기, 아래 메뉴 «나들이»로 한 번에 열림(360px에서도 칸 44px 이상), 목록 없을 땐 홈 카드 없음, 자료 출처 표시(KOPIS·관광공사), 오류 0');
  await ctx.close();
} catch(e) { bad('«이번 주말 어디 갈까» 거르기 이상', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5i. 처음 쓰는 사람의 첫 홈 화면 — 2026-11-07 중간점검: 첫 설정을 마친 새 사용자의 홈을 «🎁 새로 생긴 것»(고친 내역 5개)이
   두 화면 가까이 차지해, «홈 화면에 두고 앱처럼 쓰세요»와 «오늘 해볼 놀이»가 첫 화면 밖으로 밀렸다.
   (신규에겐 안 띄우려던 firstUse 확인을 backupDue()가 같은 화면에서 먼저 채워, 다음 다시 그리기부터 뚫렸다.)
   ① 새 사용자(첫 설정 세 단계를 실제로 누름, 아이폰 사파리): 다시 그려도 «새로 생긴 것» 없음, 설치 안내는 첫 화면(844px) 안
   ② 이미 쓰던 사람: «새로 생긴 것»은 그대로 보이고, 설치 안내가 그보다 위, 새 소식은 3개 이하 */
try {
  const probs = [], errs = [];
  const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const where = () => { const t = document.querySelector('main').innerText;
    const top = s => { const el = [...document.querySelectorAll('main *')].find(e => e.children.length === 0 && e.textContent.includes(s)); return el ? Math.round(el.getBoundingClientRect().top + scrollY) : -1; };
    return { news: /새로 생긴 것/.test(t), install: /홈 화면에 두고/.test(t), installTop: top('홈 화면에 두고'), newsTop: top('새로 생긴 것'), items: WHATS_NEW.items.length }; };
  /* ① */
  const c1 = await newCtx({ viewport:{width:390,height:844}, userAgent: IOS });
  const p1 = await c1.newPage(); p1.on('pageerror', e=>errs.push(e.message)); p1.on('dialog', d=>d.accept()); p1.setDefaultTimeout(4000);
  await p1.goto(BASE); await p1.waitForTimeout(400);
  await p1.fill('#obBirth','2026-07-06'); await p1.click('button.pri:has-text("다음")'); await p1.waitForTimeout(120);
  await p1.click('button.opt >> nth=4'); await p1.click('button.pri:has-text("다음")'); await p1.waitForTimeout(120);
  await p1.click('button.opt >> nth=0'); await p1.click('button.pri:has-text("시작하기")'); await p1.waitForTimeout(300);
  await p1.evaluate(()=>{ render(); render(); }); await p1.waitForTimeout(150);   /* 첫 그리기 뒤 다시 그릴 때 뚫렸었다 */
  const n1 = await p1.evaluate(where);
  if (n1.news) probs.push('새 사용자 홈에 «새로 생긴 것»');
  if (!n1.install) probs.push('아이폰 사파리 새 사용자 홈에 설치 안내 없음');
  else if (n1.installTop > 844) probs.push('설치 안내가 첫 화면 밖 '+n1.installTop+'px');
  await c1.close();
  /* ② */
  const c2 = await newCtx({ viewport:{width:390,height:844}, userAgent: IOS });
  const p2 = await c2.newPage(); p2.on('pageerror', e=>errs.push(e.message)); p2.setDefaultTimeout(4000);
  await p2.goto(BASE); await p2.evaluate(c=>localStorage.setItem('siwoo.child', c), CHILD); await p2.reload(); await p2.waitForTimeout(400);
  await p2.evaluate(()=>{ store.set('firstUse','2026-09-01'); go('home'); render(); }); await p2.waitForTimeout(150);
  const n2 = await p2.evaluate(where);
  if (!n2.news) probs.push('이미 쓰던 사람에게 «새로 생긴 것»이 안 보임');
  if (n2.news && n2.install && !(n2.installTop < n2.newsTop)) probs.push('설치 안내('+n2.installTop+'px)가 새 소식('+n2.newsTop+'px)보다 아래');
  if (n2.items > 3) probs.push('새 소식 '+n2.items+'개(3개까지)');
  await c2.close();
  (probs.length || errs.length) ? bad('처음 쓰는 사람의 첫 홈 화면', probs.concat(errs.slice(0,2)).join(' / '))
    : ok('첫 홈 화면 — 새 사용자에겐 «새로 생긴 것» 없음(다시 그려도), 설치 안내는 첫 화면 안('+n1.installTop+'px), 쓰던 사람에겐 새 소식 '+n2.items+'개가 설치 안내 아래, 오류 0');
} catch(e) { bad('처음 쓰는 사람의 첫 홈 화면', '검사 중단: '+String(e.message).split('\n')[0]); }

/* 2-5b. 놀이 데이터보다 큰 아이 — «지금 월령 놀이»라고 거짓말하지 않아야 한다 */
{
  const ctx = await newCtx({viewport:{width:412,height:900}, colorScheme:'light'});
  const page = await ctx.newPage();
  await page.goto(BASE);
  /* 놀이가 있는 최대 월령보다 반년 큰 아이 — 놀이가 늘어나도 검사가 저절로 따라간다 */
  const bigBirth = (()=>{ const d=new Date(); d.setMonth(d.getMonth()-(Math.max(...PLAYS.map(p=>p.to==null?p.m:p.to))+6)); return d.toISOString().slice(0,10); })();
  await page.evaluate(b=>localStorage.setItem('siwoo.child',
    JSON.stringify({birth:b,due:null,domain:'인지',reason:'play',name:'아이'})), bigBirth);
  await page.reload(); await page.waitForTimeout(500);
  const r = await page.evaluate(()=>{ go('plays');
    const t=document.querySelector('main').innerText;
    return {m:monthAge(), max:MAX_PLAY_M, 거짓제목:t.includes('지금 월령('+monthAge()+'개월) 놀이'),
      안내있음:/놀이는 아직/.test(t), 카드:document.querySelectorAll('#playResults .card').length};
  });
  (r.m>r.max && !r.거짓제목 && r.안내있음 && r.카드>0)
    ? ok('놀이보다 큰 아이('+r.m+'개월)에게 «지금 월령 놀이»라고 하지 않고 한계를 밝힘')
    : bad('큰 아이에게 월령을 속임', JSON.stringify(r));
  await ctx.close();
}

/* 2-5c. 월령에 맞는 추천 — 20개월 아이에게 7~8개월 놀이를 내밀지 않는다 (v27까지 실제로 그랬다) */
{
  const ctx = await newCtx({viewport:{width:412,height:900}, colorScheme:'light'});
  const page = await ctx.newPage();
  await page.goto(BASE);
  const b20 = (()=>{ const d=new Date(); d.setMonth(d.getMonth()-20); d.setDate(d.getDate()-3); return d.toISOString().slice(0,10); })();
  await page.evaluate(b=>{ localStorage.clear(); localStorage.setItem('siwoo.child',
    JSON.stringify({birth:b,due:null,domain:'none',reason:'play',name:'아이'})); }, b20);
  await page.reload(); await page.waitForTimeout(500);
  const r = await page.evaluate(()=>{ const s=suggestToday().map(n=>PLAYS.find(p=>p.n===n));
    go('plays'); const t=document.querySelector('main').innerText;
    return {age:monthAge(), ms:s.map(p=>p.m+'~'+(p.to==null?p.m:p.to)), doms:[...new Set(s.map(p=>p.dom))].length,
      fit:s.every(p=>(p.to==null?p.m:p.to)>=monthAge()-8 && p.m<=monthAge()), title:t.includes('지금 월령('+monthAge()+'개월) 놀이')}; });
  (r.age===20 && r.fit && r.doms===4 && r.title)
    ? ok('월령에 맞는 추천 — 20개월 아이에게 '+r.ms.join('·')+'개월 놀이 (네 영역)')
    : bad('추천이 월령에 안 맞음', JSON.stringify(r));
  await ctx.close();
}

/* 2-6. 진료실용 인쇄 — 폰이 다크 모드여도 «흰 종이·검은 글씨»여야 한다 */
{
  const ctx = await newCtx({viewport:{width:900,height:1200}, colorScheme:'dark'});
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.evaluate(c=>{ localStorage.setItem('siwoo.child', c);
    localStorage.setItem('siwoo.logs', JSON.stringify([{date:'2026-08-27',input:'가',output:'나',note:'',doms:['인지']}])); }, CHILD);
  await page.reload(); await page.waitForTimeout(500);
  await page.evaluate(()=>{ window.print=()=>{}; night.mode='on'; save(); applyNight(); go('summary') });
  await page.waitForTimeout(250);
  await page.evaluate(()=>{ const t=document.querySelector('#smWorry'); if(t)t.value=''; printSummary() });
  await page.waitForTimeout(300);
  await page.emulateMedia({media:'print', colorScheme:'dark'});
  const r = await page.evaluate(()=>{
    const lum=c=>{const m=(c.match(/[\d.]+/g)||[0,0,0]).map(Number).slice(0,3)
      .map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});
      return .2126*m[0]+.7152*m[1]+.0722*m[2]};
    const a=document.querySelector('#printArea');
    const cs=getComputedStyle(a), body=getComputedStyle(document.body);
    const texts=[...a.querySelectorAll('h1,h2,td,th,p,li')].slice(0,40).map(e=>getComputedStyle(e).color);
    const worst=Math.max(...texts.map(lum));
    return {종이:body.backgroundColor, 인쇄영역:cs.backgroundColor, 종이밝기:lum(body.backgroundColor),
      가장밝은글자:worst, 글자수:a.innerText.length, 표수:a.querySelectorAll('table').length};
  });
  await page.emulateMedia({media:'screen'});
  const paperWhite = r.종이밝기 > 0.85;
  const inkDark = r.가장밝은글자 < 0.3;
  (paperWhite && inkDark && r.표수>=2 && r.글자수>300)
    ? ok('진료실용 인쇄 — 다크 모드에서도 흰 종이·검은 글씨 (표 '+r.표수+'개)')
    : bad('인쇄물이 읽을 수 없는 상태', `종이=${r.종이} 가장밝은글자밝기=${r.가장밝은글자.toFixed(2)} 표=${r.표수}`);
  await ctx.close();
}

/* 2-7. 오프라인 */
{
  const ctx = await newCtx({viewport:{width:412,height:900}});
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.evaluate(c=>localStorage.setItem('siwoo.child', c), CHILD);
  await page.evaluate(()=>navigator.serviceWorker.register('sw.js'));
  await page.waitForTimeout(1800);
  await ctx.setOffline(true);
  let offOk = false;
  try {
    await page.goto(BASE, {waitUntil:'load', timeout:15000});
    await page.waitForTimeout(900);
    offOk = await page.evaluate(()=> typeof PLAYS!=='undefined' && PLAYS.length>0
      && document.querySelector('main').innerText.trim().length>50);
  } catch(e) { offOk = false; }
  offOk ? ok('비행기 모드에서도 앱이 열림') : bad('오프라인에서 앱이 안 열림');
  await ctx.setOffline(false); await ctx.close();
}

/* ═══════════════ 3. 홈페이지 — 랜딩·개월수별 놀이·달빛어린이병원 ═══════════════
   앱 밖의 공개 페이지도 앱과 같은 선을 지킨다: 아이 이름·관찰 원문 없음 · 판정 문구 없음 · 달빛은 «전화로 확인» · 광고 링크엔 공정위 문구 */
{
  const walk = d => fs.readdirSync(d,{withFileTypes:true}).flatMap(e => e.name.startsWith('.')||['www','node_modules','tests'].includes(e.name) ? []
    : e.isDirectory() ? walk(path.join(d,e.name)) : e.name.endsWith('.html') ? [path.join(d,e.name)] : []);
  const files = walk(ROOT), rel = f => path.relative(ROOT,f).split(path.sep).join('/');
  const txt = {}; files.forEach(f => txt[rel(f)] = fs.readFileSync(f,'utf8'));
  const noSvg = h => h.replace(/<svg[\s\S]*?<\/svg>/g,'').replace(/<style[\s\S]*?<\/style>/g,'');   /* 그림 좌표·색 코드(#D5…)는 글이 아니다 */
  if (!files.some(f=>rel(f)==='index.html')) bad('홈페이지', '루트 index.html이 없다');
  else {
    /* 3-1. 아이 이름·관찰 원문 */
    const leak = Object.entries(txt).filter(([k,h]) => /시우|기록 속 아기|이 집 기록/.test(h) || /(^|[^A-Za-z0-9])D\d{1,3}(?!\d)/.test(noSvg(h))).map(([k])=>k);
    leak.length ? bad('홈페이지에 아이 이름·관찰 원문', leak.slice(0,4).join(', ')) : ok('홈페이지 '+files.length+'쪽 — 아이 이름·관찰 원문(D번호) 없음');
    /* 3-2. 판정·선별 문구 (앱의 금지 목록 그대로, 여기선 전부 0회) + 실시간 진료 배지 */
    const words = Object.keys(ALLOWED).concat(['진료중','진료종료']);
    const hits = []; for (const [k,h] of Object.entries(txt)) for (const w of words) if (h.includes(w)) hits.push(k+':'+w);
    hits.length ? bad('홈페이지에 판정·실시간 문구', hits.slice(0,5).join(', ')) : ok('홈페이지 판정·선별·실시간 문구 0회 ('+words.length+'종)');
    /* 3-3. 달빛 — 지역 쪽마다 «전화로 확인»+응급의료포털, 병원 수 합 = 앱 데이터 */
    const moonPages = Object.keys(txt).filter(k=>/^moon\/(?!index)[a-z-]+\.html$/.test(k));
    const noNote = moonPages.filter(k=>!txt[k].includes('가기 전에 꼭 전화로 확인')||!txt[k].includes('e-gen.or.kr'));
    const nHosp = moonPages.reduce((a,k)=>a+(txt[k].match(/<li class="hosp">/g)||[]).length,0);
    const mm = js.match(/const MOON=\[([\s\S]*?)\n\];/); const nMoon = mm ? eval('['+mm[1]+']').length : -1;
    !moonPages.length ? bad('달빛 지역 쪽 없음')
      : noNote.length ? bad('달빛 쪽에 «전화로 확인» 안내 없음', noNote.join(', '))
      : nHosp!==nMoon ? bad('달빛 쪽 병원 수가 앱과 다름', '쪽 '+nHosp+' / 앱 '+nMoon+' — 홈페이지를 다시 만들어야 함 (_tools/site/README.md)')
      : ok('달빛 '+moonPages.length+'개 지역 쪽 — 병원 '+nHosp+'곳(앱과 같음) · 전화 확인 안내');
    /* 3-4. 개월수별 놀이 — 앱의 놀이가 빠짐없이, 한 번씩 */
    if (PLAYS) {
      const playPages = Object.keys(txt).filter(k=>/^play\/\d+\.html$/.test(k));
      const all = playPages.map(k=>txt[k]).join('\n');
      const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      const miss = PLAYS.filter(p=>(all.split('<h3>'+esc(p.name)+'</h3>').length-1)!==1).map(p=>p.n);
      miss.length ? bad('놀이 쪽이 앱과 다름', '놀이 #'+miss.slice(0,8).join(',#')+' — 홈페이지를 다시 만들어야 함 (_tools/site/README.md)')
                  : ok('개월수별 놀이 '+playPages.length+'쪽 — 앱의 놀이 '+PLAYS.length+'개 빠짐없이');
    }
    /* 3-5. 광고(파트너스) 링크가 있는 쪽엔 공정위 문구 */
    const adNo = Object.entries(txt).filter(([k,h])=>h.includes('link.coupang.com')&&!h.includes('쿠팡 파트너스 활동의 일환으로')).map(([k])=>k);
    adNo.length ? bad('파트너스 링크에 공정위 문구 없음', adNo.join(', ')) : ok('파트너스 링크 쪽 공정위 문구 있음');
    /* 3-5b. 놀이 쪽 «장난감 예시» — 앱의 TOY_PLAYS와 같은 링크가 같은 수만큼 */
    { const tm = js.match(/\/\* TOY-REC-BEGIN[^*]*\*\/([\s\S]*?)\/\* TOY-REC-END \*\//);
      if (tm) {
        const {TOYS, TOY_PLAYS} = new Function(tm[1]+'\nreturn {TOYS, TOY_PLAYS};')();
        const want = Object.values(TOY_PLAYS).flat().map(([k])=>TOYS[k].u).sort();
        const all = Object.entries(txt).filter(([k])=>/^play\/\d+\.html$/.test(k)).map(([,h])=>h).join('\n');
        const got = [...all.matchAll(/<ul class="toys">([\s\S]*?)<\/ul>/g)].flatMap(m=>[...m[1].matchAll(/href="(https:\/\/link\.coupang\.com\/a\/[^"]+)"/g)].map(x=>x[1])).sort();
        JSON.stringify(want)!==JSON.stringify(got) ? bad('홈페이지 장난감 예시가 앱과 다름', '앱 '+want.length+'건 / 쪽 '+got.length+'건'+(want.length===got.length?' (건수는 같지만 링크가 다름)':'')+' — 홈페이지를 다시 만들어야 함 (_tools/site/README.md)')
                                                   : ok('홈페이지 장난감 예시 '+got.length+'건 — 앱과 같은 링크');
      } }
    /* 3-6. 구조화 데이터·sitemap·내부 링크 */
    const ldBad=[]; for (const [k,h] of Object.entries(txt)) for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try{ JSON.parse(m[1]); }catch(e){ ldBad.push(k); } }
    const exists = u => { let p=u.split(/[?#]/)[0]; if(p.endsWith('/')) p+='index.html'; return fs.existsSync(path.join(ROOT,p.replace(/^\//,''))); };
    const sm = fs.existsSync(path.join(ROOT,'sitemap.xml')) ? fs.readFileSync(path.join(ROOT,'sitemap.xml'),'utf8') : '';
    const locs = [...sm.matchAll(/<loc>https:\/\/goseumi-app\.github\.io(\/[^<]*)<\/loc>/g)].map(m=>m[1]);
    const smBad = locs.filter(u=>!exists(u));
    const unlisted = Object.keys(txt).filter(k=>k!=='404.html'&&!locs.includes('/'+k.replace(/index\.html$/,'')));
    const broken = new Set();
    for (const [k,h] of Object.entries(txt)) for (const m of h.matchAll(/(?:href|src)="(\/[^"]*)"/g)) if(!exists(m[1])) broken.add(k+'→'+m[1]);
    for (const [k,h] of Object.entries(txt)) for (const m of h.matchAll(/srcset="([^"]*)"/g)) m[1].split(',').map(x=>x.trim().split(' ')[0]).filter(u=>u.startsWith('/')).forEach(u=>{ if(!exists(u)) broken.add(k+'→'+u); });
    ldBad.length ? bad('구조화 데이터 문법 오류', ldBad.join(', '))
      : !locs.length ? bad('sitemap.xml 없음')
      : smBad.length||unlisted.length ? bad('sitemap 불일치', [...smBad.map(u=>'없는 주소 '+u), ...unlisted.map(u=>'빠짐 '+u)].slice(0,4).join(', '))
      : broken.size ? bad('내부 링크 깨짐 '+broken.size+'곳', [...broken].slice(0,4).join(', '))
      : ok('sitemap '+locs.length+'주소 · 내부 링크·그림 전부 있음 · 구조화 데이터 정상');
  }
}
/* 3-7. 홈페이지를 실제 브라우저로 — 오류 0 · 미리 보기 작동 · 낮/어두운 모드 글자 대비 */
if (fs.existsSync(path.join(ROOT,'index.html'))) {
  const site = http.createServer((q,r)=>{
    let p = decodeURIComponent(q.url.split('?')[0]); if(p.endsWith('/')) p+='index.html';
    const f = path.join(ROOT, p);
    if(!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()){ r.writeHead(404,{'Content-Type':MIME['.html']}); return r.end(fs.existsSync(path.join(ROOT,'404.html'))?fs.readFileSync(path.join(ROOT,'404.html')):''); }
    r.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'}); r.end(fs.readFileSync(f));
  });
  await new Promise(r=>site.listen(8124,r));
  const SB='http://localhost:8124';
  const errs=[], low=[];
  const samples=['/','/play/8.html','/moon/','/moon/gyeonggi.html','/404.html'].filter(u=>fs.existsSync(path.join(ROOT,(u.endsWith('/')?u+'index.html':u).slice(1))));
  for (const scheme of ['light','dark']) for (const u of samples) {
    const ctx = await newCtx({viewport:{width:390,height:844}, colorScheme:scheme});
    const page = await ctx.newPage(); page.on('pageerror', e=>errs.push(u+' '+e.message));
    await page.goto(SB+u, {waitUntil:'load'});
    await page.evaluate(()=>{ document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')); document.querySelectorAll('details').forEach(d=>d.open=true);
      document.querySelectorAll('[role=tabpanel]').forEach(p=>p.hidden=false); });
    await page.waitForTimeout(700);
    const b_ = await page.evaluate(()=>{
      /* 반투명 배경(color-mix 등)은 부모 색 위에 겹쳐서 실제 보이는 색으로 계산한다 */
      const parse=c=>{let m; if((m=c.match(/^rgba?\(([^)]+)\)/))){const v=m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);return [v[0],v[1],v[2],v[3]??1]}
        if((m=c.match(/^color\(srgb ([^)]+)\)/))){const v=m[1].split(/[\s\/]+/).filter(Boolean).map(Number);return [v[0]*255,v[1]*255,v[2]*255,v[3]??1]} return [255,255,255,1]};
      const over=(f,b)=>[f[0]*f[3]+b[0]*(1-f[3]),f[1]*f[3]+b[1]*(1-f[3]),f[2]*f[3]+b[2]*(1-f[3]),1];
      const lum=a=>{const m=a.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*m[0]+.7152*m[1]+.0722*m[2]};
      const bgOf=el=>{const ch=[];let e=el;while(e){ch.push(e);e=e.parentElement} let bg=[255,255,255,1];
        for(const x of ch.reverse()){const s=getComputedStyle(x); if(s.backgroundImage&&s.backgroundImage!=='none'&&!/gradient/.test(s.backgroundImage)) return null;
          const c=parse(s.backgroundColor); if(c[3]>0) bg=over(c,bg);} return bg};
      const out=[];
      document.querySelectorAll('main *, header *, footer *').forEach(el=>{
        const t=[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join('').trim(); if(t.length<2) return;
        const s=getComputedStyle(el); if(s.display==='none'||s.visibility==='hidden') return;
        const r=el.getBoundingClientRect(); if(r.width<4||r.height<4) return;
        const bg=bgOf(el); if(!bg) return;
        let fg=parse(s.color); if(fg[3]<1) fg=over(fg,bg);
        const c=(Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05);
        const big=parseFloat(s.fontSize)>=18.66&&+s.fontWeight>=700||parseFloat(s.fontSize)>=24;
        if(c<(big?3:4.5)) out.push(t.slice(0,16)+' ('+c.toFixed(2)+')');
      });
      return [...new Set(out)];
    });
    b_.forEach(x=>low.push((scheme==='dark'?'어둠':'낮')+u+': '+x));
    if (u==='/' && scheme==='light') {
      const demo = await page.evaluate(async()=>{ const i=document.querySelector('#demo-birth'); if(!i) return -1;
        const t=new Date(); t.setMonth(t.getMonth()-6); i.value=t.toISOString().slice(0,10);
        document.querySelector('#demo-form').requestSubmit(); for(let k=0;k<40&&!document.querySelector('.dplay');k++) await new Promise(r=>setTimeout(r,100));
        return document.querySelectorAll('.dplay').length; });
      demo===4 ? ok('홈페이지 «생일 넣고 미리 보기» — 놀이 4가지 나옴') : bad('홈페이지 미리 보기', '놀이 '+demo+'개');
    }
    await ctx.close();
  }
  errs.length ? bad('홈페이지 자바스크립트 오류', [...new Set(errs)].slice(0,3).join(' / ')) : ok('홈페이지 자바스크립트 오류 0건 ('+samples.length+'쪽 × 낮·어둠)');
  low.length ? bad('홈페이지 글자 대비 4.5 미만 '+low.length+'곳', low.slice(0,10).join(' · ')) : ok('홈페이지 글자 대비 — '+samples.length+'쪽 × 낮·어둠 모두 통과');
  site.close();
}

await browser.close(); srv.close();

/* ─────────────── 결과 ─────────────── */
const failed = results.filter(r=>!r.pass);
const lines = results.map(r=>`| ${r.pass?'✅':'❌'} | ${r.name} | ${r.detail||''} |`);
const summary = [
  `## 고슴이 자동 점검 — ${results.length - failed.length}/${results.length} 통과`, '',
  '| | 항목 | 내용 |', '|---|---|---|', ...lines, '',
  failed.length ? `> ❌ **${failed.length}건 실패.** 위 표의 ❌ 줄을 보세요.`
                : '> ✅ 전부 통과. 앱(데이터·화면·대비·뒤로가기·백업·오프라인)과 홈페이지(원문·문구·달빛·놀이·링크·대비) 모두 정상입니다.'
].join('\n');

console.log(summary.replace(/\|/g,' ').replace(/^ *---.*$/gm,''));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
process.exit(failed.length ? 1 : 0);
