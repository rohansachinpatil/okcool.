
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const mix = (from, to, progress) => from + (to - from) * progress;
const ease = t => t * t * (3 - 2 * t);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const tiers = {
  A: { label:'10–15k followers', prices:{1:5000,3:10000,5:15000} },
  B: { label:'25k+ followers', prices:{1:10000,3:20000,5:25000} }
};
$('.rate-card tbody').innerHTML=Object.entries(tiers).map(([key,group])=>{
 const cells=Object.entries(group.prices).map(([qty,price])=>
   `<td><a href="#build" data-pre="ugc" data-audience="${key}" data-quantity="${qty}" aria-label="${qty} reels, ${group.label}, ₹${price}">₹${price/1000}k</a></td>`).join('');
 return `<tr><th scope="row">${group.label.split(' ')[0]}</th>${cells}</tr>`;
}).join('');
const services = [
  {id:'web', label:'Website + domain', detail:'Mobile-first site, domain and SEO setup.', price:'₹4,999'},
  {id:'ads', label:'Meta ads + automation', detail:'Lead-gen ads and inbox, comment and reply automation. Website included.', price:'₹7,999/mo'},
  {id:'ugc', label:'UGC creator reels', detail:'Creator-led reels for your brand.', price:'from ₹5,000'},
  {id:'soc', label:'Social posts + reels', detail:'Posts, reels and stories.', price:'on request'}
];
let selected = new Set(['ads']);
let tier = 'A';
let count = 3;
const money = amount => '₹' + amount.toLocaleString('en-IN');
const opts = $('#opts');

function renderPackage() {
  opts.innerHTML = services.map(service => {
    const on = selected.has(service.id);
    const choices = service.id === 'ugc' && on ?
      `<div class="sub2"><div class="choices" role="group" aria-label="Follower tier">${Object.entries(tiers).map(([id, selectedTier]) =>
        `<button type="button" class="ch" data-tier="${id}" aria-pressed="${tier === id}">${selectedTier.label}</button>`).join('')}</div>
      <div class="choices" role="group" aria-label="Reel quantity">${[1, 3, 5].map(quantity =>
        `<button type="button" class="ch" data-count="${quantity}" aria-pressed="${count === quantity}">${quantity} reel${quantity === 1 ? '' : 's'} · ${money(tiers[tier].prices[quantity])}</button>`).join('')}</div></div>` : '';
    return `<div class="opt ${on ? 'on' : ''}"><button type="button" class="opt-control" data-service="${service.id}" aria-pressed="${on}">
      <span class="opt-title">${service.label}<span class="tick" aria-hidden="true">${on ? '✓' : ''}</span></span>
      <span class="opt-description">${service.detail}</span><span class="opt-price">${service.price}</span>
      </button>${choices}</div>`;
  }).join('');

  const web = selected.has('web');
  const ads = selected.has('ads');
  const social = selected.has('soc');
  const full = web && ads && social;
  const quote = social && !full;
  const lines = [];
  const message = [];
  let total = 0;
  function add(label, amount, text = '') {
    lines.push([label, amount]);
    total += typeof amount === 'number' ? amount : 0;
    if (text) message.push(text);
  }
  if (full) {
    add('Full package · website, ads, 3 reels, 6 posts and stories', 29999, 'Full package ₹29,999');
  } else {
    if (ads) {
      add('Meta ads + automation', 7999, 'Meta ads + automation ₹7,999/mo');
      add(web ? 'Website + domain (included with ads)' : 'Website (complimentary)', 0, 'included website');
    } else if (web) add('Website + domain', 4999, 'Website + domain ₹4,999');
    if (quote) add('Social posts + reels', 'quote', 'social posts + reels (quote)');
  }
  if (selected.has('ugc')) {
    const price = tiers[tier].prices[count];
    const title = `${count} UGC reel${count === 1 ? '' : 's'} · ${tiers[tier].label}`;
    add(title, price, `${title} ${money(price)}`);
  }
  $('#lines').innerHTML = lines.length ? lines.map(([label, amount]) =>
    `<div class="line"><span>${label}</span><b>${amount === 'quote' ? 'Quote' : amount === 0 ? 'Included' : money(amount)}</b></div>`).join('') : '<p>Pick a service to start.</p>';
  $('#tot').textContent = money(total) + (quote ? ' +' : '');
  $('#note').textContent = (ads && !full ? 'Includes the first month of Meta ads. Save ₹4,000/mo with winter pricing. ' : '') +
    (quote ? 'Social content is priced after a quick chat.' : '');

  const nudge = $('#nudge');
  const suggestion = web && !ads ? 'Add Meta ads for ₹3,000 more and the website becomes complimentary.'
    : web && ads && !social ? 'Add social content to unlock the ₹29,999 full package.' : '';
  nudge.hidden = !suggestion;
  nudge.textContent = suggestion;
  const text = message.length ?
    `Hi ok cool! I’d like: ${message.join(', ')}. Package estimate: ${money(total)}${quote ? ' + social quote' : ''}.` :
    'Hi ok cool! I’d like to talk about a project.';
  $('#wa').href = 'https://wa.me/919665911192?text=' + encodeURIComponent(text);
}

