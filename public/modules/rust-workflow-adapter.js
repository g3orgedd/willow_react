/* Workflow policy bridge. Existing DOM nodes, HTML, translations, animations and
 * opaque tab/state identities remain in the host; decisions execute in Rust. */
(function(root) {
  'use strict';
  const call = (method, args) => {
    const wire = JSON.parse(JSON.stringify(args, (_key, value) => typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))
      ? { __glyphWorkflowNumber: Object.is(value, -0) ? '-0' : String(value) } : value));
    const result = root.glyphRust.callUtf16('workflowRules.' + method, wire);
    return JSON.parse(JSON.stringify(result), (_key, value) => value && typeof value === 'object' && '__glyphWorkflowNumber' in value ? Number(value.__glyphWorkflowNumber) : value);
  };
  const refs = () => tabsState.tabs.map(tab => ({id:tab.id,title:tab.title,isDirty:tab.isDirty}));
  const rect = element => { const value = element.getBoundingClientRect(); return {left:value.left,right:value.right,top:value.top,bottom:value.bottom,width:value.width,height:value.height}; };
  root.getTemplateBuilderActionPlan = (action, value, step, valid = true) => call('action', {action,value,step,valid});
  root.getTemplateBuilderSummaryModel = draft => call('summary', {draft});
  root.getTemplateBuilderStepModel = (draft, step, kinds, sources, progress) => {
    const result = call('step', {draft:{creationKind:draft.creationKind,dataSourceMode:draft.dataSourceMode},step,kinds,sources,progress});
    if (result.title === null) result.title = undefined;
    result.progress.forEach(item => { if (item.title === null) item.title = undefined; });
    return result;
  };
  root.getTemplateBuilderNavigationIndex = (index, length, key, shift = false, tab = false) => call('navigation',{index,length,key,shift,tab});
  root.syncTemplateBuilderSnLengthControl = (snValue = $('builderSnValue')?.value) => {
    const length = call('snLength',{value:String(snValue)});
    document.querySelectorAll('[data-builder-sn-length]').forEach(button => {
      const active = button.dataset.builderSnLength === length;
      button.classList.toggle('fieldFilter__button--active',active);button.setAttribute('aria-pressed',String(active));
    });
  };
  root.updateUndoRedoButtons = () => { const model=call('undoButtons',{undo:history.undo.length,redo:history.redo.length});$('btnUndo').disabled=model.undoDisabled;$('btnRedo').disabled=model.redoDisabled; };
  root.isReusableEmptyTemplateTab = tab => call('reusable',{hasTab:!!tab,hasDocument:!!state.xmlDoc,dirty:tab?.isDirty,count:tabsState.tabs.length});
  root.ensureActiveTemplateTabVisible = () => {
    if (!elTemplateTabsList) return;const active=elTemplateTabsList.querySelector('.templateTab.is-active');if(!active)return;
    const next=call('scrollVisible',{scrollLeft:elTemplateTabsList.scrollLeft,list:rect(elTemplateTabsList),active:rect(active)});
    if(next!==null)elTemplateTabsList.scrollLeft=next;
  };
  root.updateTemplateTabsScrollTail = () => {
    if(!elTemplateTabsList)return;const tail=elTemplateTabsList.querySelector('.templateTabs__scrollTail'),tabs=[...elTemplateTabsList.querySelectorAll('.templateTab')];if(!tail||!tabs.length)return;
    const styles=getComputedStyle(elTemplateTabsList),gap=Number.parseFloat(styles.columnGap||styles.gap)||0;
    const model=call('scrollTail',{gap,widths:tabs.map(tab=>rect(tab).width),clientWidth:elTemplateTabsList.clientWidth});
    tail.hidden=model.hidden;tail.style.flexBasis=`${model.basis}px`;
  };
  root.snapTemplateTabsToNearestBoundary = () => {
    if(!elTemplateTabsList)return;const list=rect(elTemplateTabsList),current=elTemplateTabsList.scrollLeft;
    const next=call('scrollSnap',{left:list.left,scrollLeft:current,tabs:[...elTemplateTabsList.querySelectorAll('.templateTab')].map(tab=>rect(tab).left),scrollWidth:elTemplateTabsList.scrollWidth,clientWidth:elTemplateTabsList.clientWidth});
    if(next!==null)elTemplateTabsList.scrollLeft=next;
  };
  root.positionTemplateTabMenu = anchor => {
    if(!elTemplateTabMenu)return;
    const model=call('menuPosition',{menu:rect(elTemplateTabMenu),viewport:{width:window.innerWidth,height:window.innerHeight},anchor:anchor.type==='point'?{type:'point',x:anchor.x,y:anchor.y}:{...rect(anchor.element),type:anchor.type}});
    elTemplateTabMenu.style.left=`${model.left}px`;elTemplateTabMenu.style.top=`${model.top}px`;
  };
  root.updateTemplateTabMenuContent = () => {
    if(!elTemplateTabMenu)return;const source=templateTabMenuState?.source??'toolbar',reference=templateTabMenuState?.referenceTabId??tabsState.activeTabId;
    const buttons=[...elTemplateTabMenu.querySelectorAll('[data-template-tab-action]')],model=call('tabMenu',{tabs:refs(),reference,source,actions:buttons.map(button=>button.dataset.templateTabAction)});
    const labels={rename:'tabs.rename',close:model.closeKey,'close-others':'tabs.closeOthers','close-right':'tabs.closeRight','close-all':'tabs.closeAll'};
    Object.entries(labels).forEach(([action,key])=>{const element=elTemplateTabMenu.querySelector(`[data-template-tab-menu-label="${action}"]`);if(element)element.textContent=t(key);});
    buttons.forEach(button=>{button.disabled=model.disabled[button.dataset.templateTabAction];});
  };
  root.updateCloseTemplateTabModalContent = () => {
    const operation=pendingCloseTemplateTabsOperation;if(!operation)return;
    const model=call('closeModal',{ids:operation.tabIds,tabs:refs(),language:typeof getCurrentUiLanguage==='function'?getCurrentUiLanguage():'en'});
    if(model.batch){
      if(elCloseTabModalTitle)elCloseTabModalTitle.textContent=t('dialog.closeTabs.title');
      if(elCloseTabModalMessage)elCloseTabModalMessage.textContent=t(model.singular?'dialog.closeTabs.messageOne':'dialog.closeTabs.message',{count:model.count});
      if(elBtnSaveAndCloseTab)elBtnSaveAndCloseTab.textContent=t('dialog.closeTabs.saveAll');
    }else{
      if(elCloseTabModalTitle)elCloseTabModalTitle.textContent=t('dialog.closeTab.title',{title:model.title});
      if(elCloseTabModalMessage)elCloseTabModalMessage.textContent=t('dialog.closeTab.message');
      if(elBtnSaveAndCloseTab)elBtnSaveAndCloseTab.textContent=t('dialog.save');
    }
  };
  root.updateTopbarDocumentInfo = () => {
    const title=document.getElementById('topbarDocumentTitle'),dirty=document.getElementById('topbarDocumentDirty'),meta=document.getElementById('topbarDocumentMeta');if(!title||!dirty||!meta)return;
    const active=getActiveTemplateTab(),model=call('topbar',{title:active?.title,dirty:active?.isDirty,fallback:t('tabs.untitled'),details:getTopbarPrinterDetails()});
    title.textContent=model.title;dirty.hidden=!model.dirty;dirty.setAttribute('aria-hidden',String(!model.dirty));dirty.setAttribute('aria-label',model.dirty?t('tabs.unsaved'):'');meta.textContent=model.meta;
  };
  root.GLYPH_RUST_WORKFLOW_INSTALLED = true;
})(globalThis);
