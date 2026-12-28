// Every game on the site. Add an entry here and it shows up on the Games page and in the Games part of the home menu.
// `play` starts the game, `about` is its own page (optional). The first shot is the one on the Games page.
export const games = [
  {
    name: 'Skate Scape',
    kind: 'Unofficial fan project',
    play: '/skate-scape/',
    about: '/projects/skate-scape/',
    text: 'A 3D skateboarding sandbox set in Gielinor. Ollie, flip, grind and chain combos through Lumbridge, then save your best 20 seconds as a video.',
    facts: [['Play with', 'Touch, keyboard or gamepad'], ['Runs in', 'Chrome, Edge, Firefox, Safari'], ['First visit', '25 MB on phones, 95 MB on computers']],
    shots: [
      { src: '/assets/screenshots/skate-scape.webp', width: 1440, height: 900, alt: 'A skateboarder rides along a gravel path in the castle courtyard', caption: 'Rolling through Lumbridge' },
      { src: '/assets/screenshots/skate-scape-session.webp', width: 1440, height: 900, alt: 'A skateboarder in mid-trick on the edge of the castle fountain', caption: 'Riding the fountain wall' },
    ],
  },
];

const picture = ({ src, width, height, alt }, attributes) => `<img src="${src}" width="${width}" height="${height}" alt="${alt}" ${attributes} decoding="async">`;

// The pictures of all games, one after the other, for the panel on the home page.
export function renderGameShots() {
  const shots = games.flatMap(game => game.shots.map(shot => ({ ...shot, caption: `${game.name}: ${shot.caption}` })));
  const images = shots.map((shot, index) => picture(shot, `${index ? '' : 'class="on" '}data-caption="${shot.caption}" loading="lazy"`)).join('');
  const turn = shots.length > 1 ? '<button type="button" data-turn="-1" aria-label="Previous picture" hidden></button><button type="button" data-turn="1" aria-label="Next picture" hidden></button>' : '';
  return `<div class="shots">${images}</div><div class="pager"><p>${shots[0].caption}</p>${turn}</div>`;
}

export const renderGameNames = () => games.map(game => `<a href="${game.about || game.play}">${game.name}</a>`).join(', ');

export function renderGameList() {
  return `<ul class="game-list">${games.map((game, index) => `<li class="game">
    <a class="game-shot" href="${game.play}" aria-label="Play ${game.name}">${picture(game.shots[0], index ? 'loading="lazy"' : 'fetchpriority="high"')}</a>
    <div class="game-text">
      <h2>${game.name}</h2>
      <p class="game-kind">${game.kind}</p>
      <p>${game.text}</p>
      <dl>${game.facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <div class="hero-actions"><a class="button primary" href="${game.play}">Play ${game.name}</a>${game.about ? `<a class="text-link" href="${game.about}">Controls and details</a>` : ''}</div>
    </div>
  </li>`).join('')}</ul>`;
}
