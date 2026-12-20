"""Compose the Projennial identity exploration deck as a print-ready HTML file."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

CSS = r"""
@page { size: 1600px 1000px; margin: 0; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
  color: #1d2d26;
  -webkit-font-smoothing: antialiased;
  text-rendering: geometricPrecision;
}
.page {
  position: relative;
  width: 1600px;
  height: 1000px;
  overflow: hidden;
  page-break-after: always;
  break-after: page;
  background: #f5eee1;
}
.page:last-child { page-break-after: auto; break-after: auto; }
.top {
  position: absolute;
  left: 80px;
  right: 80px;
  top: 39px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: #526a5b;
  font-size: 16px;
  line-height: 1;
  font-weight: 600;
  letter-spacing: 3.1px;
  text-transform: uppercase;
  white-space: nowrap;
}
.top .brand { display: inline-flex; align-items: center; gap: 12px; }
.top .seed-dot { width: 10px; height: 10px; border-radius: 50%; background: #2f8f65; display: inline-block; }
.top .dim { opacity: .58; }
.cn { font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif; }
.serif-cn { font-family: 'Noto Serif SC', 'SimSun', serif; }
.serif { font-family: Georgia, 'Times New Roman', serif; }
.mono { font-family: 'Cascadia Mono', Consolas, monospace; }

/* ---------- 01: cover ---------- */
.cover { background: #102e27; color: #f5f0e3; }
.cover .top { color: #b7d2c2; }
.cover .top .seed-dot { background: #c7f36b; }
.cover-rings {
  position: absolute;
  width: 520px; height: 520px; right: -72px; top: 128px;
  border-radius: 50%;
  background: repeating-radial-gradient(circle at 50% 50%, transparent 0 43px, rgba(245,240,227,.115) 43px 45px);
}
.cover-seed {
  position: absolute; width: 38px; height: 38px; right: 151px; top: 369px; border-radius: 50%;
  background: #c7f36b; box-shadow: 0 0 0 17px rgba(199,243,107,.10);
}
.cover-main { position: absolute; left: 88px; top: 114px; width: 1250px; }
.cover .eyebrow { color: #c7f36b; }
.eyebrow { font-size: 18px; line-height: 1.3; font-weight: 600; letter-spacing: 3.6px; text-transform: uppercase; }
.cover-title {
  margin: 36px 0 0 -7px;
  font-family: Georgia, 'Times New Roman', serif;
  font-weight: 400;
  font-size: 232px;
  line-height: .94;
  letter-spacing: -5px;
  color: #f5f0e3;
}
.cover-rule { margin-top: 36px; width: 910px; height: 1px; background: rgba(245,240,227,.29); }
.cover-slogan-en {
  margin-top: 33px;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 64px; line-height: 1.12; letter-spacing: -.8px; color: #f5f0e3;
}
.cover-slogan-en em { color: #c7f36b; font-weight: 400; }
.cover-slogan-cn {
  margin-top: 19px;
  font-family: 'Noto Serif SC', 'SimSun', serif;
  font-size: 35px; line-height: 1.5; letter-spacing: 1.2px; color: #dce8dd;
}
.cover-bottom {
  position: absolute; left: 88px; right: 88px; bottom: 56px;
  display: flex; align-items: flex-end; justify-content: space-between;
}
.small-label { font-size: 14px; line-height: 1; font-weight: 600; letter-spacing: 2.8px; color: #a9c9b6; text-transform: uppercase; }
.equation { margin-top: 14px; font-size: 27px; line-height: 1.2; letter-spacing: .1px; color: #d5e4d9; }
.equation .proj { color: #c7f36b; font-weight: 600; }
.equation .arrow { padding: 0 12px; color: #7da893; }
.equation strong { color: #f5f0e3; font-weight: 600; letter-spacing: .5px; }
.cover-directions { text-align: right; font-size: 17px; line-height: 1.95; letter-spacing: 2.5px; color: #b7d2c2; text-transform: uppercase; }
.cover-version { position: absolute; right: 91px; bottom: 205px; writing-mode: vertical-rl; font-size: 13px; letter-spacing: 4px; color: rgba(245,240,227,.35); }

/* ---------- 02: meaning ---------- */
.meaning { background: #f5eee1; color: #143d33; }
.meaning .left { position: absolute; left: 80px; top: 117px; width: 860px; }
.overline { font-size: 18px; line-height: 1.3; font-weight: 600; letter-spacing: 3.4px; color: #2f8f65; text-transform: uppercase; }
.meaning h1 {
  margin: 25px 0 24px;
  font-family: 'Noto Serif SC', 'SimSun', serif;
  font-size: 58px; font-weight: 700; line-height: 1.26; letter-spacing: -.7px;
}
.meaning h1 .green { color: #2f8f65; }
.meaning .lead { width: 845px; margin: 0; font-size: 27px; line-height: 1.78; color: #3d5449; letter-spacing: .1px; }
.name-block { margin-top: 32px; width: 845px; padding: 25px 30px 23px; background: #ece1ce; border-radius: 25px; }
.name-word { font-family: Georgia, serif; font-size: 83px; line-height: 1; letter-spacing: -1.5px; color: #143d33; }
.name-word .proj { color: #238258; }
.name-legend { display: flex; gap: 36px; margin-top: 19px; padding-top: 17px; border-top: 1px solid rgba(20,61,51,.15); }
.name-legend .item { display: flex; align-items: baseline; gap: 12px; }
.name-legend .tag { font-family: Georgia, serif; font-size: 27px; color: #143d33; }
.name-legend .desc { font-size: 19px; line-height: 1.35; color: #536958; }
.etymology { margin: 15px 0 0; font-size: 19px; line-height: 1.6; color: #536958; letter-spacing: .1px; }
.etymology strong { color: #214b3e; font-weight: 600; }
.meaning .right { position: absolute; left: 1007px; top: 116px; width: 520px; display: flex; flex-direction: column; gap: 16px; }
.meaning-card { position: relative; min-height: 224px; padding: 20px 25px 21px 145px; border-radius: 25px; background: #eee3d1; }
.meaning-card .side { position: absolute; left: 27px; top: 20px; width: 100px; }
.meaning-card .no { font-family: Georgia, serif; font-size: 20px; letter-spacing: 1px; color: #8a806c; }
.meaning-card .hanzi { display: block; margin-top: 17px; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 69px; font-weight: 700; line-height: 1; color: #2f8f65; }
.meaning-card .en-label { font-size: 16px; line-height: 1; font-weight: 600; letter-spacing: 2.7px; color: #526b56; }
.meaning-card h3 { margin: 10px 0 8px; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 27px; line-height: 1.38; font-weight: 700; color: #173e32; }
.meaning-card p { margin: 0; font-size: 20px; line-height: 1.62; color: #435e4e; }
.meaning .footnote { position: absolute; left: 83px; bottom: 41px; font-size: 16px; letter-spacing: 1.6px; color: #738475; }

/* ---------- 03: language ---------- */
.slogans { background: #102e27; color: #f5f0e3; }
.slogans .top { color: #b7d2c2; }
.slogans .top .seed-dot { background: #c7f36b; }
.slogans .master { position: absolute; left: 81px; top: 119px; width: 1110px; }
.slogans .master .overline { color: #c7f36b; }
.master-en { margin-top: 25px; font-family: Georgia, serif; font-size: 91px; line-height: 1.06; letter-spacing: -2px; color: #f5f0e3; }
.master-en em { color: #c7f36b; }
.master-cn { margin-top: 21px; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 40px; line-height: 1.4; letter-spacing: 1.4px; color: #d9e8dc; }
.slogans .tone { position: absolute; left: 1183px; top: 127px; width: 335px; padding-left: 29px; border-left: 2px solid rgba(199,243,107,.55); color: #bdd9c8; }
.tone h4 { margin: 0 0 15px; font-size: 17px; line-height: 1; font-weight: 600; letter-spacing: 2.7px; color: #c7f36b; }
.tone p { margin: 0 0 14px; font-size: 22px; line-height: 1.7; color: #c8ddce; }
.tone p strong { display: block; margin-bottom: 3px; color: #f5f0e3; font-weight: 600; }
.slogan-grid { position: absolute; left: 80px; right: 80px; bottom: 53px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 17px; }
.slogan-card { display: flex; flex-direction: column; min-height: 285px; padding: 23px 23px 20px; border-radius: 24px; background: #173c31; border: 1px solid rgba(199,243,107,.12); }
.slogan-card .label { font-size: 15px; line-height: 1.4; font-weight: 600; letter-spacing: 2.1px; color: #c7f36b; }
.slogan-card .en { margin-top: 20px; font-family: Georgia, serif; font-size: 31px; line-height: 1.26; letter-spacing: -.3px; color: #f5f0e3; }
.slogan-card .cn-line { margin-top: 14px; font-family: 'Noto Serif SC', serif; font-size: 25px; line-height: 1.55; color: #d9e8dc; }
.slogan-card .usage { margin-top: auto; padding-top: 13px; border-top: 1px solid rgba(245,240,227,.14); font-size: 17px; line-height: 1.4; color: #96b6a5; }

/* ---------- 04-06: concepts ---------- */
.concept { background: var(--bg); color: var(--ink); }
.concept .top { color: var(--muted); }
.concept .top .seed-dot { background: var(--accent); }
.concept-logo { position: absolute; left: 120px; top: 82px; width: 1360px; height: 544px; display: block; }
.concept-info {
  position: absolute; left: 80px; right: 80px; top: 643px; bottom: 30px;
  padding-top: 22px; border-top: 1px solid var(--line);
  display: grid; grid-template-columns: 421px 1fr 1fr; gap: 44px;
}
.concept-id { font-family: Georgia, serif; font-size: 24px; line-height: 1; letter-spacing: .4px; color: var(--accent); }
.concept-title { display: flex; align-items: baseline; gap: 15px; margin-top: 11px; }
.concept-title h2 { margin: 0; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 41px; line-height: 1.15; font-weight: 700; letter-spacing: -.3px; }
.concept-title .en-title { font-size: 15px; line-height: 1.2; font-weight: 600; letter-spacing: 2.2px; color: var(--muted); text-transform: uppercase; }
.thesis { margin: 15px 0 0; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 26px; line-height: 1.55; font-weight: 600; color: var(--ink); text-wrap: balance; }
.type-note { margin: 10px 0 0; font-size: 16px; line-height: 1.55; color: var(--muted); }
.col-label { margin-bottom: 10px; font-size: 15px; line-height: 1.2; font-weight: 600; letter-spacing: 2.3px; color: var(--accent); text-transform: uppercase; }
.idea p { position: relative; margin: 0 0 7px; padding-left: 19px; font-size: 20px; line-height: 1.57; color: var(--ink); letter-spacing: .05px; }
.idea p::before { content: ''; position: absolute; left: 0; top: 12px; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
.fit p { margin: 0 0 8px; font-size: 20px; line-height: 1.58; color: var(--ink); letter-spacing: .05px; }
.fit p strong { font-weight: 600; color: var(--accent); }
.palette { display: flex; gap: 10px; margin-top: 10px; align-items: center; }
.palette span { display: block; width: 28px; height: 28px; border-radius: 50%; border: 1px solid var(--line); }
.palette .palette-name { width: auto; height: auto; border: 0; border-radius: 0; margin-left: 4px; font-size: 15px; letter-spacing: 1.4px; color: var(--muted); }
.c1 { --bg: #f3eddf; --ink: #143d33; --muted: #567062; --accent: #2c8664; --line: rgba(20,61,51,.18); }
.c2 { --bg: #f5eee1; --ink: #1d2d26; --muted: #6c6a5e; --accent: #b35b43; --line: rgba(29,45,38,.16); }
.c3 { --bg: #0f2420; --ink: #f5f0e3; --muted: #9abba9; --accent: #c7f36b; --line: rgba(245,240,227,.17); }

/* ---------- 07: verdict ---------- */
.verdict { background: #f5eee1; color: #143d33; }
.verdict .left { position: absolute; left: 80px; top: 111px; width: 735px; }
.verdict h1 { margin: 21px 0 17px; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 54px; line-height: 1.26; letter-spacing: -.7px; font-weight: 700; }
.verdict .sub { margin: 0; width: 710px; font-size: 23px; line-height: 1.7; color: #40594b; }
.compare { width: 735px; margin-top: 28px; border-collapse: collapse; table-layout: fixed; }
.compare th { padding: 0 10px 11px 0; text-align: left; vertical-align: bottom; font-size: 15px; line-height: 1.3; letter-spacing: 1.4px; font-weight: 600; color: #536b5a; text-transform: uppercase; border-bottom: 1px solid rgba(20,61,51,.27); }
.compare th:first-child { width: 112px; }
.compare td { padding: 10px 10px 10px 0; vertical-align: top; font-size: 15px; line-height: 1.55; color: #294b3d; border-bottom: 1px solid rgba(20,61,51,.11); }
.compare td:first-child { font-weight: 600; color: #143d33; font-size: 15px; }
.compare tr:last-child td { border-bottom: 0; }
.compare .accent { display: inline-block; margin-right: 5px; width: 7px; height: 7px; border-radius: 50%; vertical-align: 2px; }
.verdict .right { position: absolute; left: 864px; top: 113px; width: 656px; }
.recommend { padding: 27px 31px 28px; border-radius: 26px; background: #123c32; color: #f5f0e3; }
.recommend .overline { color: #c7f36b; font-size: 15px; letter-spacing: 2.4px; }
.recommend h2 { margin: 19px 0 12px; font-family: 'Noto Serif SC', 'SimSun', serif; font-size: 36px; font-weight: 700; line-height: 1.35; color: #f5f0e3; }
.recommend h2 em { color: #c7f36b; font-style: normal; }
.recommend p { margin: 0; font-size: 21px; line-height: 1.68; color: #d3e2d7; }
.recommend .others { margin-top: 17px; padding-top: 15px; border-top: 1px solid rgba(245,240,227,.17); font-size: 18px; line-height: 1.62; color: #bdd7c6; }
.recommend .others strong { color: #f5f0e3; font-weight: 600; }
.next { margin-top: 29px; padding: 0 3px; }
.next h3 { margin: 0 0 15px; font-size: 16px; line-height: 1.2; letter-spacing: 2.3px; font-weight: 600; color: #2f7c5d; }
.steps { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; row-gap: 17px; }
.step { position: relative; padding-left: 39px; font-size: 19px; line-height: 1.55; color: #365546; }
.step .n { position: absolute; left: 0; top: 1px; width: 26px; height: 26px; display: grid; place-items: center; border-radius: 50%; background: #dce8d5; color: #216a50; font-family: Georgia, serif; font-size: 17px; font-weight: 600; }
.step strong { display: block; color: #173e32; font-weight: 600; }
.verdict .fine { position: absolute; left: 84px; bottom: 32px; font-size: 15px; line-height: 1.5; letter-spacing: .4px; color: #738475; }
"""


def top(right: str, *, dark: bool = False, dot: str = "") -> str:
    dot_html = f'<span class="seed-dot" style="background:{dot}"></span>' if dot else '<span class="seed-dot"></span>'
    return f'<div class="top"><div class="brand">{dot_html}<span>Projennial</span><span class="dim">/ Brand platform</span></div><div>{right}</div></div>'


def cover() -> str:
    return f'''
<section class="page cover">
  {top("Identity concepts · 2026.12", dot="#c7f36b")}
  <div class="cover-rings"></div>
  <div class="cover-seed"></div>
  <div class="cover-version">PROJECT × PERENNIAL · 10 LETTERS</div>
  <div class="cover-main">
    <div class="eyebrow">命名与标识概念提案 · 3 directions</div>
    <div class="cover-title">Projennial</div>
    <div class="cover-rule"></div>
    <div class="cover-slogan-en">Built in a season.<br><em>Kept for years.</em></div>
    <div class="cover-slogan-cn">一阵子写出来，一年年养下去。</div>
  </div>
  <div class="cover-bottom">
    <div>
      <div class="small-label">The name, in one line</div>
      <div class="equation">Project <span class="arrow">×</span> Perennial <span class="arrow">→</span> <strong>Projennial</strong></div>
    </div>
    <div class="cover-directions">
      01 &nbsp; Annual Mark <span style="opacity:.45">/</span> 年轮印记<br>
      02 &nbsp; Rooted Letter <span style="opacity:.45">/</span> 根系字标<br>
      03 &nbsp; Branching P <span style="opacity:.45">/</span> 枝脉 P
    </div>
  </div>
</section>'''


def meaning() -> str:
    return f'''
<section class="page meaning">
  {top("Meaning / 意义的三个层次")}
  <div class="left">
    <div class="overline">The idea / 名字的深意</div>
    <h1>项目不是一次性的输出，<br>是一段<span class="green">持续生长</span>的关系。</h1>
    <p class="lead">Projennial 把两种时间放在一起：Project 是此刻要做成的事，Perennial 是往后很多年仍值得照料的事。它不是替人写完代码，而是让已经写出来的代码，在每个周期里重新变得更好。</p>
    <div class="name-block">
      <div class="name-word"><span class="proj">Proj</span>ennial</div>
      <div class="name-legend">
        <div class="item"><span class="tag">Proj(ect)</span><span class="desc">项目 · 此刻的创造</span></div>
        <div class="item"><span class="tag">(per)ennial</span><span class="desc">多年生 · 穿过年份的生命</span></div>
      </div>
    </div>
    <p class="etymology"><strong>词源：</strong>Perennial 来自拉丁语 <em>perennis</em> —— <strong>per</strong>（贯穿）+ <strong>annus</strong>（年）。Projennial 的意思是：<strong>让一个项目，穿过很多年。</strong></p>
  </div>
  <div class="right">
    <div class="meaning-card">
      <div class="side"><span class="no">01</span><span class="hanzi">根</span></div>
      <div class="en-label">ROOT / 根决定它能不能回来</div>
      <h3>项目是一段被记住的关系。</h3>
      <p>目标、决策、上下文与人的用心，是地表下看不见的根。被记住，才有下一次继续。</p>
    </div>
    <div class="meaning-card">
      <div class="side"><span class="no">02</span><span class="hanzi">轮</span></div>
      <div class="en-label">RING / 成长一年一年地累积</div>
      <h3>真正的优化，会长成年轮。</h3>
      <p>每次扫描、分析、修复与贡献，都会让质量多一层厚度。不追逐一次性的大爆发。</p>
    </div>
    <div class="meaning-card">
      <div class="side"><span class="no">03</span><span class="hanzi">回</span></div>
      <div class="en-label">RETURN / 常青是每年都能回来</div>
      <h3>允许休眠，但守住节律。</h3>
      <p>常青不是永远盛放，而是冬天过后还能重新发芽。从一个人的坚持，长成一群人的共同照料。</p>
    </div>
  </div>
  <div class="footnote">PROJENNIAL &nbsp;—&nbsp; PROJECT CARE, YEAR AFTER YEAR</div>
</section>'''


def slogan_card(label: str, en: str, cn: str, usage: str) -> str:
    return f'''<div class="slogan-card">
      <div class="label">{label}</div>
      <div class="en">{en}</div>
      <div class="cn-line">{cn}</div>
      <div class="usage">{usage}</div>
    </div>'''


def language() -> str:
    cards = "\n".join([
        slogan_card("对外承诺 · Promise", "Project care,<br>year after year.", "写出来只是开始。", "官网首屏 / 产品副标题"),
        slogan_card("Vibe Coding 对话 · Hook", "Vibe-coded.<br>Perennially kept.", "凭感觉写出来，<br>认真地养下去。", "发布传播 / 目标用户沟通"),
        slogan_card("社区共同照料 · Community", "Grown by many.<br>Kept for years.", "一个人养起来，<br>一群人养下去。", "开源计划 / 贡献者招募"),
        slogan_card("品牌信条 · Belief", "The care after<br>the code.", "发布之后，<br>才是长期的开始。", "品牌宣言 / 页面收尾"),
    ])
    return f'''
<section class="page slogans">
  {top("Language / 语言系统", dot="#c7f36b")}
  <div class="master">
    <div class="overline">Master brand line / 主品牌标语</div>
    <div class="master-en">Built in a season.<br><em>Kept for years.</em></div>
    <div class="master-cn">一阵子写出来，一年年养下去。</div>
  </div>
  <div class="tone">
    <h4>Tone of voice / 语调</h4>
    <p><strong>克制、温暖、有根。</strong>讲照料与节律，不喊“自动搞定”“永不停歇”。</p>
    <p><strong>把生长留给证据。</strong>少一点植物双关，多一点被看见的时间与积累。</p>
  </div>
  <div class="slogan-grid">
    {cards}
  </div>
</section>'''


def concept_page(num: str, css_class: str, title: str, en_title: str, thesis: str, idea: list[str],
                 fit: str, watch: str, type_note: str, palette: list[str], aria: str) -> str:
    bullets = "\n".join(f'<p>{line}</p>' for line in idea)
    swatches = "".join(f'<span style="background:{color}"></span>' for color in palette)
    return f'''
<section class="page concept {css_class}">
  {top(f"Identity direction {num} / 03", dot="var(--accent)")}
  <img class="concept-logo" src="concepts/{aria}.svg" alt="{title} logo concept">
  <div class="concept-info">
    <div>
      <div class="concept-id">{num}</div>
      <div class="concept-title"><h2>{title}</h2><div class="en-title">{en_title}</div></div>
      <div class="thesis">{thesis}</div>
      <div class="type-note">{type_note}</div>
    </div>
    <div class="idea">
      <div class="col-label">Design translation / 设计转译</div>
      {bullets}
    </div>
    <div class="fit">
      <div class="col-label">Fit &amp; watch-outs / 适用与留意</div>
      <p><strong>适合</strong>&nbsp; {fit}</p>
      <p><strong>留意</strong>&nbsp; {watch}</p>
      <div class="palette">{swatches}<span class="palette-name">PALETTE</span></div>
    </div>
  </div>
</section>'''


def concepts() -> str:
    return "\n".join([
        concept_page(
            "01", "c1", "年轮印记", "The Annual Mark", "把时间，变成看得见的成长。",
            [
                "以树桩年轮为原型重构小写 p：树干是项目主干，环形年轮是逐年的迭代。",
                "米白、苔绿与赭金由外向内沉淀，中心一颗“种子”＝每次 commit / idea。",
                "Georgia 衬线字标与克制的高级纸感，传达可信、从容、长期主义。",
            ],
            "主品牌 / 强调专业信任与长期价值。",
            "同心圆是常见母题，注册前需做近似检索；整体略偏成熟，社区活力最弱。",
            "Georgia Regular · 标签：Segoe UI Semibold",
            ["#123C32", "#F3EDDF", "#A9C685", "#E2AE58", "#F4ECD8"],
            "01-the-annual-mark",
        ),
        concept_page(
            "02", "c2", "根系字标", "The Rooted Letter", "真正的维护，<br>多数发生在看不见的地方。",
            [
                "字标即商标：唯一的下伸字母 j 向下长成根系，j 的点是一颗珊瑚色种子。",
                "根系＝扫描、上下文、决策与贡献的网络；地表之上是代码，地下是不显眼的长期照料。",
                "陶土橘图标 + 燕麦纸底 + 人文主义 Gill Sans，让工具拥有人的温度。",
            ],
            "主品牌 / 最重情感、独特性与社区叙事。",
            "细根在小尺寸会消失，用粗根图标做 favicon；字体最终需定制绘制或取得商用授权。",
            "Gill Sans MT（定制）· 标签：Segoe UI Semibold",
            ["#F5EEE1", "#1D2D26", "#D96F52", "#2F8F65", "#DF7152"],
            "02-the-rooted-letter",
        ),
        concept_page(
            "03", "c3", "枝脉 P", "The Branching P", "每一次贡献，都会长出一条新枝。",
            [
                "字母 P 由主干与回环枝线构成：节点是 commit / milestone，也像 Git 里的 branch。",
                "旁逸的新枝长成叶片；Proj 用新芽绿、ennial 用米白，把构词逻辑直接写进字标。",
                "午夜绿 + 荧光新芽 + 珊瑚节点，不靠 AI 紫渐变，也能有开发者产品的能量。",
            ],
            "开发者优先 / 开源社区线 / 深色界面与周边。",
            "branch / node / leaf 在开发者品牌中较拥挤，需要近似检索；偏工具感，不如 02 温暖。",
            "Bahnschrift SemiBold（定制）· 标签：Segoe UI Semibold",
            ["#0F2420", "#F5F0E3", "#C7F36B", "#49D8B3", "#FF8B66"],
            "03-the-branching-p",
        ),
    ])


def verdict() -> str:
    return f'''
<section class="page verdict">
  {top("Recommendation / 选择建议")}
  <div class="left">
    <div class="overline">Three directions, one clear first choice</div>
    <h1>三选一，也可以分主次。</h1>
    <p class="sub">三个方向共享同一种气质：<strong>把项目当作有生命、有时间的东西。</strong>差别在于，你希望用户先感受到“可信”、“温暖”，还是“开发者原生”。</p>
    <table class="compare">
      <thead><tr><th></th><th><span class="accent" style="background:#2c8664"></span>01 年轮印记</th><th><span class="accent" style="background:#b35b43"></span>02 根系字标</th><th><span class="accent" style="background:#79a63e"></span>03 枝脉 P</th></tr></thead>
      <tbody>
        <tr><td>第一印象</td><td>沉稳、高级、可信</td><td>温暖、人文、有故事</td><td>技术、开放、有冲劲</td></tr>
        <tr><td>最强资产</td><td>年轮 p 图形</td><td>根须 j 字标本身</td><td>枝脉 P + Git 节点</td></tr>
        <tr><td>最适合</td><td>主品牌：专业信任</td><td>主品牌：社区与情感</td><td>开发者线 / 社区子品牌</td></tr>
        <tr><td>主要风险</td><td>同心圆较常见，略保守</td><td>细根缩小难辨，字体需定制</td><td>开发符号拥挤，温度偏弱</td></tr>
        <tr><td>记忆点</td><td>“时间长成 p”</td><td>“根扎在字里”</td><td>“每个节点都发芽”</td></tr>
      </tbody>
    </table>
  </div>
  <div class="right">
    <div class="recommend">
      <div class="overline">My first choice / 我的首选</div>
      <h2><em>02 根系字标</em><br>把名字本身，变成商标。</h2>
      <p>它最准确地说出了 Projennial 的立场：让项目常青的，是那些不显眼却持续发生的照料，也是像根系一样彼此连接的贡献者。细根、种子与一个被重新发明的字母，属于你，也属于每一个回来照料项目的人。</p>
      <div class="others"><strong>01 年轮印记</strong> 是最稳妥的高端正选；<strong>03 枝脉 P</strong> 最开发者原生，适合作为社区与开源生态的子品牌延展。</div>
    </div>
    <div class="next">
      <h3>NEXT STEPS / 下一步</h3>
      <div class="steps">
        <div class="step"><span class="n">1</span><strong>选定一个方向</strong>不混用符号；用同一套色温与语气延展。</div>
        <div class="step"><span class="n">2</span><strong>做正式近似检索</strong>文字商标 + 图形商标分别查；软件相关类别优先。</div>
        <div class="step"><span class="n">3</span><strong>精修最终字标</strong>手绘或取得授权；验证 16 / 24 / 32 / 64 px 与单色版本。</div>
        <div class="step"><span class="n">4</span><strong>建立基础品牌包</strong>图标、favicon、OG 图、README 徽章与社区模板。</div>
      </div>
    </div>
  </div>
  <div class="fine">概念探索稿，不构成商标近似检索或法律意见。正式采用前需核查商标、字体授权、域名与包名可用性。 &nbsp;·&nbsp; PROJENNIAL / 2026.12</div>
</section>'''


def main() -> None:
    html = "\n".join([
        '<!doctype html>',
        '<html lang="zh-CN">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=1600">',
        '<title>Projennial — Brand Platform &amp; Identity Concepts</title>',
        f'<style>{CSS}</style>',
        '</head>',
        '<body>',
        cover(),
        meaning(),
        language(),
        concepts(),
        verdict(),
        '</body>',
        '</html>',
        '',
    ])
    out = ROOT / "proposal.html"
    out.write_text(html, encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
