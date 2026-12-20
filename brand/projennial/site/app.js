/* Projennial · 年轮 — a small, dependency-free interactive brand reader. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const easeOut = 'cubic-bezier(.22,.61,.36,1)';

  /* ── scroll progress + header state ─────────────────────────── */
  const header = $('#siteHeader');
  const progress = $('#scrollProgress');
  let scrollTicking = false;

  function updateScrollState() {
    const root = document.documentElement;
    const max = Math.max(1, root.scrollHeight - window.innerHeight);
    const ratio = Math.max(0, Math.min(1, window.scrollY / max));
    if (progress) progress.style.width = `${(ratio * 100).toFixed(2)}%`;
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 24);
    scrollTicking = false;
  }

  window.addEventListener('scroll', () => {
    if (!scrollTicking) {
      scrollTicking = true;
      window.requestAnimationFrame(updateScrollState);
    }
  }, { passive: true });
  window.addEventListener('resize', updateScrollState);
  updateScrollState();

  /* ── reveal-on-scroll ───────────────────────────────────────── */
  const revealElements = $$('.reveal');
  if ('IntersectionObserver' in window && !reduceMotion.matches) {
    const revealObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
    revealElements.forEach((element) => revealObserver.observe(element));
  } else {
    revealElements.forEach((element) => element.classList.add('is-visible'));
  }
  if (reduceMotion.addEventListener) {
    reduceMotion.addEventListener('change', (event) => {
      if (event.matches) revealElements.forEach((element) => element.classList.add('is-visible'));
    });
  }

  /* ── current section in the nav ─────────────────────────────── */
  const navLinks = $$('.site-nav a');
  const observedSections = $$('main section[id]');
  let navTicking = false;

  function updateActiveNav() {
    const probe = window.scrollY + window.innerHeight * 0.36;
    let currentId = '';
    observedSections.forEach((section) => {
      if (section.offsetTop <= probe) currentId = section.id;
    });
    navLinks.forEach((link) => {
      link.classList.toggle('is-current', link.getAttribute('href') === `#${currentId}`);
    });
    navTicking = false;
  }

  window.addEventListener('scroll', () => {
    if (!navTicking) {
      navTicking = true;
      window.requestAnimationFrame(updateActiveNav);
    }
  }, { passive: true });
  window.addEventListener('resize', updateActiveNav);
  updateActiveNav();

  /* small helper: arrow-key movement inside a group of toggle buttons */
  function wireArrowKeys(group, buttons, activate) {
    if (!group || !buttons.length) return;
    group.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const direction = (event.key === 'ArrowRight' || event.key === 'ArrowDown') ? 1 : -1;
      const currentIndex = Math.max(0, buttons.findIndex((button) => button.getAttribute('aria-pressed') === 'true'));
      const nextIndex = (currentIndex + direction + buttons.length) % buttons.length;
      buttons[nextIndex].focus();
      activate(buttons[nextIndex]);
      event.preventDefault();
    });
  }

  /* ── 1 / project timeline: day 1 → day 90 → year 1 ─────────── */
  const timeline = $('[data-timeline]');
  if (timeline) {
    const timelineData = {
      day1: {
        stamp: 'DAY 01', state: '一切刚刚开始',
        title: '一个下午，三个新项目。',
        body: '想法变成了能运行的东西。很兴奋，也很容易相信：最难的部分已经过去了。',
        tags: ['能运行', '看起来完成了', '准备发布'],
      },
      day90: {
        stamp: 'DAY 90', state: '开始变重',
        title: '还能跑，但已经不太敢动。',
        body: '忘了当时为什么这样写；上次改到哪，只能翻聊天记录。一个小 bug，牵出一串不确定。',
        tags: ['这个依赖为什么锁着？', '上次那个 bug 修了吗？', '下一步是什么？'],
      },
      year1: {
        stamp: 'YEAR 01', state: '要么被照料，要么被放下',
        title: '它没有坏掉，只是慢慢没人敢碰。',
        body: '不是缺一个更聪明的模型，而是缺持续的记住、判断、行动和接力。',
        tags: ['上下文散了', '维护断了', '想帮忙的人进不来'],
      },
    };
    const tabs = $$('.time-tab', timeline);
    const panel = $('#timePanel', timeline);
    const stamp = $('#timeStamp', timeline);
    const state = $('#timeState', timeline);
    const title = $('#timeTitle', timeline);
    const body = $('#timeBody', timeline);
    const tags = $('#timeTags', timeline);
    let activeTime = '';

    function setTime(key, animate = true) {
      const data = timelineData[key];
      if (!data || key === activeTime) return;
      activeTime = key;
      tabs.forEach((tab) => {
        const active = tab.dataset.time === key;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      stamp.textContent = data.stamp;
      state.textContent = data.state;
      title.textContent = data.title;
      body.textContent = data.body;
      tags.replaceChildren(...data.tags.map((text) => {
        const tag = document.createElement('span');
        tag.className = 'time-tag';
        tag.textContent = text;
        return tag;
      }));
      if (animate && !reduceMotion.matches && panel.animate) {
        panel.animate([
          { opacity: 0.2, transform: 'translateY(8px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 300, easing: easeOut });
      }
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => setTime(tab.dataset.time)));
    wireArrowKeys($('.time-tabs', timeline), tabs, (button) => setTime(button.dataset.time));
    activeTime = '';
    setTime('day1', false);
  }

  /* ── 2 / the annual rings: four stages, slider + buttons ─────── */
  const rings = $('[data-rings]');
  if (rings) {
    const stageLabels = ['起点 · 种下', '第 1 圈 · 看见', '第 2 圈 · 照料', '第 3 圈 · 接力'];
    const range = $('#ringRange', rings);
    const readout = $('#rangeReadout', rings);
    const steps = $$('.ring-step', rings);
    const panels = $$('.stage-panel', rings);
    const ringParts = $$('[data-reveal-ring]', rings);
    const announcement = $('#ringAnnouncement', rings);
    let currentStage = -1;

    function setRingStage(value, announce = true) {
      const stage = Math.max(0, Math.min(3, Number(value)));
      if (!Number.isFinite(stage) || stage === currentStage) return;
      currentStage = stage;
      range.value = String(stage);
      range.style.setProperty('--range-progress', `${(stage / 3) * 100}%`);
      range.setAttribute('aria-valuetext', stageLabels[stage]);
      readout.textContent = stageLabels[stage];
      steps.forEach((step) => {
        const active = Number(step.dataset.ringStep) === stage;
        step.classList.toggle('is-active', active);
        step.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      panels.forEach((panel) => {
        panel.hidden = Number(panel.dataset.stage) !== stage;
      });
      ringParts.forEach((part) => {
        part.classList.toggle('is-on', stage >= Number(part.dataset.revealRing));
      });
      if (announce) announcement.textContent = `第 ${stage + 1} 层，${stageLabels[stage]}`;
    }

    range.addEventListener('input', () => setRingStage(range.value));
    steps.forEach((step) => step.addEventListener('click', () => setRingStage(step.dataset.ringStep)));
    setRingStage(0, false);
  }

  /* ── 3 / capture demo: a sentence → structured next step ─────── */
  const capture = $('[data-capture]');
  if (capture) {
    const sampleData = {
      bug: {
        quote: '“登录有时候会卡住，但我不确定为什么。”',
        kind: 'bug', type: 'BUG · 待排查',
        title: '排查登录偶发卡顿',
        acceptance: '能稳定复现卡顿；定位到具体原因；修复后连续登录测试通过。',
        next: '生成排查提示词 → 交给你惯用的 AI → 结果记回任务',
      },
      feature: {
        quote: '“想给项目加一个 PDF 导出功能。”',
        kind: 'feature', type: 'TODO · 需求',
        title: '为项目增加 PDF 导出',
        acceptance: '可选定导出范围；版式与页面保持一致；导出失败时有明确提示。',
        next: '进入目标队列 → 评估优先级与复杂度 → 确认后转成任务',
      },
      research: {
        quote: '“这个模块越来越乱了，以后还改得动吗？”',
        kind: 'research', type: 'ARCH · 调研',
        title: '梳理核心模块的边界与依赖',
        acceptance: '画出模块关系图；列出高耦合点；给出可分步实施的重构建议。',
        next: '生成架构分析提示词 → 形成改进路线 → 纳入目标队列',
      },
    };
    const buttons = $$('.sample-btn', capture);
    const quote = $('#captureQuote', capture);
    const result = $('#captureResult', capture);
    const type = $('#captureType', capture);
    const title = $('#captureTitle', capture);
    const acceptance = $('#captureAcceptance', capture);
    const next = $('#captureNext', capture);
    let activeSample = '';
    let pendingTimer = null;
    let sequence = 0;
    let canAnimate = false;

    function applySample(key) {
      const data = sampleData[key];
      quote.textContent = data.quote;
      result.dataset.kind = data.kind;
      type.textContent = data.type;
      title.textContent = data.title;
      acceptance.textContent = data.acceptance;
      next.textContent = data.next;
      result.setAttribute('aria-busy', 'false');
      capture.classList.remove('is-processing');
    }

    function setSample(key, animate = canAnimate) {
      if (!sampleData[key]) return;
      activeSample = key;
      buttons.forEach((button) => {
        const active = button.dataset.sample === key;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      quote.textContent = sampleData[key].quote;
      const token = ++sequence;
      window.clearTimeout(pendingTimer);
      if (!animate || reduceMotion.matches) {
        applySample(key);
        return;
      }
      capture.classList.add('is-processing');
      result.setAttribute('aria-busy', 'true');
      pendingTimer = window.setTimeout(() => {
        if (token === sequence) applySample(key);
      }, 640);
    }

    buttons.forEach((button) => button.addEventListener('click', () => setSample(button.dataset.sample)));
    activeSample = '';
    setSample('bug', false);
    canAnimate = true;
  }

  /* ── 4 / today ↔ tomorrow community mode ────────────────────── */
  const future = $('#future');
  if (future) {
    const tabs = $$('.future-tab', future);
    const panels = $$('[data-future-panel]', future);

    function setFuture(key) {
      tabs.forEach((tab) => {
        const active = tab.dataset.future === key;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      panels.forEach((panel) => {
        const active = panel.dataset.futurePanel === key;
        panel.hidden = !active;
        if (active) panel.classList.add('is-visible');
      });
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => setFuture(tab.dataset.future)));
    wireArrowKeys($('.future-switch', future), tabs, (button) => setFuture(button.dataset.future));
  }

  /* ── 5 / bilingual lockup gallery ───────────────────────────── */
  const gallery = $('[data-gallery]');
  if (gallery) {
    const galleryData = {
      zh: {
        src: 'assets/lockup-zh.jpg',
        caption: '年轮 · 一瞬间写出来，一年年养下去。',
        alt: '中文品牌组合：年轮，搭配品牌口号「一瞬间写出来，一年年养下去。」',
      },
      en: {
        src: 'assets/lockup-en.jpg',
        caption: 'Projennial · Built in a flash. Kept for years.',
        alt: 'English brand lockup: Projennial, with the tagline “Built in a flash. Kept for years.”',
      },
    };
    const tabs = $$('.gallery-tab', gallery);
    const image = $('#galleryImage', gallery);
    const caption = $('#galleryCaption', gallery);
    const preload = (src) => { const img = new Image(); img.src = src; };
    Object.values(galleryData).forEach((data) => preload(data.src));
    let activeLang = 'zh';

    function setGallery(lang, animate = true) {
      const data = galleryData[lang];
      if (!data || lang === activeLang) return;
      activeLang = lang;
      tabs.forEach((tab) => {
        const active = tab.dataset.lang === lang;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      image.src = data.src;
      image.alt = data.alt;
      caption.textContent = data.caption;
      if (animate && !reduceMotion.matches && image.animate) {
        image.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 330, easing: 'ease-out' });
      }
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => setGallery(tab.dataset.lang)));
    wireArrowKeys($('.gallery-tabs', gallery), tabs, (button) => setGallery(button.dataset.lang));
  }
})();
