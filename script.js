/* ===== CONFIG: edit these ===== */
const WHATSAPP_CONFIG = {
  audioDropNumber: "27761321500",   // Replace with WhatsApp number for cover art, audio/ 
  defaultMessage: "Hi, I'm submitting my track/beat and cover art from the app:"
};
const API_URL = "https://script.google.com/macros/s/AKfycbzXde-yohpvQrqdle9zfvuqV6mBBDwjaQMn8WMcuvEpnuw1JhgBnKGADUBxdbCH_jqbXg/exec";

/* ===== API CONTRACT (match this in your Apps Script) =====
   GET  ?action=getTracks -> [ {id,title,artist,genre,coverUrl,audioUrl,votes} ]  (or {tracks:[...]})
   POST JSON body {action:"vote"|"play", id}
   POST JSON body {action:"submit", artist,title,genre,role,audioUrl,coverUrl,contact}
   POST reply: {success:true}  or  {success:false, error:"reason"}
   Bodies are sent as text/plain so the browser skips the CORS preflight,
   which Apps Script can't answer. Read them with JSON.parse(e.postData.contents). */

const $ = id => document.getElementById(id);
const store = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};
let tracks = [], tab = "chart", status = "loading", current = null, creator = store.get("mt_creator");
let voted; try{ voted = new Set(JSON.parse(store.get("mt_voted")) || []); }catch(e){ voted = new Set(); }
const played = new Set();

async function request(url, options){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try{
    const res = await fetch(url, {...options, signal:ctrl.signal, redirect:"follow"});
    if(!res.ok) throw new Error("Server error " + res.status);
    const data = await res.json();
    if(data && (data.success === false || data.ok === false || data.status === "error" || data.error))
      throw new Error(data.error || data.message || "Request refused");
    return data;
  } finally { clearTimeout(timer); }
}
const post = body => request(API_URL, {method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body:JSON.stringify(body)});

/* Accept different column names, e.g. "Track Title", "track_title", "title" */
function normalise(row, i){
  const r = {};
  for(const k in row) r[k.toLowerCase().replace(/[^a-z]/g,"")] = row[k];
  const pick = (...keys) => { for(const k of keys) if(r[k] !== undefined && r[k] !== "") return String(r[k]).trim(); return ""; };
  return {
    id: pick("id","trackid","rowid") || String(i),
    title: pick("title","tracktitle","track","songtitle") || "Untitled",
    artist: pick("artist","artistname","producer","name") || "Unknown artist",
    genre: pick("genre","style"),
    cover: safeUrl(pick("coverurl","cover","coverart","imageurl","image","artwork"), "image"),
    audio: safeUrl(pick("audiourl","audio","audiolink","fileurl","trackurl","url"), "audio"),
    votes: Number(pick("votes","upvotes","votecount")) || 0,
    state: pick("status","approved").toLowerCase()
  };
}

function safeUrl(url, kind){
  if(!/^https?:\/\//i.test(url)) return "";
  const drive = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*?id=)([\w-]+)/);
  if(drive) return kind === "image"
    ? `https://drive.google.com/thumbnail?id=${drive[1]}&sz=w300`
    : `https://drive.google.com/uc?export=download&id=${drive[1]}`;
  return url;
}

async function loadTracks(){
  status = "loading"; render();
  try{
    const data = await request(API_URL + "?action=getTracks&t=" + Date.now());
    const rows = Array.isArray(data) ? data : data.tracks || data.data;
    if(!Array.isArray(rows)) throw new Error("Unexpected reply");
    tracks = rows.map(normalise).filter(t => !["pending","rejected","false","hidden"].includes(t.state));
    status = "ready";
  }catch(e){ console.error(e); status = "error"; }
  render();
}

function el(tag, cls, text){
  const n = document.createElement(tag);
  if(cls) n.className = cls;
  if(text !== undefined) n.textContent = text;
  return n;
}

function card(t, rank){
  const c = el("article", "track" + (current === t.id ? " current" : ""));
  const cover = el("div", "cover", t.title.split(/\s+/).slice(0,2).map(w => w[0]).join("").toUpperCase());
  if(t.cover){
    const img = new Image();
    img.alt = ""; img.loading = "lazy";
    img.onerror = () => img.remove();
    img.src = t.cover;
    cover.append(img);
  }
  const info = el("div");
  info.style.minWidth = 0;
  info.append(el("div","title",t.title), el("div","meta",[t.artist,t.genre].filter(Boolean).join(" • ")));
  const vote = el("button","vote","▲ " + t.votes);
  vote.setAttribute("aria-label", `Upvote ${t.title}, ${t.votes} votes`);
  vote.setAttribute("aria-pressed", voted.has(t.id));
  vote.disabled = voted.has(t.id);
  vote.onclick = () => upvote(t);
  const playing = current === t.id && !$("audio").paused;
  const play = el("button","play", playing ? "Pause" : "Play");
  play.onclick = () => togglePlay(t);
  c.append(el("span","rank","#" + rank), cover, info, vote, play);
  return c;
}

/* Ranks are fixed when the list loads or you switch tabs, so cards don't jump mid-tap */
let order = [];
function reorder(){ order = []; render(); }

