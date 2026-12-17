(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const DB_NAME = "bookshelf-db", STORE = "books";
  const colors = ["#78543b","#52616a","#765b6c","#66704f","#8a603f","#465b51","#806b4b","#5c526f"];
  let books = [], currentPage = 0, activeBook = null, dragId = null, pdfDoc = null, epubBook = null;
  const dbPromise = new Promise((resolve,reject) => {
    const req = indexedDB.open(DB_NAME,1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE,{keyPath:"id"});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function db(action, value) {
    const db = await dbPromise;
    return new Promise((resolve,reject) => {
      const tx = db.transaction(STORE, action === "getAll" ? "readonly" : "readwrite");
      const store = tx.objectStore(STORE);
      let req = action === "getAll" ? store.getAll() : action === "put" ? store.put(value) : store.delete(value);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const notify = (message) => { $("toast").textContent=message; $("toast").classList.add("show"); setTimeout(()=>$("toast").classList.remove("show"),2400); };
  const makeId = () => crypto.randomUUID ? crypto.randomUUID() : Date.now()+"-"+Math.random();
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function showView(view) {
    ["recent","library","favorites"].forEach(v => $(v+"View").classList.toggle("hidden",v!==view));
    document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t.dataset.view===view));
    if(view==="library") renderLibrary();
  }
  document.querySelectorAll(".tab").forEach(t=>t.addEventListener("click",()=>showView(t.dataset.view)));
  $("importButton").addEventListener("click",()=>$("fileInput").click());
  $("fileInput").addEventListener("change",async e=>{
    const files=[...e.target.files]; e.target.value="";
    for(const file of files) await importBook(file);
  });
  async function getCover(file,type) {
    try {
      if(type==="pdf" && window.pdfjsLib){
        pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        const doc=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
        const page=await doc.getPage(1), viewport=page.getViewport({scale:0.65});
        const canvas=document.createElement("canvas"); canvas.width=viewport.width; canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
        return canvas.toDataURL("image/jpeg",.78);
      }
      if(type==="epub" && window.ePub){
        const book=ePub(await file.arrayBuffer()); await book.ready;
        const cover=await book.coverUrl();
        if(cover){const response=await fetch(cover);const blob=await response.blob();return await blobToDataUrl(blob);}
      }
    } catch(err){ console.warn("Não foi possível extrair a capa:",err); }
    return "";
  }
  function blobToDataUrl(blob){return new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>resolve("");r.readAsDataURL(blob);});}
  async function importBook(file) {
    const ext=file.name.split(".").pop().toLowerCase();
    if(!["pdf","epub"].includes(ext)){notify("Formato não suportado. Escolha PDF ou EPUB.");return;}
    const book={id:makeId(),name:file.name.replace(/\.(pdf|epub)$/i,""),type:ext,data:await file.arrayBuffer(),cover:"",favorite:false,favoriteOrder:null,lastOpened:0,progress:0,color:colors[books.length%colors.length]};
    book.cover=await getCover(file,ext);
    books.push(book);
    try{await db("put",book);notify("Livro adicionado à biblioteca.");}
    catch(err){books.pop();notify("Não foi possível guardar o arquivo neste dispositivo.");console.error(err);return;}
    renderAll();
  }
  function bookMarkup(book,slot) {
    if(!book) return `<div class="book-card empty-slot" data-slot="${slot}" aria-label="Espaço vazio"></div>`;
    const cover=book.cover ? `<img class="book-cover" src="${book.cover}" alt="Capa de ${escapeHtml(book.name)}">` : `<div class="book-spine" style="--cover:${book.color}"><span>${escapeHtml(book.name)}</span></div>`;
    const spine=book.cover ? `<div class="book-spine" style="--cover:${book.color}"><img src="${book.cover}" alt=""><span>${escapeHtml(book.name)}</span></div>` : cover;
    return `<article class="book-card" draggable="true" data-id="${book.id}" tabindex="0" aria-label="${escapeHtml(book.name)}">
      ${spine}
      <div class="book-actions"><button class="mini-btn favorite-toggle" title="Favorito" aria-label="Favoritar">${book.favorite?"★":"☆"}</button></div>
      <span class="book-title">${escapeHtml(book.name)}</span>
    </article>`;
  }
  function wireShelf(root) {
    root.querySelectorAll(".book-card[data-id]").forEach(card=>{
      card.addEventListener("click",e=>{if(e.target.closest("button"))return;openBook(card.dataset.id);});
      card.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openBook(card.dataset.id);}});
      card.addEventListener("dragstart",e=>{dragId=card.dataset.id;e.dataTransfer.setData("text/plain",dragId);});
      card.addEventListener("dragover",e=>e.preventDefault());
      card.addEventListener("drop",e=>{e.preventDefault();const target=card.dataset.id;if(dragId&&target&&dragId!==target)moveFavorite(dragId,target);});
    });
    root.querySelectorAll(".empty-slot").forEach(slot=>{
      slot.addEventListener("dragover",e=>e.preventDefault());
      slot.addEventListener("drop",e=>{e.preventDefault();const id=e.dataTransfer.getData("text/plain")||dragId;if(id)moveToEmptyFavoriteSlot(id,Number(slot.dataset.slot));});
    });
    root.querySelectorAll(".favorite-toggle").forEach(btn=>btn.addEventListener("click",async e=>{
      e.stopPropagation();const id=btn.closest("[data-id]").dataset.id,b=books.find(x=>x.id===id);
      if(!b.favorite && books.filter(x=>x.favorite).length>=24){notify("A estante de favoritos já tem 24 livros.");return;}
      b.favorite=!b.favorite;b.favoriteOrder=b.favorite?nextFavoriteOrder():null;await db("put",b);renderAll();
    }));
  }
  function nextFavoriteOrder(){const used=books.filter(b=>b.favorite).map(b=>b.favoriteOrder??-1);for(let i=0;i<24;i++)if(!used.includes(i))return i;return 23;}
  function renderRecent(){
    const recent=[...books].filter(b=>b.lastOpened).sort((a,b)=>b.lastOpened-a.lastOpened).slice(0,24);
    $("recentShelf").innerHTML=Array.from({length:24},(_,i)=>bookMarkup(recent[i],i)).join("");
    $("recentEmpty").classList.toggle("hidden",recent.length>0);$("recentCount").textContent=`${recent.length} livros`;wireShelf($("recentShelf"));
  }
  function renderFavorites(){
    const fav=books.filter(b=>b.favorite).sort((a,b)=>(a.favoriteOrder??99)-(b.favoriteOrder??99));
    const slots=Array(24).fill(null);fav.forEach((b,i)=>slots[Math.max(0,Math.min(23,b.favoriteOrder??i))]=b);
    $("favoriteShelf").innerHTML=slots.map((b,i)=>bookMarkup(b,i)).join("");
    $("favoriteEmpty").classList.toggle("hidden",fav.length>0);$("favoriteCount").textContent=`${fav.length}/24`;wireShelf($("favoriteShelf"));
  }
  function renderLibrary(){
    const filtered=books.filter(b=>b.name.toLowerCase().includes($("searchInput").value.toLowerCase()));
    const count=Math.max(1,Math.ceil(filtered.length/24));currentPage=Math.min(currentPage,count-1);
    $("libraryTrack").innerHTML=Array.from({length:count},(_,p)=>`<div class="library-page"><div class="book-grid">${Array.from({length:24},(_,i)=>bookMarkup(filtered[p*24+i],i)).join("")}</div></div>`).join("");
    $("libraryCount").textContent=`${filtered.length} livros`; $("libraryEmpty").classList.toggle("hidden",filtered.length>0);
    $("pageLabel").textContent=`Estante ${currentPage+1} de ${count}`;$("prevPage").disabled=currentPage===0;$("nextPage").disabled=currentPage===count-1;
    $("libraryTrack").scrollTo({left:currentPage*($("libraryTrack").clientWidth+22),behavior:"smooth"});
    wireShelf($("libraryTrack"));
  }
  $("prevPage").addEventListener("click",()=>{currentPage=Math.max(0,currentPage-1);renderLibrary();});
  $("nextPage").addEventListener("click",()=>{const max=Math.max(0,Math.ceil(books.filter(b=>b.name.toLowerCase().includes($("searchInput").value.toLowerCase())).length/24)-1);currentPage=Math.min(max,currentPage+1);renderLibrary();});
  $("searchInput").addEventListener("input",()=>{currentPage=0;renderLibrary();});
  async function moveFavorite(sourceId,targetId){
    const a=books.find(b=>b.id===sourceId),b=books.find(b=>b.id===targetId);if(!a||!b)return;
    if(!a.favorite){if(books.filter(x=>x.favorite).length>=24){notify("A estante de favoritos está cheia.");return;}a.favorite=true;a.favoriteOrder=b.favoriteOrder??nextFavoriteOrder();}
    else if(b.favorite){const old=a.favoriteOrder;a.favoriteOrder=b.favoriteOrder;b.favoriteOrder=old;await db("put",b);}
    else {if(books.filter(x=>x.favorite).length>=24){notify("A estante de favoritos está cheia.");return;}b.favorite=true;b.favoriteOrder=a.favoriteOrder;a.favoriteOrder=nextFavoriteOrder();}
    await db("put",a);renderAll();
  }
  async function moveToEmptyFavoriteSlot(id,slot){const b=books.find(x=>x.id===id);if(!b)return;if(!b.favorite&&books.filter(x=>x.favorite).length>=24){notify("A estante de favoritos está cheia.");return;}const occupant=books.find(x=>x.favorite&&x.favoriteOrder===slot);if(occupant&&occupant.id!==id){occupant.favoriteOrder=b.favoriteOrder??nextFavoriteOrder();await db("put",occupant);}b.favorite=true;b.favoriteOrder=slot;await db("put",b);renderAll();}
  async function openBook(id){
    const b=books.find(x=>x.id===id);if(!b)return;activeBook=b;b.lastOpened=Date.now();await db("put",b);renderRecent();
    $("readerTitle").textContent=b.name;$("readerContent").innerHTML="";$("readerDialog").showModal();
    $("readerFavorite").textContent=b.favorite?"★ Remover dos favoritos":"☆ Favoritar";
    if(b.type==="pdf") await openPdf(b); else await openEpub(b);
  }
  async function openPdf(b){
    if(!window.pdfjsLib){$("readerContent").textContent="O leitor de PDF não carregou. Verifique sua conexão.";return;}
    try{
      pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      pdfDoc=await pdfjsLib.getDocument({data:b.data.slice(0)}).promise;
      for(let n=1;n<=pdfDoc.numPages;n++){
        const page=await pdfDoc.getPage(n),scale=Math.min(1.5,780/page.getViewport({scale:1}).width),viewport=page.getViewport({scale});
        const canvas=document.createElement("canvas");canvas.width=viewport.width;canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;$("readerContent").append(canvas);
      }
      $("readerStatus").textContent=`PDF · ${pdfDoc.numPages} páginas`;
    }catch(e){$("readerContent").textContent="Não foi possível abrir este PDF.";console.error(e);}
  }
  async function openEpub(b){
    if(!window.ePub){$("readerContent").textContent="O leitor EPUB não carregou. Verifique sua conexão.";return;}
    try{epubBook=ePub(b.data.slice(0));const div=document.createElement("div");div.id="epubViewer";$("readerContent").append(div);await epubBook.renderTo(div,{width:"100%",height:"100%",flow:"paginated"}).display();$("readerStatus").textContent="EPUB · navegue pelas páginas do livro.";}
    catch(e){$("readerContent").textContent="Não foi possível abrir este EPUB.";console.error(e);}
  }
  $("closeReader").addEventListener("click",()=>{$("readerDialog").close();if(epubBook){epubBook.destroy();epubBook=null;}pdfDoc=null;});
  $("readerFavorite").addEventListener("click",async()=>{if(!activeBook)return;if(!activeBook.favorite&&books.filter(b=>b.favorite).length>=24){notify("A estante de favoritos está cheia.");return;}activeBook.favorite=!activeBook.favorite;activeBook.favoriteOrder=activeBook.favorite?nextFavoriteOrder():null;await db("put",activeBook);$("readerFavorite").textContent=activeBook.favorite?"★ Remover dos favoritos":"☆ Favoritar";renderAll();});
  function renderAll(){renderRecent();renderFavorites();renderLibrary();}
  async function init(){
    try{books=await db("getAll");}catch(e){notify("Seu navegador não permite armazenamento local.");}
    renderAll();
  }
  init();
})();