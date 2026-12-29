// The home page works like a game's main menu: up and down choose a project, left and right turn its pictures.
// Without this script the names are plain links and the first project stays on screen.
const stage = document.querySelector('.stage');
const names = [...stage.querySelectorAll('.menu a')];
const panels = names.map(name => document.getElementById(name.dataset.panel));
const memory = 'home-menu';
let current = 0;
let waiting;

function choose(index) {
  clearTimeout(waiting);
  if (index === current || !names[index]) return;
  for (const list of [names, panels]) {
    list[current].classList.remove('on');
    list[index].classList.add('on');
  }
  current = index;
  document.body.dataset.tone = names[index].dataset.tone;
  hintPictures();
  try { sessionStorage.setItem(memory, names[index].dataset.panel); } catch { /* Private windows may refuse storage. */ }
}

// The ← → hint only shows where there is more than one picture to turn.
function hintPictures() {
  stage.querySelector('.keys-pictures').style.visibility = panels[current].querySelectorAll('.shots img').length > 1 ? '' : 'hidden';
}

function turn(by) {
  const pictures = [...panels[current].querySelectorAll('.shots img')];
  if (pictures.length < 2) return;
  const from = pictures.findIndex(picture => picture.classList.contains('on'));
  const to = (from + by + pictures.length) % pictures.length;
  pictures[from].classList.remove('on');
  pictures[to].classList.add('on');
  panels[current].querySelector('.pager p').textContent = pictures[to].dataset.caption;
}

names.forEach((name, index) => {
  let touch = false;
  name.addEventListener('focus', () => { if (name.matches(':focus-visible')) choose(index); });
  // A short wait, so crossing the list on the way to the picture does not change the choice.
  name.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') waiting = setTimeout(choose, 110, index);
  });
  name.addEventListener('pointerleave', () => clearTimeout(waiting));
  name.addEventListener('pointerdown', event => { touch = event.pointerType !== 'mouse'; });
  // On a touch screen the first tap shows the project and the second one opens it.
  name.addEventListener('click', event => {
    if (touch && index !== current) { event.preventDefault(); choose(index); }
    touch = false;
  });
});

stage.addEventListener('click', event => {
  const button = event.target.closest('[data-turn]');
  if (button) turn(Number(button.dataset.turn));
});

addEventListener('keydown', event => {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const active = document.activeElement;
  const inMenu = names.includes(active);
  // Leave the arrow keys alone once the visitor has moved on to another control or scrolled down.
  if (!inMenu && !(active === document.body && scrollY < 80) && !active.dataset?.turn) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    turn(event.key === 'ArrowLeft' ? -1 : 1);
  } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !active.dataset?.turn) {
    const next = current + (event.key === 'ArrowUp' ? -1 : 1);
    if (!names[next]) return; // Past the last name, the page scrolls as usual.
    event.preventDefault();
    choose(next);
    names[next].focus({ preventScroll: true });
  } else if (event.key === 'Enter' && active === document.body) {
    names[current].click();
  }
});

stage.querySelectorAll('[data-turn], .keys').forEach(part => { part.hidden = false; });
hintPictures();
try { choose(names.findIndex(name => name.dataset.panel === sessionStorage.getItem(memory))); } catch { /* Start with the first project. */ }