opts.addEventListener('click', event => {
  const option = event.target.closest('button');
  if (!option) return;
  const { service, tier: newTier, count: newCount } = option.dataset;
  let focus;
  if (service) {
    if (selected.has(service)) selected.delete(service);
    else selected.add(service);
    focus = `[data-service="${service}"]`;
  } else if (newTier) {
    tier = newTier;
    focus = `[data-tier="${tier}"]`;
  } else {
    count = Number(newCount);
    focus = `[data-count="${count}"]`;
  }
  renderPackage();
  opts.querySelector(focus).focus({preventScroll:true});
});


for (const button of $$('.snow-button')) {
  const grain = document.createElement('span');
  grain.className = 'snow-flakes';
  grain.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 9; i++) {
    const flake = document.createElement('i');
    flake.style.setProperty('--flake-x', `${(17 * i + 9) % 97}%`);
    flake.style.setProperty('--flake-r', `${1.2 + ((i * 7) % 5) * .24}px`);
    flake.style.setProperty('--flake-delay', `${(67 * i) % 310}ms`);
    grain.append(flake);
  }
  button.append(grain);
}

const home = $('#home');
const builderView = $('#build');
const cards = $$('.offer-card');
const offer = $('#offers');
const offerButtons = $$('[data-offer]');
const flip = $('#flip');
const wide = matchMedia('(min-width: 901px) and (min-height: 650px) and (prefers-reduced-motion: no-preference)');
const about = $('#about');
const intro = $('#top');
const gallery = $('.work-gallery');
const animated = $$('.service, .work-scene, .faq-scene');
const panel = $('.about-layout');
const copy = $('.about-copy');
const letters = [];
for (const line of [$('#about-title'), $('.about-copy p:last-child')]) {
  const original = line.textContent.trim();
  line.setAttribute('aria-label', original);
  line.replaceChildren();
  for (const word of original.split(' ')) {
    const group = document.createElement('span');
    group.className = 'token';
    group.setAttribute('aria-hidden','true');
    for (const char of word) {
      const glyph = document.createElement('span');
      glyph.textContent = char;
      group.append(glyph);
      letters.push(glyph);
    }
    line.append(group,' ');
  }
}
function fitStatement() {
  if (home.hidden) return;
  let low=12, high=Math.min(innerWidth*.126,innerHeight*.155);
  const room=panel.clientHeight-$('.site-header').offsetHeight-24;
  for(let n=0;n<9;n++){
    const size=(low+high)/2;
    copy.style.fontSize=size+'px';
    if(copy.offsetHeight>room || copy.scrollWidth>copy.clientWidth+1) high=size;
    else low=size;
  }
  copy.style.fontSize=low+'px';
}
new ResizeObserver(()=>{fitStatement();queue()}).observe(panel);
document.fonts.ready.then(()=>{fitStatement();queue()});
const movie = $('[data-walk]');
movie.onloadeddata=()=>{movie.parentElement.classList.add('has-film')};
movie.onerror=()=>movie.parentElement.classList.remove('has-film');
intro.ondragover=e=>e.preventDefault();
intro.ondrop=e=>{
 e.preventDefault();
 const file=e.dataTransfer.files[0];
 if(!file?.type.startsWith('video/'))return;
 if(movie.src.startsWith('blob:'))URL.revokeObjectURL(movie.src);
 movie.src=URL.createObjectURL(file);
};
let previousLetter=-1;

let cardFrame = -1;
let homeY = 0;
let raf = 0;

function renderCard(frame) {
  if (frame === cardFrame) return;
  cardFrame = frame;
  const index = Math.floor(frame / 2);
  const reversed = frame % 2 !== 0;
  cards.forEach((card, i) => {
    const delta = i - index;
    const active = delta === 0;
    card.toggleAttribute('data-show', active);
    card.toggleAttribute('data-current', active);
    card.inert = !active;
    card.style.setProperty('--flip-angle', active && reversed ? '180deg' : '0deg');
    card.style.setProperty('--deck-x', `${delta * 13}px`);
    card.style.setProperty('--deck-r', `${delta * -5}deg`);
    card.style.setProperty('--deck-s', 1 - Math.abs(delta) * .025);
    card.style.setProperty('--deck-layer', cards.length - delta);
    card.querySelector('.card-front').inert = !active || reversed;
    card.querySelector('.card-back').inert = !active || !reversed;
  });
  offerButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  flip.setAttribute('aria-pressed', String(reversed));
  $('#deck').dataset.index = '0'+(index+1)+' / 03';
  flip.firstChild.nodeValue = reversed ? 'Show price ' : 'Flip for details ';
}

