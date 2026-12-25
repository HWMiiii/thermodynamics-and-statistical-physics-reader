(function () {
  "use strict";
  var doc = document, body = doc.body, root = body.dataset.root, page = body.dataset.page;
  var catalog = window.THERMO_CATALOG, pages = {}, article = doc.getElementById("article");
  catalog.forEach(function (entry) { pages[entry.id] = entry; });
  function id(key) { return doc.getElementById(key); }
  function each(items, func) { Array.prototype.forEach.call(items, func); }
  function all(selector, base) { return (base || doc).querySelectorAll(selector); }
  function on(key, event, fn) { var node = id(key); if (node) node.addEventListener(event, fn); }
  function el(tag, value, klass) {
    var n = doc.createElement(tag); if (value != null) n.textContent = value; if (klass) n.className = klass; return n;
  }
  function read(key, fallback) {
    try { var value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); }
    catch (_) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (_) { notify("本机记录空间不足，未能保存此次更改。"); }
  }
  function notify(message) {
    id("notice").textContent = message; id("notice").hidden = false; clearTimeout(notify.timer);
    notify.timer = setTimeout(function () { id("notice").hidden = true; }, 2300);
  }
  function normalize(s) {
    return String(s || "").normalize("NFKC").toLowerCase().replace(/[\u2018\u2019\u2032]/g, "'")
      .replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, "");
  }
  function button(label, func) {
    var n = el("button", label); n.type = "button"; n.addEventListener("click", func); return n;
  }
  var settings = read("thermo.settings", {}), previousFocus, activeModal = "";
  function applySettings() {
    var size = Number(settings.size) || 18;
    doc.documentElement.setAttribute("data-theme", settings.theme === "dark" ? "dark" : "light");
    doc.documentElement.style.setProperty("--body-size", Math.max(14, Math.min(30, size)) + "px");
  }
  applySettings();
  function show(name, type) {
    previousFocus = doc.activeElement;
    id("find-bar").hidden = true; activeModal = type;id("sheet").dataset.view=type;id("sheet").querySelector(".sheet").scrollTop=0;
    id("sheet-title").textContent = name; id("sheet-content").textContent = "";
    id("sheet").hidden = false; body.style.overflow = "hidden"; id("close-sheet").focus();
    return id("sheet-content");
  }
  function closeSheet() {
    if (id("sheet").hidden) return false;
    id("sheet").hidden = true; body.style.overflow = ""; activeModal = ""; id("sheet-content").textContent = "";
    if (previousFocus && previousFocus.focus) previousFocus.focus({preventScroll:true}); return true;
  }
  on("close-sheet","click",closeSheet);
  on("sheet","click",function (event) { if (event.target === id("sheet")) closeSheet(); });
  window.thermoCloseOverlay = function () {
    if (closeSheet()) return true;
    if (!id("find-bar").hidden) { closeFind(); return true; }
    return false;
  };
  window.thermoBack = window.thermoCloseOverlay;
  function reveal(node) {
    if (!node) return;
    for (var p = node; p && p !== body; p = p.parentElement) {
      if (p.tagName === "DETAILS" && !p.open) p.open = true;
    }
  }
  function scrollToNode(node, offset) {
    if (!node) return;
    if (!node.matches("summary")) reveal(node);
    window.scrollBy(0, node.getBoundingClientRect().top - (offset == null ? 14 : offset));
  }
  var matchNode = null;
  function resetHighlight() {
    if (matchNode) matchNode.classList.remove("is-match"); matchNode = null;
    each(all("mark[data-thermo]"),function (m) {
      var parent = m.parentNode; parent.replaceChild(doc.createTextNode(m.textContent),m); parent.normalize();
    });
  }
  function highlight(node, query, scrollOffset) {
    resetHighlight(); if (!node) return; if (!node.matches("summary") || query) reveal(node);
    matchNode = node; node.classList.add("is-match");
    if (query) {
      var walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT), targets = [], t;
      while ((t = walker.nextNode())) {
        if (!t.parentElement.closest("[data-tex],textarea,script,style") && t.nodeValue.toLowerCase().indexOf(query.toLowerCase()) >= 0) targets.push(t);
      }
      targets.forEach(function (text) {
        var str = text.nodeValue, target = query.toLowerCase(), pos = 0, at, fragment = doc.createDocumentFragment();
        while ((at = str.toLowerCase().indexOf(target,pos)) >= 0) {
          fragment.appendChild(doc.createTextNode(str.slice(pos,at)));
          var m = el("mark",str.slice(at,at+query.length)); m.dataset.thermo = "1"; fragment.appendChild(m); pos = at+query.length;
        }
        fragment.appendChild(doc.createTextNode(str.slice(pos))); text.parentNode.replaceChild(fragment,text);
      });
    }
    scrollToNode(node, scrollOffset);
  }
  function appendLink(parent, label, href) { var a = el("a", label); a.href = href; parent.appendChild(a); return a; }
  var last = read("thermo.position", null), restoreAllowed = true, positionTimer, scrollMoved = false;
  function urlOf(entry, extra, hash) {
    return root + entry.href + (extra || "") + (hash ? "#" + encodeURIComponent(hash) : "");
  }
  function restorePosition() {
    if (!article) return;
    var params = new URLSearchParams(location.search), hash = "";
    try { hash = decodeURIComponent(location.hash.slice(1)); } catch (_) { }
    if (hash==="h0" && params.has("q") && id(hash)){ highlight(id(hash),params.get("q"));window.scrollTo(0,0); } else if (hash && id(hash)) highlight(id(hash),params.get("q") || "");
    else if (params.has("resume") && last && last.page === page) {
      var target = last.anchor && id(last.anchor);
      if (target) scrollToNode(target, Number(last.offset)||0);
      else window.scrollTo(0, Number(last.y)||0);
    }
  }
  function savePosition() {
    if (!article || !restoreAllowed || !pages[page].number || activeModal) return;
    var top = Math.min(56,innerHeight / 4), n = doc.elementFromPoint(Math.round(innerWidth * 0.5),top);
    var anchor = n && n.closest("article [id]");
    if (!anchor || !anchor.id || anchor.closest("summary")) {
      // Whitespace below a short heading belongs to the closest visible block.
      // Avoid choosing hidden descendants of a collapsed source note.
      var candidates=all("h1[id],h2[id],h3[id],h4[id],h5[id],p[id],li[id],summary[id],tr[id],dt[id],dd[id],pre[id],figure[id],.math-display[id]",article);
      var best=Infinity;
      for (var i=0; i<candidates.length; i++) {
        if (candidates[i].closest("details:not([open])")) continue; var box=candidates[i].getBoundingClientRect();
        if (!box.height || !box.width) continue;
        var distance=Math.max(box.top-top,top-box.bottom,0);
        if (distance<=best) { best=distance;anchor=candidates[i]; }
        if (box.top>top+best+3) break;
      }
    }
    write("thermo.position",{ page:page, anchor:anchor ? anchor.id : "", offset:anchor ? Math.round(anchor.getBoundingClientRect().top) : 0, y:Math.round(window.scrollY) });
  }
  if (article) {
    each(all("[data-tex],img.content-image",article),function(n){
      var tex=n.getAttribute("data-tex");
      n.tabIndex=0;n.setAttribute("role","button");
      n.setAttribute("aria-label",tex!==null?"查看公式原文 "+tex:"放大原图 "+(n.alt||""));
    });
    article.addEventListener("keydown",function(e){
      if((e.key==="Enter" || e.key===" ")&&e.target.matches("[data-tex],img.content-image")){
        e.preventDefault();e.target.click();
      }
    });
    restoreAllowed = false;
    function finishRestore() {
      if (!scrollMoved) restorePosition(); restoreAllowed = true;
      if (!scrollMoved && !location.hash && !new URLSearchParams(location.search).has("resume")) {
        if (last && last.page === page && performance.navigation && performance.navigation.type === 1) {
          var a = last.anchor && id(last.anchor); if (a) scrollToNode(a,last.offset);
        }
      }
      savePosition();
    }
    ["touchstart","wheel","pointerdown","keydown"].forEach(function (e) { window.addEventListener(e,function () { scrollMoved=true; },{passive:true}); });
    restorePosition();
    window.addEventListener("load",function () {
      var ready = doc.fonts && doc.fonts.ready ? doc.fonts.ready : Promise.resolve();
      ready.then(function () { requestAnimationFrame(finishRestore); });
    });
    window.addEventListener("scroll",function () { clearTimeout(positionTimer); positionTimer=setTimeout(savePosition,200); },{passive:true});
    window.addEventListener("pagehide",savePosition);
    doc.addEventListener("visibilitychange",function () { if (doc.hidden) savePosition(); });
    window.addEventListener("hashchange",restorePosition);
    if (page.match(/^s\d+$/)) sessionStorage.setItem("thermo.opened","1");
  } else if (page === "home") {
    if (last && pages[last.page]) {
      var resume = id("resume"); resume.href=urlOf(pages[last.page],"?resume=1"); resume.textContent="继续上次阅读　·　"+pages[last.page].title;
      if (!sessionStorage.getItem("thermo.opened") && !location.search && !location.hash) {
        sessionStorage.setItem("thermo.opened","1"); location.replace(resume.href);
      }
    }
    sessionStorage.setItem("thermo.opened","1");
  }
  on("back","click",function () { if (history.length>1) history.back(); else location.href=root+"index.html"; });
  on("forward","click",function () { history.forward(); });
  on("toc","click",function () {
    var area=show("页内目录","toc"), list=el("ul",null,"sheet-list"); area.appendChild(list);
    each(all("h2[id],h3[id],h4[id]",article),function (heading) {
      var li=el("li",null,"depth-"+heading.tagName.slice(1)), a=appendLink(li,heading.textContent,"#"+encodeURIComponent(heading.id));
      a.addEventListener("click",function () { closeSheet(); reveal(heading); setTimeout(function(){scrollToNode(heading);},0); }); list.appendChild(li);
    });
  });
  on("tools","click",function () {
    var area=show("阅读设置","settings"), row=el("div",null,"actions"); area.appendChild(row);
    var theme=button(settings.theme==="dark"?"切换亮色":"切换暗色",function () {
      settings.theme=settings.theme==="dark"?"light":"dark"; applySettings(); write("thermo.settings",settings);
      theme.textContent=settings.theme==="dark"?"切换亮色":"切换暗色";
    }); row.appendChild(theme);
    var size=el("span",(settings.size||18)+" px");
    [-1,1].forEach(function (delta) { row.appendChild(button(delta===1?"增大字号":"减小字号",function () {
      settings.size=Math.min(30,Math.max(14,(Number(settings.size)||18)+delta)); applySettings(); write("thermo.settings",settings); size.textContent=settings.size+" px";
    })); }); row.appendChild(size);
    var links=el("div",null,"actions"); area.appendChild(links);
    var print=button("打印",function () { closeSheet(); if (!window.chrome || !window.chrome.webview) { if (!window.THERMONative && !window.AndroidReader && !/Android/.test(navigator.userAgent)) window.print(); } });
    print.setAttribute("data-native-print",""); links.appendChild(print);
    appendLink(links,"我的教材 PDF",root+"source-reference.html"); appendLink(links,"关于与版本校验",root+"about.html");
  });
  function copyText(text, field) {
    function fallback() { field.focus(); field.select(); var success=false; try { success=doc.execCommand("copy"); } catch (_) { } notify(success?"已复制 LaTeX":"已选中公式原文，可使用系统复制。"); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function(){notify("已复制 LaTeX");},fallback);
    else fallback();
  }
  if (article) {
    article.addEventListener("click",function (event) {
      var tex=event.target.closest("[data-tex]");
      if (tex) {
        event.preventDefault(); var area=show("公式原文 · LaTeX","math"), value=tex.getAttribute("data-tex");
        var field=el("textarea",null,"source-tex"); field.readOnly=true; field.setAttribute("aria-label","LaTeX 原文"); field.value=value; area.appendChild(field);
        area.appendChild(button("复制 LaTeX",function () { copyText(value,field); })); return;
      }
      var img=event.target.closest("img.content-image");
      if (img) {
        event.preventDefault(); var panel=show("查看原图","image"), frame=el("div",null,"gallery"), full=el("img");
        var fig=img.closest("figure"), caption=fig && fig.querySelector("figcaption");
        full.src=img.currentSrc || img.src; full.alt=img.alt || "教材原图"; frame.appendChild(full); panel.appendChild(frame);
        if(!caption){
          var figureNumber=(img.alt||"").match(/图\s*([A-Z0-9]+[.-]\d+)/i);
          var container=img.closest("p,figure")||img, following=container.nextElementSibling, preceding=container.previousElementSibling;
          if(figureNumber){
            [following,preceding].some(function(n){
              if(n && n.matches("p,figcaption") && normalize(n.textContent.slice(0,100)).indexOf(normalize("图"+figureNumber[1]))>=0){caption=n;return true;}return false;
            });
          }
        }
        if(caption){
          var clone=caption.cloneNode(true);clone.removeAttribute("id");each(all("[id]",clone),function(n){n.removeAttribute("id");});
          each(all("[tabindex]",clone),function(n){n.removeAttribute("tabindex");n.removeAttribute("role");});
          panel.appendChild(clone);
        }else if(img.alt){panel.appendChild(el("p",img.alt));}
        var zoom=button("原始尺寸",function () { full.style.width="";var on=frame.classList.toggle("zoom");zoom.textContent=on?"适应屏幕":"原始尺寸"; });pinch(frame,full,zoom);panel.appendChild(zoom);return;
      }
      var link=event.target.closest("a[href]");
      if(link && link.origin===location.origin && link.pathname===location.pathname && link.hash) {
        var target; try {target=id(decodeURIComponent(link.hash.slice(1)));} catch (_) { }
        if(target){reveal(target);setTimeout(function(){scrollToNode(target);},0);}
      }
    });
    var question=0;
    each(all("p,strong,h2,h3,h4,h5,summary",article),function (n) {
      if (!/^(我的作答|我的答案)[：:。]?$/.test(n.textContent.trim()) || n.closest("summary") || (n.parentElement && n.parentElement.dataset.answerInserted)) return;
      var base=n.closest("p,h2,h3,h4,h5") || n; if(base.dataset.answerInserted) return; base.dataset.answerInserted="1";
      var key="thermo.answer."+page+"."+(++question), label=el("label","本机作答","answer-label"), input=el("textarea",null,"answer-field");
      input.setAttribute("aria-label","本机作答 "+question); input.maxLength=16000; input.value=read(key,""); input.classList.toggle("has-answer",!!input.value);
      input.addEventListener("input",function(){write(key,input.value);input.classList.toggle("has-answer",!!input.value);}); base.insertAdjacentElement("afterend",label);label.insertAdjacentElement("afterend",input);
    });
    each(all('input[type=checkbox]',article),function (input,i) {
      var key="thermo.check."+page+"."+i, state=read(key,null);
      input.disabled=false; if(state!==null) input.checked=state===true; input.addEventListener("change",function(){write(key,input.checked);});
    });
  }
  var searchRows, loading;
  function loadSearch() {
    if (!loading) loading=fetch(root+"assets/search.json").then(function (r) {
      if (!r.ok) throw Error("index");return r.json();
    }).then(function (data) {
      searchRows=data;
      return searchRows;
    }).catch(function (error){loading=null;throw error;});
    return loading;
  }
  function excerpt(raw,term) {
    var at=raw.toLowerCase().indexOf(term.toLowerCase()), start=Math.max(0,at-24), end=Math.min(raw.length,start+120);
    return (start>0?"…":"")+raw.slice(start,end)+(end<raw.length?"…":"");
  }
  function paintSnippet(parent,text,q) {
    var at=text.toLowerCase().indexOf(q.toLowerCase());
    if (at<0 || !q) { parent.textContent=text; return; }
    parent.appendChild(doc.createTextNode(text.slice(0,at)));parent.appendChild(el("mark",text.slice(at,at+q.length)));parent.appendChild(doc.createTextNode(text.slice(at+q.length)));
  }
  function search() {
    var area=show("全书搜索","search"), input=el("input"), label=el("p","输入节号、题号、式号或正文词语。","muted"), result=el("div");
    input.type="search";input.placeholder="如 题 1.1、式 (1.1.1)、自由膨胀";input.setAttribute("aria-label","全书搜索关键词"); input.autocomplete="off";
    area.appendChild(input);area.appendChild(label);area.appendChild(result);input.focus();
    var timer,limit=36;
    function render() {
      var q=input.value.trim(), needle=normalize(q); result.textContent="";
      if (!needle){label.textContent="输入节号、题号、式号或正文词语。";return;}
      if (!searchRows){label.textContent="正在读取本地索引…";return;}
      var matches=0, seen={}, rows=searchRows, nums=/^(?:原书|章末|习)?题(\d+\.\d+)$/.exec(needle),
        eq=/^(?:原书)?(?:公式|式)?\(?(\d+\.\d+\.\d+[a-z]?)\)?$/.exec(needle), preferred=[];
      if(nums){
        preferred=(window.THERMO_QUESTIONS[nums[1]]||[]).map(function(s){return [s.page,s.anchor,"题 "+nums[1]+"　"+s.title];});
      }else if(eq){
        preferred=(window.THERMO_EQUATIONS||[]).filter(function(e){return e[2]===eq[1];}).map(function(e){return [e[0],e[1],"式 ("+e[2]+")　"+e[3]];});
        needle=eq[1];
      }
      if(preferred.length)rows=preferred.concat(searchRows);
      var topic=/^§?(\d+\.\d+)$/.exec(needle);
      if(topic&&!nums){
        var sec=catalog.filter(function(p){return p.number===topic[1];});
        if(sec.length)rows=[[sec[0].id,"h0",sec[0].title]].concat(rows);
      }
      for (var i=0; i<rows.length; i++) {
        var row=rows[i], entry=pages[row[0]];
        if(!entry || seen[row[0]+":"+row[1]])continue;
        if(i>0 && topic && row[1]==="h0" && entry.number===topic[1])continue;
        if(!(i===0 && topic && entry.number===topic[1]) && i>=preferred.length && normalize(row[2]).indexOf(needle)<0) continue;
        if(nums&&i>=preferred.length&&normalize(row[2]).split(needle).slice(1).every(function(s){return /^\d/.test(s);}))continue;
        seen[row[0]+":"+row[1]]=true;matches++;
        if(matches>limit) continue;
        var a=el("a",null,"result"); a.href=urlOf(entry,"?q="+encodeURIComponent(q),row[1]);
        a.addEventListener("click",function(e){if(this.pathname===location.pathname && this.search===location.search){closeSheet();if(this.hash===location.hash){e.preventDefault();if(location.hash)restorePosition();else window.scrollTo(0,0);}}});a.appendChild(el("small",entry.title));var snippet=el("span");paintSnippet(snippet,excerpt(row[2],q),q);a.appendChild(snippet);result.appendChild(a);
      }
      label.textContent=matches ? matches+" 处匹配，显示 "+Math.min(matches,limit)+" 处" : "未找到匹配。";
      if(matches>limit) result.appendChild(button("显示更多",function(){limit+=36;render();}));
    }
    input.addEventListener("input",function(){limit=36;clearTimeout(timer);timer=setTimeout(render,130);});
    loadSearch().then(function(){if(activeModal==="search") render();},function(){label.textContent="本地索引读取失败。可在关于页重新校验。";});
  }
  on("global-search","click",search);
  var findNodes=[],findIndex=-1,findQuery="", findTimer;
  function localText(n) {
    var value=n.textContent;
    each(all("[data-tex]",n),function (x){value+=" "+x.dataset.tex;});return value;
  }
  function updateFind() {
    var q=id("find-text").value.trim(), needle=normalize(q);findQuery=q;findNodes=[];findIndex=-1;resetHighlight();
    if(needle) {
      var scope=article || id("reader");
      each(all("h1,h2,h3,h4,h5,h6,p,li,td,th,summary,dt,dd,figcaption,.math-display",scope),function(n){
        if (normalize(localText(n)).indexOf(needle)>=0) {
          if(findNodes.length && findNodes[findNodes.length-1].contains(n))findNodes.pop();
          findNodes.push(n);
        }
      });
    }
    stepFind(1);
  }
  function stepFind(d) {
    if(!findNodes.length){id("find-count").textContent=findQuery?"0 处":"输入词语";return;}
    findIndex=(findIndex+d+findNodes.length)%findNodes.length;highlight(findNodes[findIndex],findQuery,100);id("find-count").textContent=(findIndex+1)+"/"+findNodes.length;
  }
  function find() {closeSheet();id("find-bar").hidden=false;id("find-text").focus();id("find-text").select();}
  function closeFind(){clearTimeout(findTimer);id("find-bar").hidden=true;resetHighlight();}
  on("local-find","click",find);on("find-text","input",function(){clearTimeout(findTimer);findTimer=setTimeout(updateFind,120);});
  on("find-prev","click",function(){stepFind(-1);});on("find-next","click",function(){stepFind(1);});on("find-close","click",closeFind);
  doc.addEventListener("keydown",function(e){
    var k=e.key.toLowerCase();
    if((e.ctrlKey||e.metaKey)&&k==="k"){e.preventDefault();search();}
    else if((e.ctrlKey||e.metaKey)&&k==="f"){e.preventDefault();find();}
    else if(k==="escape"){window.thermoCloseOverlay();}
    else if(k==="enter" && e.target===id("find-text")){e.preventDefault();stepFind(e.shiftKey?-1:1);}
    else if(k==="tab"&&!id("sheet").hidden){
      var focusable=all("button,a[href],input,textarea",id("sheet")),first=focusable[0],end=focusable[focusable.length-1];
      if(e.shiftKey&&doc.activeElement===first){end.focus();e.preventDefault();}
      else if(!e.shiftKey&&doc.activeElement===end){first.focus();e.preventDefault();}
    }
  });

  var allFiles = window.THERMO_FILES, fileIndex={};
  allFiles.forEach(function(r){fileIndex[r.id]=r;});
  function fileDialog(r) {
    if (!r) return;
    var isDemo=r.id.charAt(0)==="d", area=show(r.name,isDemo?"demo":"file");
    if(isDemo) {
      var frame=el("iframe",null,"simulation");
      frame.title=r.name;frame.setAttribute("sandbox","allow-scripts");frame.setAttribute("referrerpolicy","no-referrer");
      frame.setAttribute("allow","camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
      frame.src=root+r.path;area.appendChild(frame);return;
    }
    var row=el("div",null,"actions"), save=el("button","另存此文件");
    save.dataset.savePath=r.path;save.dataset.saveName=r.name;row.appendChild(save);area.appendChild(row);
    var count=el("small","正在读取…","muted"), pane=el("pre",null,"listing");row.appendChild(count);area.appendChild(pane);
    fetch(root+r.path,{cache:"no-store"}).then(function(res){if(!res.ok)throw Error();return res.text();}).then(function(txt){
      var lines=txt.split(/\r?\n/), part=0, size=180, chunks=Math.ceil(lines.length/size);
      function display(){
        pane.textContent=lines.slice(part*size,(part+1)*size).join("\n");pane.scrollTop=pane.scrollLeft=0;
        count.textContent=(part*size+1)+"–"+Math.min(lines.length,(part+1)*size)+" 行 / "+lines.length+" 行";
        before.disabled=part===0;after.disabled=part>=chunks-1;
      }
      var before=button("前一页",function(){part--;display();}), after=button("后一页",function(){part++;display();});
      if(chunks>1){row.appendChild(before);row.appendChild(after);}display();
    }).catch(function(){count.textContent="无法读取此附件，请重新校验内容。";});
  }
  function selectFiles(lab){
    var area=show(lab?"补充实验":"教学附件","choose");
    var seen={};each(all(lab?".lab [data-file]":".file-list [data-file]"),function(b){
      var r=fileIndex[b.dataset.file];if(!r||seen[r.id])return;seen[r.id]=true;
      area.appendChild(button(r.name,function(){fileDialog(r);}));
    });
  }
  on("files","click",function(){selectFiles(false);});on("choose-lab","click",function(){selectFiles(true);});
  doc.addEventListener("click",function(e){var b=e.target.closest("[data-file]");if(b)fileDialog(fileIndex[b.dataset.file]);});
  function journal(){
    if (article) savePosition();
    var pos=read("thermo.position",null), marks=read("thermo.marks",[]), area=show("书签与笔记","journal");
    var row=el("div",null,"actions"); area.appendChild(row);
    if(article&&pages[page].number){
      var star=button("添加书签",function(){
        if(!pos||pos.page!==page)pos={page:page,anchor:"",offset:0};
        var link=pos.anchor&&id(pos.anchor), snippet=link?link.textContent.trim().slice(0,44):"节首";
        if(!marks.some(function(m){return m.page===pos.page&&m.anchor===pos.anchor;})){
          marks.unshift({page:page,anchor:pos.anchor,label:snippet||"阅读位置"});write("thermo.marks",marks);render();
        }
        star.textContent="已添加书签";
      });row.appendChild(star);
      var tick=el("input"), label=el("label",null,"master");tick.type="checkbox";tick.id="mastery";
      tick.checked=read("thermo.master."+page,false);label.appendChild(tick);label.appendChild(doc.createTextNode("已掌握本节"));row.appendChild(label);
      tick.addEventListener("change",function(){write("thermo.master."+page,tick.checked);render();});
      var note=el("textarea"), k="thermo.note."+page;
      note.value=read(k,"");note.rows=4;note.maxLength=64000;note.placeholder="本节笔记，自动保存在本机";note.setAttribute("aria-label","本节笔记");
      note.addEventListener("input",function(){write(k,note.value);render();});area.appendChild(note);
    }
    var list=el("div");area.appendChild(list);
    function render(){
      list.textContent="";
      var notes=catalog.filter(function(s){return !!read("thermo.note."+s.id,"");});
      var done=catalog.filter(function(s){return read("thermo.master."+s.id,false);});
      list.appendChild(el("p","已掌握 "+done.length+" / "+catalog.filter(function(p){return !!p.number;}).length+"　·　书签 "+marks.length+"　·　笔记 "+notes.length,"muted"));
      marks.forEach(function(m,i){
        if(!pages[m.page])return;
        var li=el("div",null,"bookmark");appendLink(li,pages[m.page].title+"　"+m.label,urlOf(pages[m.page],"",m.anchor));
        li.appendChild(button("移除",function(){marks.splice(i,1);write("thermo.marks",marks);render();}));list.appendChild(li);
      });
      if(notes.length)list.appendChild(el("h3","本机笔记"));
      notes.forEach(function(s){var a=appendLink(list,s.title+"　"+read("thermo.note."+s.id,"").slice(0,75),urlOf(s,"?notes=1"));a.className="result";});
      if(done.length)list.appendChild(el("h3","已掌握"));
      done.forEach(function(s){appendLink(list,s.title,urlOf(s)).className="result";});
      if(!article)list.appendChild(el("p","在节内打开这里可添加书签、填写笔记和勾选掌握状态。","muted"));
    }render();
  }
  on("journal","click",journal);on("record","click",journal);
  if(location.search.indexOf("notes=1")>=0&&article)window.addEventListener("load",journal);
  // The native shells intercept these clicks before they bubble. In a plain
  // browser give useful feedback and allow saving the displayed attachment.
  doc.addEventListener("click", function(e){
    if (e.target.closest("[data-native-verify],[data-pdf-choose],[data-pdf-forget],[data-pdf-page]")) {
      notify("请在 Windows 或 Android 应用中使用此功能。");
    }
    var save=e.target.closest("[data-save-path]");
    if (save) {
      var a=el("a");
      a.download=save.dataset.saveName;
      a.href=root+save.dataset.savePath;
      a.click();
    }
  });
  if(page==="home"){
    each(all("a[data-id]"),function(a){if(read("thermo.master."+a.dataset.id,false))a.classList.add("mastered");});
    on("expand","click",function(){
      var t=this.getAttribute("aria-expanded")!=="true";
      each(all(".chapter"),function(d){d.open=t;});this.setAttribute("aria-expanded",String(t));this.textContent=t?"全部收起":"全部展开";
    });
    if(location.hash&&/^#ch\d+$/.test(location.hash)){var chapter=id(location.hash.slice(1));if(chapter){chapter.open=true;chapter.scrollIntoView();}}
  }
  function pinch(frame,img,zoom){
    var scale,width,dist,left,top,cx,cy;
    function gap(e){return Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);}
    frame.addEventListener("touchstart",function(e){
      if(e.touches.length!==2)return;e.preventDefault();dist=gap(e);width=img.clientWidth;
      var rect=frame.getBoundingClientRect();cx=(e.touches[0].clientX+e.touches[1].clientX)/2-rect.left;cy=(e.touches[0].clientY+e.touches[1].clientY)/2-rect.top;
      left=frame.scrollLeft+cx;top=frame.scrollTop+cy;
    },{passive:false});
    frame.addEventListener("touchmove",function(e){
      if(!dist||e.touches.length!==2)return;e.preventDefault();
      var w=Math.min(Math.max(img.naturalWidth*2,frame.clientWidth*5),Math.max(frame.clientWidth,width*gap(e)/dist));
      scale=w/width;frame.classList.add("zoom");img.style.width=w+"px";frame.scrollLeft=left*scale-cx;frame.scrollTop=top*scale-cy;zoom.textContent="适应屏幕";
    },{passive:false});
    frame.addEventListener("touchend",function(){dist=0;});
  }
  if(article){
    each(all("p,h3,h4",article),function(p,i){
      if (!/^我的(理解|批注.*|复习记录|记录|问题|推导与批注|一句话理解|最近镜像草图)[：:]?$/.test(p.textContent.trim())||p.closest("details"))return;
      var k="thermo.remark."+page+"."+i, field=el("textarea",null,"answer-field");
      field.setAttribute("aria-label",p.textContent.trim());field.placeholder="在此记录，自动保存在本机";field.value=read(k,"");
      field.classList.toggle("has-answer",!!field.value);field.addEventListener("input",function(){write(k,field.value);field.classList.toggle("has-answer",!!field.value);});p.insertAdjacentElement("afterend",field);
    });
  }
  function jumpSection(){
    if(!article)return;
    var quick=id("quick");quick.hidden=window.scrollY<450;
  }
  if(article){
    var qbar=el("div");qbar.id="quick";qbar.hidden=true;
    qbar.appendChild(button("目录",function(){id("toc").click();}));
    qbar.appendChild(button("书签",journal));qbar.appendChild(button("回顶",function(){window.scrollTo(0,0);}));
    body.appendChild(qbar);window.addEventListener("scroll",jumpSection,{passive:true});jumpSection();
  }


})();
