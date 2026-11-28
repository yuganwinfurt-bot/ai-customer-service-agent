/* Shared account-password presentation. Native input values and form events stay intact. */
(() => {
  if (window.SharedPasswordInput) return;
  const source = document.currentScript?.src;
  if (source && !document.querySelector('link[data-password-style]')) {
    const link = document.createElement('link'); link.rel = 'stylesheet';
    link.href = new URL('password-input.css?v=20261127-2', source).href;
    link.dataset.passwordStyle = ''; document.head.append(link);
  }
  const fields = new Map();
  const fontMetrics = new Map();
  const baselineMetrics = new Map();
  function nativeBaseline(input,style,height) {
    const automaticHeight=input.computedStyleMap?.().get('height')?.toString()==='auto';
    const keys = ['fontFamily','fontSize','fontStyle','fontWeight','fontStretch','lineHeight',
      'fontKerning','fontVariantLigatures','fontFeatureSettings','fontVariationSettings','textRendering',
      'fontSynthesis','paddingTop','paddingBottom','paddingLeft','paddingRight','borderTopWidth',
      'borderBottomWidth','borderLeftWidth','borderRightWidth','borderTopStyle','borderBottomStyle',
      'borderLeftStyle','borderRightStyle'];
    const key = [height,automaticHeight,devicePixelRatio,...keys.map(name=>style[name])].join('|');
    if (baselineMetrics.has(key)) return baselineMetrics.get(key);
    // Inline baseline alignment asks the browser where its own input text sits.
    const row = document.createElement('span');
    Object.assign(row.style,{position:'fixed',visibility:'hidden',whiteSpace:'nowrap',left:'0',top:'0'});
    row.setAttribute('aria-hidden','true');
    const probe = document.createElement('input');
    probe.type='password';probe.value='0';probe.readOnly=true;probe.tabIndex=-1;
    probe.autocomplete='off';probe.dataset.passwordIgnore='';
    const text = document.createElement('span');text.textContent='•';
    for (const name of keys) { probe.style[name]=style[name]; if(name.startsWith('font') || name==='lineHeight' || name==='textRendering')text.style[name]=style[name]; }
    Object.assign(probe.style,{display:'inline-block',verticalAlign:'baseline',boxSizing:'border-box',height:automaticHeight?'auto':height+'px',width:'1px',minWidth:'0',margin:'0'});
    Object.assign(text.style,{display:'inline-block',verticalAlign:'baseline'});
    row.append(probe,text);document.body.append(row);
    // Preserve the native automatic-height baseline when it already matches.
    if(Math.abs(probe.getBoundingClientRect().height-height)>.02)probe.style.height=height+'px';
    const metrics={top:text.getBoundingClientRect().top-probe.getBoundingClientRect().top,height:text.getBoundingClientRect().height};
    probe.value='';row.remove();baselineMetrics.set(key,metrics);return metrics;
  }
  function alignedNativeFont(input) {
    // Never guess the width of a fallback glyph or a complex input sequence.
    if (!/^[\x20-\x7e]+$/.test(input.value) || typeof input.computedStyleMap!=='function') return false;
    const style = getComputedStyle(input);
    if (style.direction !== 'ltr' || !['start','left'].includes(style.textAlign) || !['normal','0px'].includes(style.letterSpacing) || style.textIndent!=='0px' || style.textTransform!=='none') return false;
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const key = [font,style.fontStretch,style.fontFeatureSettings,style.fontVariationSettings].join('|');
    if (fontMetrics.has(key)) return fontMetrics.get(key);
    const probe = document.createElement('input');
    probe.type = 'password'; probe.readOnly = true; probe.tabIndex = -1;
    probe.autocomplete = 'off'; probe.dataset.passwordIgnore = '';
    probe.setAttribute('aria-hidden','true');
    Object.assign(probe.style,{position:'fixed',visibility:'hidden',width:'1px',minWidth:'0',
      padding:'0',border:'0',font,fontStretch:style.fontStretch,letterSpacing:'normal',wordSpacing:'normal',
      fontKerning:'none',fontVariantLigatures:'none',fontFeatureSettings:style.fontFeatureSettings,
      fontVariationSettings:style.fontVariationSettings});
    document.body.append(probe);
    probe.value = '0'.repeat(128); const first = probe.scrollWidth;
    probe.value = '0'.repeat(256); const advance = (probe.scrollWidth-first)/128;
    probe.value = ''; probe.remove();
    const context = document.createElement('canvas').getContext('2d');
    let matches = !!context && advance > 0;
    if (context) {
      context.font = font; context.fontKerning = 'none';
      for (const character of '•'+Array.from({length:95},(_,index)=>String.fromCharCode(index+32)).join('')) {
        if (Math.abs(context.measureText(character).width-advance) > .02) { matches=false; break; }
      }
    }
    fontMetrics.set(key,matches); return matches;
  }
  const eye = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="password-eye-slash" d="m3 3 18 18"/></svg>';
  function accountPassword(input) {
    if (input.dataset.passwordIgnore !== undefined || input.dataset.passwordReact !== undefined && input.dataset.passwordReady === undefined) return false;
    return !/api.?key|access.?token|service-access|model-key/i.test([input.id,input.name,input.placeholder].join(' '));
  }
  function attach(input) {
    if (fields.has(input) || !accountPassword(input)) return;
    const elementHost = input.closest('[data-password-host],.el-input__wrapper');
    let host = elementHost;
    if (!host) {
      host = document.createElement('span'); host.className = 'shared-password-wrapper';
      input.before(host); host.append(input);
    }
    host.classList.add('shared-password-host'); input.dataset.passwordManaged = '';
    const button = document.createElement('button'); button.type = 'button';
    button.className = 'shared-password-toggle'; button.innerHTML = eye;
    const preview = document.createElement('span'); preview.className = 'shared-password-preview';
    preview.setAttribute('aria-hidden','true'); preview.hidden = true;
    const ink = document.createElement('span'); preview.append(ink); host.append(preview,button);
    const state = {shown:false,timer:0,pending:null,selection:null,expectedLength:0};
    const listeners = [];
    function on(node,name,handler,options) { node.addEventListener(name,handler,options); listeners.push(()=>node.removeEventListener(name,handler,options)); }
    function clearPreview() {
      clearTimeout(state.timer); state.timer = 0; state.pending = null; state.selection = null;
      input.classList.remove('shared-password-previewing'); if (!preview.hidden) preview.hidden = true; if (ink.textContent) ink.textContent = '';
    }
    function presentation() {
      const type = state.shown ? 'text' : 'password';
      if (input.type !== type) input.type = type;
      button.setAttribute('aria-label', state.shown ? '隐藏密码' : '显示密码');
      button.setAttribute('aria-pressed',String(state.shown)); if (button.disabled !== input.disabled) button.disabled = input.disabled;
      host.classList.toggle('shared-password-shown',state.shown);
    }
    function hide() { clearPreview(); state.shown = false; presentation(); }
    function layout() {
      const box=input.getBoundingClientRect(),parent=host.getBoundingClientRect(),style=getComputedStyle(input);
      button.style.left = `${box.right-parent.left-36}px`; button.style.top = `${box.top-parent.top+box.height/2}px`;
      if (preview.hidden) return;
      const baseline=nativeBaseline(input,style,box.height);
      const left=parseFloat(style.paddingLeft)||0,right=parseFloat(style.paddingRight)||0;
      preview.style.left=`${box.left-parent.left+(parseFloat(style.borderLeftWidth)||0)+left}px`;
      preview.style.top=`${box.top-parent.top+baseline.top}px`;
      preview.style.width=`${Math.max(0,box.width-(parseFloat(style.borderLeftWidth)||0)-(parseFloat(style.borderRightWidth)||0)-left-right)}px`;
      preview.style.height=`${baseline.height}px`;
      for (const key of ['fontFamily','fontSize','fontStyle','fontWeight','fontStretch','lineHeight','letterSpacing','wordSpacing','fontKerning','fontVariantLigatures','fontFeatureSettings','fontVariationSettings','textRendering','fontSynthesis','webkitFontSmoothing','textAlign','direction']) preview.style[key]=style[key];
      preview.style.color=host.style.getPropertyValue('--password-ink')||style.color;
      ink.style.transform=`translateX(${-input.scrollLeft}px)`;
    }
    function restoreSelection(selection) {
      input.focus({preventScroll:true});
      if (selection[0] !== null) input.setSelectionRange(selection[0],selection[1],selection[2]||'none');
    }
    on(button,'pointerdown',event=>event.preventDefault());
    on(button,'keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();}});
    on(button,'keyup',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();button.click();}});
    on(button,'click',event=>{
      event.preventDefault(); event.stopPropagation();
      const selection=[input.selectionStart,input.selectionEnd,input.selectionDirection];
      clearPreview(); state.shown=!state.shown; presentation(); restoreSelection(selection);
    });
    on(input,'beforeinput',event=>{
      clearPreview();
      if (!state.shown && event.isTrusted && !event.isComposing && event.inputType==='insertText' && event.data && [...event.data].length===1) {
        state.pending={data:event.data,start:input.selectionStart,end:input.selectionEnd,length:input.value.length};
      }
    });
    on(input,'input',event=>{
      const pending=state.pending; state.pending=null;
      if (state.shown) {
        if (!event.isTrusted || event.isComposing || event.inputType!=='insertText' || !event.data || [...event.data].length!==1) hide();
        else { clearPreview(); queueMicrotask(presentation); }
        return;
      }
      if (!pending || !event.isTrusted || event.isComposing || event.inputType!=='insertText' || event.data!==pending.data || pending.start===null || input.value.length!==pending.length-(pending.end-pending.start)+pending.data.length || input.value.slice(pending.start,pending.start+pending.data.length)!==pending.data) { clearPreview(); return; }
      if (!alignedNativeFont(input)) { clearPreview(); return; }
      const style=getComputedStyle(input); host.style.setProperty('--password-ink',style.color); input.style.setProperty('--password-caret',style.caretColor==='auto'?style.color:style.caretColor);
      // Only a display mask plus the inserted character exists in this transient node.
      ink.textContent='•'.repeat(pending.start)+pending.data+'•'.repeat(Math.max(0,input.value.length-pending.start-pending.data.length));
      state.expectedLength=input.value.length; state.selection=[input.selectionStart,input.selectionEnd];
      preview.hidden=false; layout(); input.classList.add('shared-password-previewing');
      state.timer=setTimeout(clearPreview,800); requestAnimationFrame(layout);
    });
    on(input,'blur',hide);
    on(input,'paste',hide); on(input,'drop',hide); on(input,'compositionstart',hide);
    on(input,'animationstart',event=>{if(event.animationName==='shared-password-autofill') hide();});
    on(input,'keydown',event=>{if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Backspace','Delete','Escape','Tab'].includes(event.key)) clearPreview();});
    on(input,'pointerdown',clearPreview); on(input,'scroll',layout);
    const observer=new ResizeObserver(layout); observer.observe(host); observer.observe(input);
    fields.set(input,{host,hide,presentation,clearPreview,selectionChanged(){if(state.selection && (input.selectionStart!==state.selection[0] || input.selectionEnd!==state.selection[1] || input.value.length!==state.expectedLength))clearPreview();},destroy(){hide();observer.disconnect();listeners.forEach(fn=>fn());button.remove();preview.remove();fields.delete(input);delete input.dataset.passwordManaged;}});
    presentation();layout();
  }
  function hideAll() { for (const field of fields.values()) field.hide(); }
  let queued=false;
  function scan() {
    queued=false;
    for (const [input,field] of fields) {
      if (!input.isConnected) field.destroy();
      else if (!input.getClientRects().length || input.closest('dialog:not([open]),[hidden]')) field.hide();
      else field.presentation();
    }
    document.querySelectorAll('input[type="password"]:not([data-password-managed])').forEach(attach);
  }
  const mutation=new MutationObserver(()=>{if(!queued){queued=true;queueMicrotask(scan);}});
  mutation.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['type','disabled','hidden','open','data-password-ready']});
  document.addEventListener('selectionchange',()=>{for(const field of fields.values())field.selectionChanged();});
  document.addEventListener('pointerdown',event=>{for(const field of fields.values())if(!field.host.contains(event.target))field.hide();},true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hideAll();});
  window.addEventListener('blur',hideAll); window.addEventListener('pagehide',hideAll); window.addEventListener('popstate',hideAll); window.addEventListener('hashchange',hideAll);
  window.navigation?.addEventListener('navigate',hideAll);
  window.addEventListener('resize',()=>{for(const input of fields.keys())input.dispatchEvent(new Event('scroll'));});
  document.fonts?.addEventListener('loadingdone',()=>{fontMetrics.clear();baselineMetrics.clear();hideAll();});
  window.SharedPasswordInput=Object.freeze({scan,hideAll}); scan();
})();