function selectCard(frame) {
  renderCard(frame);
  if (wide.matches) {
    const top = offer.getBoundingClientRect().top + scrollY;
    const pinHeight = $('.offer-pin').offsetHeight;
    const available = Math.max(1, offer.offsetHeight - pinHeight);
    scrollTo({top:top - $('.site-header').offsetHeight + ((frame + .5) / 6) * available,behavior:'instant'});
  }
}

for (const button of offerButtons) button.addEventListener('click', () => selectCard(Number(button.dataset.offer) * 2));
flip.addEventListener('click', () => selectCard(cardFrame % 2 === 0 ? cardFrame + 1 : cardFrame - 1));

function update() {
  raf = 0;
  $('.site-header').classList.toggle('scrolled',scrollY>30 || home.hidden);
  if (home.hidden) return;
  const height = innerHeight;
  const top = about.getBoundingClientRect().top;
  const distance=about.offsetHeight-panel.offsetHeight;
  const progress = reducedMotion.matches ? 1 : clamp(-top / Math.max(1,distance*.88));
  const canAnimate = !reducedMotion.matches;
  for(const el of [$(".rush"),$("#services")]) {const r=el.getBoundingClientRect();el.style.setProperty("--run",canAnimate?clamp((height-r.top)/(r.height+height*.55)):1)}
  intro.style.setProperty("--step",canAnimate?Math.abs(Math.sin(scrollY/44)):0);intro.style.setProperty("--stride",canAnimate?Math.sin(scrollY/44):0);
  $('.ribbon-pass').style.setProperty('--about-run',canAnimate?clamp(1-top/height):0);
  about.style.setProperty('--land',progress===1&&canAnimate?1:0);
  const index = Math.floor(progress*(letters.length+7));
  if(index!==previousLetter){
    letters.forEach((letter,i)=>{
      const d=index-i;
      const next=d>7?'done':d>0?'flash'+Math.ceil(d/3):'';
      if(letter.className!==next)letter.className=next;
    });
    previousLetter=index;
  }
  intro.style.setProperty('--hero-scroll', canAnimate ? clamp(scrollY / height) : 0);
  for (const element of animated) {
    const entrance = 1 - clamp((height - element.getBoundingClientRect().top) / (height * .38));
    element.style.setProperty('--entry', canAnimate ? entrance : 0);
  }
  if (wide.matches && canAnimate) {
    const progress = clamp((height * .84 - gallery.getBoundingClientRect().top) / (height * .68));
    gallery.style.setProperty('--strip-slide', `${(1 - progress) * 4}vw`);
  }
  if (wide.matches) {
    const distance = $('.site-header').offsetHeight - offer.getBoundingClientRect().top;
    const available = offer.offsetHeight - $('.offer-pin').offsetHeight;
    const frame = Math.min(5, Math.floor(clamp(distance / Math.max(available, 1)) * 6));
    renderCard(frame);
  }
}

function queue() {
  if (!raf) raf = requestAnimationFrame(update);
}
addEventListener('scroll', queue, {passive:true});
addEventListener('resize', queue);

const reel = $('#reel-play');
reel.addEventListener('click', () => {
  const playing = reel.closest('.ad-phone').classList.toggle('playing');
  reel.setAttribute('aria-pressed', String(playing));
  reel.setAttribute('aria-label', playing ? 'Pause sample reel' : 'Play sample reel');
});
for (const rail of $$('[data-gallery]')) {
  rail.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const step = rail.children[1].offsetLeft - rail.children[0].offsetLeft;
    const position = event.key === 'Home' ? 0 : event.key === 'End' ? rail.scrollWidth :
      rail.scrollLeft + (event.key === 'ArrowRight' ? step : -step);
    rail.scrollTo({left:position,behavior:reducedMotion.matches ? 'instant' : 'smooth'});
  });
}