function render(){
  $("count").textContent = status === "ready" ? tracks.length : "–";
  $("listView").hidden = tab === "submit";
  $("submitView").hidden = tab !== "submit";
  $("loginForm").hidden = !!creator;
  $("creator").hidden = !creator;
  $("who").textContent = creator ? "Signed in as " + creator : "";
  $("listTitle").textContent = tab === "chart" ? "Top Tracks This Week" : "All Tracks";
  const list = $("list");
  list.replaceChildren();
  if(status === "loading") return list.append(el("div","state","Loading tracks…"));
  if(status === "error"){
    const box = el("div","state","Couldn't load tracks. Check your connection and try again.");
    const retry = el("button","","Try again"); retry.onclick = loadTracks;
    box.append(el("br"), retry);
    return list.append(box);
  }  if(!tracks.length) return list.append(el("div","state","No tracks yet. Artists can add the first one under Submit."));
  if(!order.length){
    const sorted = tab === "chart"
      ? [...tracks].sort((a,b) => b.votes - a.votes).slice(0,10)
      : [...tracks].reverse();   // newest sheet rows first
    order = sorted.map(t => t.id);
  }
  order.forEach((id,i) => { const t = tracks.find(x => x.id === id); if(t) list.append(card(t, i+1)); });
}

async function upvote(t){
  if(voted.has(t.id)) return;
  voted.add(t.id); t.votes++; render();
  try{
    await post({action:"vote", id:t.id});
    store.set("mt_voted", JSON.stringify([...voted]));
  }catch(e){
    voted.delete(t.id); t.votes--; render();
    alert("Your vote didn't save. Please try again.");
  }
}

const audio = $("audio");
function togglePlay(t){
  if(current === t.id && !audio.error){
    if(audio.paused) audio.play().catch(() => {}); else audio.pause();
    return;
  }
  current = t.id;
  $("player").hidden = false;
  document.body.classList.add("playing");
  $("nowTitle").textContent = t.title;
  $("nowMeta").textContent = t.artist;
  $("playerMsg").textContent = "";
  if(!t.audio){
    audio.removeAttribute("src"); audio.load();
    $("playerMsg").textContent = "This track has no audio link yet.";
  }else{
    audio.src = t.audio;
    audio.play().catch(() => {});
  }
  render();
}
audio.addEventListener("play", () => {
  render();
  if(current !== null && !played.has(current)){
    played.add(current);
    post({action:"play", id:current}).catch(e => console.warn("Play not logged", e));
  }
});
audio.addEventListener("pause", render);
audio.addEventListener("error", () => {
  const t = tracks.find(x => x.id === current);
  if(!t || !t.audio) return;
  const link = el("a","","Open the file instead");
  link.href = t.audio; link.target = "_blank"; link.rel = "noopener";
  $("playerMsg").replaceChildren("Couldn't play this here. ", link);
});
$("closePlayer").onclick = () => {
  audio.pause(); current = null;
  $("player").hidden = true;
  document.body.classList.remove("playing");
  render();
};

document.querySelectorAll("nav button").forEach(b => b.onclick = () => {
  tab = b.dataset.tab;
  document.querySelectorAll("nav button").forEach(x => x.setAttribute("aria-selected", x === b));
  reorder();
});

$("loginForm").onsubmit = e => {
  e.preventDefault();
  const v = $("contact").value.trim();
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const isPhone = /^(\+27|27|0)[1-8]\d{8}$/.test(v.replace(/[\s()-]/g,""));
  if(!isEmail && !isPhone){ $("loginMsg").textContent = "Enter a valid email or South African phone number."; return; }
  $("loginMsg").textContent = "";
  creator = v; store.set("mt_creator", v); render(); updateWhatsApp();
};
$("logout").onclick = () => { creator = null; store.del("mt_creator"); $("trackForm").reset(); $("formMsg").textContent = ""; render(); };

 function updateWhatsApp(){
  const f = $("trackForm").elements;
  const text = [
    WHATSAPP_CONFIG.defaultMessage,
    "Contact: " + (creator || "-"),
    "Track title: " + (f.title.value.trim() || "-"),
    "Artist/producer: " + (f.artist.value.trim() || "-"),
    "",
    "Reminder: attach BOTH the audio/beat and the cover art in this chat."
  ].join("\n");

  // Uses dropNumber, or the old two settings if they're still filled in
  const num = [WHATSAPP_CONFIG.dropNumber, WHATSAPP_CONFIG.audioDropNumber, WHATSAPP_CONFIG.coverDropNumber]
    .map(n => String(n || "").replace(/[\s()+-]/g,"").replace(/^0/,"27"))
    .find(n => /^\d{10,15}$/.test(n));

  const a = $("waDrop");
  if(num){
    a.href = `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
    a.onclick = null;
  }else{
    a.href = "#";
    a.onclick = e => { e.preventDefault(); $("waMsg").textContent = "WhatsApp drop-off isn't set up yet."; };
  }
}
$("trackForm").addEventListener("input", updateWhatsApp);

$("trackForm").onsubmit = async e => {
  e.preventDefault();
  const form = e.target, btn = $("sendBtn"), msg = $("formMsg");
  const data = Object.fromEntries(new FormData(form));
  btn.disabled = true; btn.textContent = "Submitting…"; msg.textContent = ""; msg.className = "msg";
  try{
    await post({action:"submit", ...data, contact:creator});
    updateWhatsApp();   // keep the track name in the WhatsApp message
    form.reset();
    msg.textContent = "Track submitted. Now send your files on WhatsApp below.";
  }catch(err){
    msg.className = "msg error";
    msg.textContent = "Couldn't confirm your submission. Your details are still here, so you can try again.";
  }
  btn.disabled = false; btn.textContent = "Submit track";
};

updateWhatsApp();
loadTracks();
