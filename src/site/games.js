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
  {
    // The finished build lives in public/stoop/. To update it, build the stoop repository and copy its dist folder there.
    name: 'Stoop',
    kind: 'In development, computer only',
    play: '/stoop/',
    text: 'You are a peregrine falcon over Manhattan at sunset. Fold your wings, dive between the towers and pull out just above the taxis. There are eight dive runs, a pigeon hunt and a photo mode.',
    facts: [['Play with', 'Mouse and keyboard, or gamepad'], ['Runs in', 'Chrome or Edge on a computer'], ['Needs', 'A dedicated graphics card for now']],
    shots: [
      { src: '/assets/screenshots/stoop.webp', width: 1440, height: 810, alt: 'A peregrine falcon stands on a roof ledge between office towers in low sunlight', caption: 'Resting above the avenue' },
      { src: '/assets/screenshots/stoop-dive.webp', width: 1440, height: 761, alt: 'The falcon dives head first between two skyscrapers towards a glowing street', caption: 'Diving at 306 km/h' },
    ],
  },
  {
    // The finished build lives in public/kettlefall/. To update it, run `npx vite build --base ./` in the game's folder,
    // copy dist/assets there and put the new file names into public/kettlefall/index.html.
    name: 'Kettlefall',
    kind: 'In German, computer only',
    play: '/kettlefall/',
    text: 'Four teams of enamel kettles fight it out on islands in a sea of tea. Take turns to aim, mind the wind and blow the ground away under the others. Play against friends at one keyboard or against the computer.',
    facts: [['Play with', 'Mouse and keyboard'], ['Runs in', 'A current Chrome or Edge on a computer'], ['Players', '1 to 4, the computer takes the other teams']],
    shots: [
      { src: '/assets/screenshots/kettlefall.webp', width: 1280, height: 800, alt: 'A small teal kettle on a grassy island fires a rocket uphill at an orange kettle', caption: 'Firing uphill' },
      { src: '/assets/screenshots/kettlefall-hit.webp', width: 1440, height: 900, alt: 'An explosion tears a crater into an island under a purple evening sky', caption: 'A hit at dusk' },
    ],
  },
];

const picture = ({ src, width, height, alt }, attributes) => `<img src="${src}" width="${width}" height="${height}" alt="${alt}" ${attributes} decoding="async">`;

// All games next to each other, for the panel on the home page. Pointing at a game shows its second picture.
export function renderGameShots() {
  return `<ul class="scenes">${games.map(game => `<li><a href="${game.play}" aria-label="Play ${game.name}">${game.shots.slice(0, 2).map(shot => picture(shot, 'loading="lazy"')).join('')}<span><strong>${game.name}</strong>${game.kind}</span></a></li>`).join('')}</ul>`;
}

export const renderGameNames = () => games.map(game => `<a href="${game.about || game.play}">${game.name}</a>`).join(', ');

export function renderGameList() {
  return `<ul class="game-list">${games.map(game => `<li class="game">
    <a class="game-shot" href="${game.play}" aria-label="Play ${game.name}">${picture(game.shots[0], 'fetchpriority="high"')}</a>
    <div class="game-text">
      <h2>${game.name}</h2>
      <p class="game-kind">${game.kind}</p>
      <p>${game.text}</p>
      <div class="hero-actions"><a class="button primary" href="${game.play}">Play ${game.name}</a>${game.about ? `<a class="text-link" href="${game.about}">Controls and details</a>` : ''}</div>
      <dl>${game.facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join('')}</dl>
    </div>
  </li>`).join('')}</ul>`;
}