function goTo(target, smooth) {
  if (target === 'return') scrollTo(0,homeY);
  else if (target === 'top' || !target) scrollTo(0,0);
  else document.getElementById(target)?.scrollIntoView({behavior:smooth && !reducedMotion.matches ? 'smooth' : 'instant'});
}
function route(hash, smooth = false) {
  if (hash === 'build') {
    if (!home.hidden) homeY = scrollY;
    home.hidden = true;
    builderView.hidden = false;
    $('#back-to-film').href = '#return';
    renderPackage();
    scrollTo(0,0);
    $('#build-title').focus({preventScroll:true});
    return;
  }
  const cameBack = home.hidden;
  builderView.hidden = true;
  home.hidden = false;
  goTo(cameBack && !hash ? 'return' : hash, smooth && !cameBack);
  queue();
}
const menuButton = $('.menu-trigger');
function setMenu(open){
 menuButton.setAttribute('aria-expanded',String(open));
 menuButton.textContent=open?'Close':'Menu';
 $('#nav').classList.toggle('expanded',open);
}
menuButton.onclick=()=>setMenu(menuButton.getAttribute('aria-expanded')!=='true');
document.addEventListener('keydown',e=>{
 if(e.key==='Escape' && $('#nav').classList.contains('expanded')){setMenu(false);menuButton.focus()}
});
document.addEventListener('click', event => {
  if(!menuButton.contains(event.target))setMenu(false);
  const button = event.target.closest('[data-next]');
  const link = event.target.closest('a[href^="#"]');
  if (!button && !link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const hash = button ? 'about' : link.hash.slice(1);
  if (!['return','build'].includes(hash) && !document.getElementById(hash)) return;
  event.preventDefault();
  if (link?.dataset.pre) selected = new Set(link.dataset.pre.split(','));
  if(link?.dataset.audience){tier=link.dataset.audience;count=Number(link.dataset.quantity)}
  if (hash === 'return') history.replaceState(null,'',location.pathname + location.search);
  else if (location.hash !== '#' + hash) history.pushState(null,'','#' + hash);
  route(hash,true);
});
addEventListener('hashchange', () => route(location.hash.slice(1)));
renderCard(0);
document.body.classList.add('ready');
route(location.hash.slice(1));
for(const el of $$('.tags span')){
 el.onpointerdown=e=>{
  el.setPointerCapture(e.pointerId)
  const x=e.clientX-(parseFloat(el.style.getPropertyValue('--dx'))||0),y=e.clientY-(parseFloat(el.style.getPropertyValue('--dy'))||0)
  el.onpointermove=m=>{
   el.style.setProperty('--dx',m.clientX-x+'px')
   el.style.setProperty('--dy',m.clientY-y+'px')
  }
  el.onlostpointercapture=()=>el.onpointermove=null
 }
}
let current=0
const briefCards=$$('.brief-stack article')
function changeBrief(dir){
 const old=briefCards[current]
 current=(current+dir+briefCards.length)%briefCards.length
 briefCards.forEach((card,i)=>{
  const pos=(i-current+briefCards.length)%briefCards.length
  card.style.zIndex=4-pos
  card.style.setProperty('--tilt',[0,-5,6,-2][pos]+'deg')
  card.setAttribute('aria-hidden',pos!==0)
 })
 if(dir&&!reducedMotion.matches)old.animate([{transform:'none',zIndex:6},{transform:'translateX('+(-dir*95)+'%) rotate(-14deg)',zIndex:6,offset:.48},{zIndex:0,offset:.51},{transform:'none',zIndex:0}],{duration:550})
 $('.brief-controls output').textContent=(current+1)+' / '+briefCards.length
}
changeBrief(0)
$('.brief-stack').onclick=()=>changeBrief(1)
$$('.brief-controls button').forEach((b,i)=>b.onclick=()=>changeBrief(i?1:-1))

const viewer = $('#viewer');
const preview = $('#view-img');
let images=[], slide=0, touchX;
function viewSlide(n){
 slide=(n+images.length)%images.length;
 preview.alt=$('#view-title').textContent+' — design '+(slide+1);
 preview.src=images[slide];
 $('#viewer output').textContent=(slide+1)+' / '+images.length;
}
for(const project of $$('.project')){
 project.onclick=()=>{
   images=project.dataset.pics.split('|');
   $('#view-title').textContent=project.dataset.title;
   viewSlide(0);
   viewer.showModal();
 };
}
$('.view-head button').onclick=()=>viewer.close();
$('.view-foot button:first-child').onclick=()=>viewSlide(slide-1);
$('.view-foot button:last-child').onclick=()=>viewSlide(slide+1);
viewer.onkeydown=e=>{
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault();viewSlide(slide+(e.key==='ArrowLeft'?-1:1));
 }
};
viewer.onclick=e=>{if(e.target===viewer)viewer.close()};
preview.ontouchstart=e=>{touchX=e.touches[0].clientX};
preview.ontouchend=e=>{
 const dx=e.changedTouches[0].clientX-touchX;
 if(Math.abs(dx)>48)viewSlide(slide+(dx<0?1:-1));
};

