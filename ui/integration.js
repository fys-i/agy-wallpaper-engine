// Detect the app by stable desktop test IDs. Do not inspect messages, manifests or account data.
function integrate({signal, refresh, enabled, openPanel, demo}) {
  const test = id => '[data-testid="'+id+'"]';
  const query = (ids,scope=document)=>scope.querySelector(ids.map(test).join(','));
  const dialogSelector = '[data-testid="settings-dialog"],[data-testid="settings-modal"],[data-testid="settings-page"],dialog[open],[role="dialog"],[aria-modal="true"]';
  const menuSelector = '[data-testid="settings-sidebar"],[data-testid="settings-nav"],[data-testid="settings-navigation"],[aria-label="Settings navigation"],[aria-label="设置导航"]';
  const anchors = '[data-testid="home-screen"],[data-testid="home-view"],[data-testid="chat-pane"],[data-testid="conversation-view"],[data-testid="agent-input-box"]';
  const railSelector = '[data-testid="sidebar"],[data-testid="sidebar-navigation-items"],[data-testid="conversation-list-sidebar"],[data-testid="settings-button"]';
  const titleSelector = '[data-testid="title-menu-bar"],[data-testid="legacy-window-controls-reserve"],[data-testid="window-controls-reserve"],[data-testid="custom-window-controls"]';
  const accountSelector = '[data-testid="settings-nav-item-Account" i],[data-testid="settings-account"],[data-testid="settings-account-button"],[data-testid="settings-user-profile"],[data-testid="settings-account-menu"]';
  const feedbackSelector = '[data-testid^="settings-"][data-testid*="feedback" i],[data-testid="feedback-button"],[data-testid="send-feedback"]';
  const navLabel = /^(?:Account|General|Appearance|Agent|Models?|Keyboard Shortcuts|Shortcuts|Editor|Notifications|Privacy|Profile|Permissions|Preferences|Browser|Advanced|System|账号|账户|外观|通用|常规|快捷键|键盘快捷键|通知|配置文件|权限|浏览器|代理|智能体|偏好设置|系统|模型)$/i;
  const labels = 'button,[role="tab"],[role="menuitem"],[role="button"],[role="option"],a,[data-testid^="settings-tab-"],[data-testid^="settings-nav-"]';
  const night = matchMedia('(prefers-color-scheme: dark)');
  let last = new Map(), nav, root, entry, closePanel, surface, lastAnchor, lastSidebar, requested=0;
  let lastMenu, lastReserve, lastControls, railList, lastRailHost;
  let menuGroup, defaultAfter, placePending=false;
  let raf = 0, retry = 0, deferred = 0, fallbackMenu, nativeRoot, peekRestore;
  const now = () => performance.now();

  function light() {
    const el = document.documentElement;
    const mode = [el.dataset.theme,document.body.dataset.theme,document.body.dataset.agyTheme,
      el.classList.contains('dark')?'dark':el.classList.contains('light')?'light':''].join(' ');
    if (/\bdark\b/i.test(mode)) return false;
    if (/\blight\b/i.test(mode)) return true;
    const color = getComputedStyle(document.body).color.match(/\d+(\.\d+)?/g);
    return color?.length>=3 ? Number(color[0])*.21 + Number(color[1])*.72 + Number(color[2])*.07 < 140 : !night.matches;
  }
  function appSidebar() {
    // On Windows the full-height rail is a div.bg-sidebar. Its navigation
    // items occupy just the upper section. Leave the actual buttons alone.
    const explicit=query(['sidebar']);
    if (explicit) return explicit;
    const group=query(['sidebar-navigation-items']) || query(['conversation-list-sidebar']);
    const settings=query(['settings-button']);
    const anchor=group || settings;
    if (!anchor || anchor.closest(dialogSelector+',[data-agy-ext-root]')) return null;
    const bar=anchor.closest('.bg-sidebar,aside,[role="navigation"][aria-label="Sidebar"]');
    if (bar) return bar;
    // Accommodate unlabelled shells with a separate Settings footer.
    if (group && settings) {
      for(let p=group.parentElement;p && p!==document.body;p=p.parentElement) {
        if (p.matches('[data-testid="sidebar-split"],.agy-shell') || p.contains(lastAnchor)) break;
        if (p.contains(settings)) return p;
      }
    }
    return group?.closest('nav');
  }
  function markTitle(set) {
    const menu=lastMenu, reserve=lastReserve;
    // 2.43's inset shell has a separate controls reserve even when no menu
    // is present. The actual buttons are a portal outside the shell.
    set(lastControls,'clear');
    set(reserve,'clear');
    // The native menu sits in an opaque parent. A second opaque spacer
    // under the fixed window controls belongs to the same thin header.
    if (!menu || menu.closest(dialogSelector+',[data-agy-ext-root]')) return;
    const parent=menu.parentElement;
    const row=reserve?.parentElement?.contains(menu) ? reserve.parentElement :
      menu.closest('[data-testid="title-bar"],[data-testid="window-titlebar"]') || parent;
    if (!row || row.matches('.agy-shell,#root,body,html') || row.contains(lastAnchor) || row.contains(lastSidebar)) {
      set(menu,'titlebar');
      return;
    }
    for (let n=menu;n && n!==row;n=n.parentElement) set(n,'clear');
    set(row,'titlebar');
  }
  // Only the sticky section label needs a backing when rows slide behind
  // it. Depending on the build, the scroller can be a parent of the list.
  function markScroll(event){
    if(!railList)return;
    const source=event?.target || railList;
    if(source!==railList && !source.contains(railList) && !source.querySelector('[data-testid="section-header"]'))return;
    railList.toggleAttribute('data-awe-scrolled',source.scrollTop>1);
  }
  function watchRail(list){
    if(railList===list)return;
    if(railList){
      lastRailHost?.removeEventListener('scroll',markScroll,true);
      railList.removeAttribute('data-awe-scrolled');
    }
    railList=list;
    lastRailHost=list ? lastSidebar || list : null;
    if(list)lastRailHost.addEventListener('scroll',markScroll,{passive:true,capture:true,signal});
    markScroll();
  }
  const blocked=()=>/^\/(login|auth|signin|welcome|onboarding|oauth)(?:\/|$)/i.test(location.pathname);
  function betweenViews(){
    return !lastAnchor && !blocked() && !document.querySelector('[data-agy-management-page]');
  }
  function markViews() {
    const home=query(['home-screen','home-view','new-conversation-header','new-chat-header']);
    const chat=query(['conversation-view']);
    const pane=query(['chat-pane']);
    const composer = document.querySelector('.surface-composer-card') ||
      query(['agent-input-box'])?.closest('[data-testid="composer"],form');
    const primary = home || chat || pane || composer || query(['agent-input-box']);
    lastAnchor = primary;
    const bar = lastSidebar = appSidebar();
    lastMenu = query(['title-menu-bar']);
    lastReserve = query(['legacy-window-controls-reserve','window-controls-reserve']);
    lastControls = query(['custom-window-controls']);
    const valid = !!primary && !primary.closest('[data-agy-management-page],'+dialogSelector) &&
      !blocked();
    const next = new Map();
    const set = (node,key) => { if (node && node !== document.body && node !== document.documentElement) next.set(node,key); };
    const isLight=light();
    if (enabled() && valid) {
      const mode=isLight?'light':'dark';
      if (document.body.dataset.aweMode!==mode) document.body.dataset.aweMode=mode;
      for (const node of [primary,composer,bar,chat,pane,home]) {
        for (let n=node;n && n!==document.body && n!==document.documentElement;n=n.parentElement) {
          if (n.matches('dialog,[role="dialog"],[data-agy-ext-root],[data-agy-management-page]')) break;
          set(n,'clear');
        }
      }
      if (!home) set(pane || chat,'chat');
      set(bar,'sidebar');set(composer,'composer');
      markTitle(set);
      for (const b of document.querySelectorAll('[data-testid="overview-panel"],[data-testid="overview-panel-host-overlay"]'))
        set(b,'glass');
    } else delete document.body.dataset.aweMode;
    watchRail(bar && next.has(bar) ? query(['conversation-list-sidebar'],bar) : null);
    for (const n of last.keys()) if (!next.has(n)) n.removeAttribute('data-awe-surface');
    for (const [n,v] of next) if (n.dataset.aweSurface!==v) n.dataset.aweSurface=v;
    last=next;
    entry?.toggleAttribute('data-light', isLight);
    surface?.toggleAttribute('data-light', isLight);
    return valid;
  }

  function findRoot(side) {
    const enclosing=side.closest(dialogSelector);
    if (enclosing) return enclosing;
    const w=side.getBoundingClientRect().width;
    for (let n=side.parentElement; n && n!==document.body; n=n.parentElement) {
      if (n.clientWidth>w+290 && n.clientHeight>=280) return n;
    }
    return null;
  }
  function locate() {
    const named = document.querySelector(menuSelector);
    if (named && named.clientHeight>0 && findRoot(named)) return {side:named,box:findRoot(named)};
    const boxes=Array.from(document.querySelectorAll(dialogSelector)).reverse();
    // Some desktop builds use a fixed settings view without dialog semantics.
    // Look only inside its own navigation or overlay, and only on a settings action.
    const opening = requested && now()-requested<2500;
    const extraRoots = '[data-testid="settings-view"],[data-testid="settings-container"],[data-testid="app-settings"],[data-slot="dialog-content"]';
    if (!boxes.length || opening) {
      const selectors = opening ? extraRoots+', .fixed.inset-0, [class*="settings-panel" i], [class*="settings-dialog" i]' : extraRoots;
      for (const n of document.querySelectorAll(selectors)) {
        if (n.clientHeight>=240 && !n.contains(lastAnchor) && !boxes.includes(n) &&
            !n.closest('[data-testid="agent-response"],[data-agy-ext-root]')) boxes.push(n);
      }
      if (opening) for (const input of document.querySelectorAll('[data-testid*="settings-search"],input[placeholder*="settings" i],input[placeholder*="设置"]')) {
        if (input.closest('[data-agy-ext-root],[data-agy-management-page]')) continue;
        const pane=findRoot(input);
        if (pane && !pane.contains(lastAnchor) && !boxes.includes(pane)) boxes.push(pane);
      }
    }
    for (const box of boxes) {
      if (box.clientHeight < 240 || box.closest('[data-agy-management-page],[data-agy-ext-root]')) continue;
      const known = b=>b.textContent.length<48 && navLabel.test(b.textContent.trim()) &&
        b.clientWidth>0 && b.clientWidth<400 && !b.closest('[data-agy-ext-root],[data-testid="agent-response"]');
      let matches=Array.from(box.querySelectorAll(labels)).filter(known);
      if (matches.length<2 && (opening || /settings/i.test(box.dataset.testid || ''))) {
        matches=Array.from(box.querySelectorAll('[tabindex],.cursor-pointer')).filter(known);
      }
      if (matches.length<2 || new Set(matches.map(n=>n.textContent.trim())).size<2) continue;
      let side = matches[0].parentElement;
      while (side && side!==box && !matches.slice(1).some(b=>side.contains(b))) side=side.parentElement;
      if (!side || side===box || side.clientWidth>Math.max(390,box.clientWidth*.55)) continue;
      return {side,box:findRoot(side) || box,after:matches.find(b=>/^(?:Appearance|外观)$/.test(b.textContent.trim()))};
    }
    return null;
  }

  function peek(hide) {
    if (peekRestore) {peekRestore();peekRestore=null;}
    if (!hide || !root) return;
    const nodes = [root, ...document.querySelectorAll('[data-slot="dialog-overlay"],[data-radix-dialog-overlay],[data-testid="settings-backdrop"]')];
    const parent = root.parentElement;
    if (parent && parent!==document.body && !parent.contains(lastAnchor) && getComputedStyle(parent).position==='fixed') nodes.push(parent);
    for (const el of nodes) el.setAttribute('data-agy-we-veiled','');
    peekRestore=()=>{for(const el of nodes) el.removeAttribute('data-agy-we-veiled');};
  }
  function dismiss() {
    peek(false);
    closePanel?.(); closePanel = null;
    surface?.remove(); surface=null;
    entry?.setAttribute('aria-pressed','false');
  }
  function clearNavigation() {
    requested=0; clearTimeout(retry);dismiss();
    menuGroup?.remove();entry?.remove();
    fallbackMenu?.remove();
    menuGroup=defaultAfter=null;placePending=false;
    root=entry=nav=fallbackMenu=nativeRoot=null;
  }

  function showPanel() {
    if (surface?.isConnected) return;
    dismiss();
    let separate = !nativeRoot;
    if (separate) {
      fallbackMenu?.remove();
      root=element('dialog','awe-detached');
      root.setAttribute('data-agy-ext-root','');
      root.style.cssText='width:min(790px,95vw);height:min(750px,92dvh);margin:auto;padding:0;border:none;border-radius:20px;overflow:hidden;background:transparent;color:inherit';
      document.body.append(root);
      root.addEventListener('close',()=>{const n=root;clearNavigation();n?.remove();},{once:true});
      root.showModal();
    }
    entry?.setAttribute('aria-pressed','true');
    const host=surface=element('div');
    host.dataset.agyExtRoot=''; host.dataset.agyWePanel='';
    host.toggleAttribute('data-light',light());
    let anchor = separate ? null : query(['settings-content','settings-main','settings-panel','settings-main-scroller'],root);
    if (anchor?.contains(nav)) anchor=null;
    const savedPosition = root.style.position;
    const changedPosition = getComputedStyle(root).position==='static';
    if (changedPosition) root.style.position='relative';
    const previousInert = anchor?.inert;
    if (anchor) anchor.inert=true;
    const position = ()=>{
      if (surface!==host || !root?.isConnected) return;
      const rect=root.getBoundingClientRect();
      const side=nav?.getBoundingClientRect();
      const ar=anchor?.getBoundingClientRect();
      const safeLeft = root.clientWidth<620 || separate ? 0 : Math.max(0,Math.round((ar?.left || side?.right || rect.left)-rect.left)-root.clientLeft);
      Object.assign(host.style, {position:'absolute',inset:'0 0 0 '+safeLeft+'px',overflow:'hidden',
        display:'block',zIndex:'40',isolation:'isolate',pointerEvents:'auto'});
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(root);
    if (nav && !separate) observer.observe(nav);
    root.append(host);

    const unmount = openPanel(host, {
      peek,
      inline: !separate,
      close:()=>{
        if (separate) root?.close();
        else if (demo) demo.closeSettings();
        else {dismiss();entry?.focus();}
      }
    });
    const box=root;
    host.shadowRoot?.querySelector('.toolbar .toggle')?.focus({preventScroll:true});
    closePanel=()=>{
      observer.disconnect(); unmount?.();
      if (changedPosition) box.style.position=savedPosition;
      if (anchor) anchor.inert=previousInert;
    };
  }
  function placeEntry() {
    placePending=false;
    if (!menuGroup || !nav?.isConnected) return;
    // Keep the account block (avatar, name and its native divider) intact.
    // No text or attributes from the user's profile are needed to locate it.
    const account=nav.querySelector(accountSelector);
    let feedback=nav.querySelector(feedbackSelector);
    if (!feedback && !account) {
      feedback=Array.from(nav.querySelectorAll(labels)).find(el=>
        !el.closest('[data-agy-ext-root]') && !el.querySelector('img,[data-avatar]') &&
        /^(提供反馈|发送反馈|提供意見回饋|提供意見反映|(?:provide |send |give )?feedback)$/i.test(el.textContent.trim()));
    }
    let parent=nav, before=null;
    if (account) {
      let footer=account;
      // The desktop build puts Account in a separate border-t footer, while
      // some layouts share the footer with Feedback or wrap the entire rail.
      for (let up=account.parentElement;up && up!==nav;up=up.parentElement) {
        if ((feedback && up.contains(feedback)) ||
            Array.from(up.querySelectorAll('[data-testid="settings-search-input"],[data-testid^="settings-nav-item-"],[data-page]'))
              .some(n=>!account.contains(n))) break;
        footer=up;
        if (footer.classList.contains('border-t') || footer.matches('footer,[data-testid="settings-footer"]')) break;
      }
      parent=footer.parentElement;
      before=footer;
    } else if (feedback) {
      // Without an account, keep Feedback as the last native item.
      let branch=feedback;
      while (branch.parentElement && branch.parentElement!==nav) branch=branch.parentElement;
      before=branch.nextElementSibling;
    } else if (defaultAfter?.parentElement===nav) {
      before=defaultAfter.nextElementSibling;
    }
    if (before===menuGroup) before=menuGroup.nextElementSibling;
    if (entry.parentElement!==menuGroup) menuGroup.append(entry);
    if (menuGroup.parentElement!==parent || menuGroup.nextElementSibling!==before)
      parent.insertBefore(menuGroup,before);
    const upper=menuGroup.previousElementSibling;
    const lower=menuGroup.nextElementSibling;
    const isLine=n=>n?.matches('hr,[role="separator"]');
    // At 125% Windows scaling a one-pixel divider can measure 0.8 CSS pixels.
    const edge=(n,prop)=>!!n && (isLine(n) || parseFloat(getComputedStyle(n)[prop])>0);
    menuGroup.toggleAttribute('data-top-line',!edge(upper,'borderBottomWidth'));
    menuGroup.toggleAttribute('data-bottom-line',!!lower && !edge(lower,'borderTopWidth'));
  }
  function bind({side,box,after}) {
    requested=0; clearTimeout(retry);
    if (nav===side && entry?.isConnected) return;
    clearNavigation();
    nav=side; root=nativeRoot=box;
    const btn=entry=action('agy-wallpaper-engine','','image',e=>{
      e.stopPropagation();e.preventDefault();showPanel();
    },17);
    btn.append(element('span','', 'agy-wallpaper-engine'));
    btn.dataset.agyWeMenu='';btn.dataset.agyExtRoot='';
    btn.toggleAttribute('data-light',light());
    btn.setAttribute('aria-pressed','false');
    defaultAfter=after;
    menuGroup=element('div','',btn);
    menuGroup.dataset.agyWeGroup='';menuGroup.dataset.agyExtRoot='';
    placeEntry();
  }

  function check() {
    raf=0;
    if (signal.aborted) return;
    if (nativeRoot && (!root?.isConnected || !nav?.clientHeight)) clearNavigation();
    if (nativeRoot && (placePending || !entry?.isConnected)) placeEntry();
    if (!entry?.isConnected && !surface && !fallbackMenu) {
      const found=locate();
      if (found) bind(found);
      else if (requested && now()-requested>520 && now()-requested<3500) {
        // Unknown layouts keep the native Settings button untouched. Offer a dismissible entry.
        const box = Array.from(document.querySelectorAll(dialogSelector)).find(el=>el.clientHeight>240);
        const hook = box || document.body;
        const b = fallbackMenu = action('agy-wallpaper-engine','', 'image',showPanel);
        b.append('agy-wallpaper-engine');
        b.setAttribute('data-agy-we-menu',''); b.setAttribute('data-agy-ext-root','');
        b.style.cssText='position:fixed;bottom:58px;left:14px;z-index:2147483000;width:auto;background:#182337;color:#eef4ff;box-shadow:0 4px 20px #0004;padding:11px 14px';
        hook.append(b); requested=0;
      }
    }
    refresh();
  }
  function queue(){ if (!raf && !signal.aborted) raf=requestAnimationFrame(check); }
  function afterSettings() {
    if (demo) return;
    requested=now();queue();
    clearTimeout(retry);retry=setTimeout(queue,640);
  }
  function watchClick(e) {
    const t=e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('[data-agy-we-panel],[data-agy-we-group],[data-agy-we-menu]')) return;
    if (t.closest('[data-testid="settings-button"],[data-testid="agy-account-open-settings"]')) afterSettings();
    else if (fallbackMenu && !surface) clearNavigation();
    else if (requested && !entry && !surface) {requested=0;clearTimeout(retry);}
    if (surface && nav?.contains(t)) dismiss();
    if (t.closest(railSelector+',[data-testid="new-conversation-header"]')) {
      queue();clearTimeout(deferred);deferred=setTimeout(queue,300);
    }
  }
  document.addEventListener('click',watchClick,{capture:true,signal});
  document.addEventListener('close',e=>{
    if (nativeRoot && (e.target===nativeRoot || e.target.contains?.(nativeRoot))) clearNavigation();
    if (fallbackMenu && e.target.contains?.(fallbackMenu)) clearNavigation();
  },{capture:true,signal});
  document.addEventListener('keydown',e=>{
    if ((e.metaKey || e.ctrlKey) && e.key===',') afterSettings();
    if (e.key==='Escape' && !surface) { requested=0;clearTimeout(retry);if(fallbackMenu) clearNavigation(); }
    if (e.key==='Escape' && surface?.shadowRoot?.activeElement?.matches('input[type="search"]') &&
        surface.shadowRoot.activeElement.value) return;
    if (e.key==='Escape' && surface && !demo) {
      e.stopPropagation(); e.preventDefault();
      if (!nativeRoot) root?.close(); else {dismiss();entry?.focus();}
    }
  },{capture:true,signal});

  const changes = new MutationObserver(records=>{
    // Search results and signed-in state can replace parts of the settings
    // navigation. Move our own group only. Never relocate native rows.
    if (nav && records.some(r=>nav.contains(r.target) && !menuGroup?.contains(r.target) &&
        [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1 && n!==menuGroup))) {
      placePending=true;queue();return;
    }
    if (raf) return;
    if ((lastAnchor && !lastAnchor.isConnected) || (lastSidebar && !lastSidebar.isConnected) ||
        (lastMenu && !lastMenu.isConnected) || (lastReserve && !lastReserve.isConnected) || (lastControls && !lastControls.isConnected) ||
        (entry && !entry.isConnected) || (surface && !surface.isConnected) || (fallbackMenu && !fallbackMenu.isConnected && !surface)) {
      if (fallbackMenu && !surface) clearNavigation();
      queue();return;
    }
    // Ignore token streaming, text changes and edits inside the chat or editor.
    for (const r of records) {
      if (r.target.nodeType!==1 || r.target.closest('[data-agy-ext-root],[data-testid="agent-response"],[contenteditable="true"],pre,code')) continue;
      for(const n of r.addedNodes) {
        if(n.nodeType!==1 || n.hasAttribute('data-agy-ext-root')) continue;
        if (n.matches(anchors+','+dialogSelector+','+menuSelector+',.surface-composer-card,'+railSelector+','+titleSelector) ||
          ((!lastSidebar || !lastMenu || !lastReserve || !lastControls) && n.childElementCount &&
            !r.target.closest('[data-testid="chat-pane"],[data-testid="conversation-view"],.surface-composer-card') &&
            n.querySelector(railSelector+','+titleSelector)) ||
          ((!lastAnchor || requested && now()-requested<1800 || r.target===document.body) && n.querySelector(anchors+','+menuSelector+','+dialogSelector))) {
          queue();return;
        }
      }
    }
  });
  const theme = new MutationObserver(queue);
  function watchShell(){
    changes.disconnect();theme.disconnect();
    if(document.body)changes.observe(document.body,{childList:true,subtree:true});
    for(const n of [document.documentElement,document.body])if(n)theme.observe(n,{attributes:true,attributeFilter:['class','data-theme','data-agy-theme']});
  }
  watchShell();
  const shell=new MutationObserver(()=>{watchShell();queue();});
  shell.observe(document.documentElement,{childList:true});
  night.addEventListener('change',queue,{signal});
  window.addEventListener('popstate',queue,{signal});
  signal.addEventListener('abort',()=>{
    shell.disconnect();changes.disconnect();theme.disconnect();cancelAnimationFrame(raf);
    watchRail(null);
    clearTimeout(retry); clearTimeout(deferred);
    const extra = nativeRoot ? null : root;
    clearNavigation(); extra?.remove();
    for(const n of last.keys()) n.removeAttribute('data-awe-surface');
    if(document.body)delete document.body.dataset.aweMode;
  },{once:true});
  queue();
  return {markViews,betweenViews,check,open:()=>{check(); if (entry) showPanel();},dismiss,clearNavigation};
}
