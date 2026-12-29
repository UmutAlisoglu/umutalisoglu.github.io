import { readFileSync } from 'node:fs';
import { discoveryTags } from './discovery.js';
import { socialCard, OG_WIDTH, OG_HEIGHT } from './social-cards.js';
import { renderConversionPicker } from './conversion-options.js';
import { renderQuickJobs } from './quick-jobs.js';
import { renderGameList, renderGameNames, renderGameShots } from './games.js';
import { renderEditionChoice, renderProductDemo } from './product-content.js';
const reviewStyles = '<link rel="stylesheet" href="/src/site/product-review.css">';

import { toolPages, advancedTools, documentTools, allToolPages, renderToolDirectory } from './tool-catalog.js';
import { toolUsage, feedbackLink } from './tool-usage.js';
import { tools as fileforgeTools } from '../fileforge/tool-config.js';
export { toolPages } from './tool-catalog.js';

export const sitePaths = [
  '/', '/tools/', '/tools/fileforge/', '/tools/workspace/', ...allToolPages.map(tool => `/tools/${tool.slug}/`),
  '/projects/', '/projects/fileforge/', '/projects/repodock/', '/projects/pcb-art-studio/', '/projects/pcb-art-studio/nfc-card/', '/projects/skate-scape/',
  '/games/', '/downloads/', '/privacy/', '/contact/', '/about/',
];
export const retiredPaths = ['/tools/product-kit/'];

// Browsers that support it fetch a page when the pointer rests on its link, so the next click opens at once.
const speculationRules = `<script type="speculationrules">${JSON.stringify({ prefetch: [{ where: { and: [{ href_matches: '/*' }, { not: { href_matches: ['/tools/office-engine/*', '/*.md', '/*.txt', '/*.zip', '/*\\?*'] } }] }, eagerness: 'moderate' }] })}</script>`;

// Every page takes the colour its project has in the main menu on the home page.
// The values live in menu.css; here they only colour the browser bar on phones.
const tones = { game: '#1b2927', files: '#1c2f50', repodock: '#173c37', boards: '#0f3b4c', umut: '#2f3145' };
export function tone(path) {
  if (path === '/games/' || path === '/projects/skate-scape/') return 'game';
  if (path.startsWith('/tools/') || path === '/projects/fileforge/' || path === '/downloads/') return 'files';
  if (path === '/projects/repodock/') return 'repodock';
  if (path.startsWith('/projects/pcb-art-studio/')) return 'boards';
  return 'umut';
}
// Project pages end with the menu itself, so the next project is one step away.
function projectMenu(path) {
  const projects = [['/projects/pcb-art-studio/', 'PCB Art Studio'], ['/projects/fileforge/', 'FileForge'], ['/projects/repodock/', 'Repodock'], ['/games/', 'Games']];
  const inGames = path === '/projects/skate-scape/';
  if (!inGames && path !== '/games/' && !projects.some(([href]) => href === path)) return '';
  return `<nav class="project-menu" aria-label="All projects">${projects.map(([href, name]) => `<a href="${href}"${href === path ? ' aria-current="page"' : inGames && href === '/games/' ? ' aria-current="true"' : ''}>${name}</a>`).join('')}</nav>`;
}

function header(path) {
  // The wordmark links home, so the bar only lists the places people look for.
  const navigation = [['/projects/', 'Projects'], ['/games/', 'Games'], ['/tools/', 'Tools'], ['/about/', 'About']];
  // Skate Scape keeps its address under /projects/, but it belongs to Games.
  const section = path === '/projects/skate-scape/' ? '/games/' : path;
  const isCurrent = href => section.startsWith(href);
  const inTools = path.startsWith('/tools/');
  const finder = inTools
    ? '<button type="button" class="tool-switcher-trigger" data-open-tools hidden aria-haspopup="dialog" title="Find a tool (Ctrl or Command + K)">Find a tool <kbd aria-hidden="true">Ctrl K</kbd></button>'
    : '';
  return `<a class="skip-link" href="#main">Skip to content</a>
<div class="site-header-band"><header class="site-header wrap hub-header">
  <a class="wordmark" href="/"${path === '/' ? ' aria-current="page"' : ''}><img class="brand-mark" src="/assets/monogram.svg" width="26" height="26" alt="" decoding="async"><span>Umut Alisoglu</span></a>
  <button class="site-menu-toggle" type="button" aria-expanded="false" aria-controls="site-navigation" hidden><span>Menu</span><span class="menu-lines" aria-hidden="true"></span></button>
  <nav id="site-navigation" aria-label="Main navigation">${navigation.map(([href, label]) => `<a href="${href}"${isCurrent(href) ? ` aria-current="${path === href ? 'page' : 'true'}"` : ''}>${label}</a>`).join('')}<a href="/contact/" class="nav-contact"${path === '/contact/' ? ' aria-current="page"' : ''}>Contact</a>${finder}</nav>
</header></div>`;
}
function footer(path) {
  const inTools = path.startsWith('/tools/');
  const shortcut = inTools
    ? ''
    : '<button type="button" data-open-tools class="footer-shortcut" hidden>Find a tool <kbd aria-hidden="true">Ctrl K</kbd></button>';
  // Grouped like the header: what I build, the free tools, and the site itself.
  const groups = [
    ['Projects', [['/projects/pcb-art-studio/', 'PCB Art Studio'], ['/projects/fileforge/', 'FileForge'], ['/projects/repodock/', 'Repodock'], ['/games/', 'Games'], ['/projects/skate-scape/', 'Skate Scape']]],
    ['Tools', [['/tools/', 'All file tools'], ['/tools/workspace/', 'Workspace'], ['/downloads/', 'Desktop downloads'], ['offline', 'Offline tools']]],
    ['Site', [['/about/', 'About'], ['/contact/', 'Contact'], ['/privacy/', 'Privacy'], ['/THIRD_PARTY_NOTICES.md', 'Credits']]],
  ];
  const link = ([href, label]) => href === 'offline'
    ? `<li><button type="button" data-open-offline class="footer-offline">${label}</button></li>`
    : `<li><a href="${href}"${path === href ? ' aria-current="page"' : ''}>${label}</a></li>`;
  const columns = groups.map(([title, links]) => `<nav class="footer-group" aria-label="${title}"><p>${title}</p><ul>${links.map(link).join('')}</ul></nav>`).join('');
  return `<footer class="site-footer wrap new-footer grouped-footer"><div class="footer-top"><a class="footer-brand" href="/"><span class="footer-brand-row"><img class="brand-mark brand-mark-sm" src="/assets/monogram.svg" width="20" height="20" alt="" decoding="async"><span>Umut Alisoglu</span></span><small>Made by Umut in Germany, whenever an idea hits. The tools keep your files on your device.</small></a><div class="footer-groups">${columns}</div></div><p class="footer-note"><span>© 2026 Umut Alisoglu</span><span class="footer-note-links">${shortcut}<a href="mailto:umut@alisoglu.com">umut@alisoglu.com</a><a href="https://github.com/UmutAlisoglu">GitHub</a><a href="https://github.com/UmutAlisoglu/umutalisoglu.github.io">Source</a></span></p></footer>`;
}

// Vite expands these fragments into ordinary HTML, before bundling scripts and styles.
// Visitors receive the complete page; shared navigation needs no JavaScript.
export function siteTemplates() {
  return {
    name: 'alisoglu-static-templates',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        const path = context.path.replace(/index\.html$/, '');
        if (path === '/tools/office-engine/') return html;
        let result = html.replace(/<head>/, '<head><script>document.documentElement.classList.add(\'js\')</script>').replace('<site-header></site-header>', header(path)).replace('<site-footer></site-footer>', footer(path))
          .replace('</head>', '<link rel="stylesheet" href="/src/site/personal.css"><link rel="stylesheet" href="/src/fileforge/documents.css"><link rel="describedby" type="text/markdown" href="/llms.txt"><link rel="manifest" href="/manifest.webmanifest"><script type="module" src="/src/site/offline.js"></script><script type="module" src="/src/site/tool-switcher.js"></script></head>')
          .replace('<fileforge-launcher></fileforge-launcher>', readFileSync(new URL('./launcher-template.html', import.meta.url), 'utf8'))
          .replace('<fileforge-workbench></fileforge-workbench>', readFileSync(new URL('./workspace-template.html', import.meta.url), 'utf8'))
          .replace('<edition-choice></edition-choice>', renderEditionChoice())
          .replace('<product-demo data-app="fileforge"></product-demo>', renderProductDemo())
          .replace('<game-shots></game-shots>', renderGameShots())
          .replace('<game-names></game-names>', renderGameNames())
          .replace('<game-list></game-list>', renderGameList())
          .replace('<quick-jobs></quick-jobs>', renderQuickJobs())
          .replace('<tool-directory></tool-directory>', renderToolDirectory())
          .replace('<conversion-picker></conversion-picker>', renderConversionPicker())
          .replace('<tool-directory data-variant="home"></tool-directory>', renderToolDirectory({ compact: true, id: 'home-tools' }))
          .replace('<advanced-tool-links></advanced-tool-links>', `<p>More FileForge tools</p><div class="tool-nav" aria-label="FileForge tools">${allToolPages.map(tool => `<a href="/tools/${tool.slug}/"${path === `/tools/${tool.slug}/` ? ' aria-current="page"' : ''}><span class="tool-symbol" aria-hidden="true">${tool.symbol}</span><span>${tool.name}<small>${tool.short}</small></span></a>`).join('')}</div>`);
        if (result.includes('<fileforge-workspace></fileforge-workspace>')) {
          let workspace = readFileSync(new URL('./fileforge-workspace.html', import.meta.url), 'utf8');
          const dedicated = result.match(/data-fileforge-tool="([a-z]+)"/)?.[1];
          if (dedicated) {
            // The page already has a headline; the panel just names the tool.
            const name = allToolPages.find(tool => tool.id === dedicated)?.name;
            workspace = workspace.replace('<p class="eyebrow">A small tool. A little less chaos.</p>', '');
            if (name) workspace = workspace.replace(/<h2 id="tool-title">[^<]*<\/h2>/, `<h2 id="tool-title">${name}</h2>`);
            const links = allToolPages.map(tool => `<a href="/tools/${tool.slug}/"${tool.id === dedicated ? ' aria-current="page"' : ''}><span class="tool-symbol" aria-hidden="true">${tool.symbol}</span><span>${tool.name}<small>${tool.short}</small></span></a>`).join('');
            workspace = workspace.replace(/<div class="tool-tabs"[\s\S]*?<\/div>/, `<div class="tool-nav" aria-label="More FileForge tools">${links}</div>`)
              .replace('role="tabpanel" aria-labelledby="tab-image"', 'aria-labelledby="tool-title"');
          }
          // Ship the hint and button label the script would set, so the panel does not jump on load.
          const config = fileforgeTools[dedicated] || fileforgeTools.image;
          workspace = workspace.replace('<p id="tool-hint" class="tool-hint"></p>', `<p id="tool-hint" class="tool-hint">${config.hint}</p>`)
            .replace('<span id="submit-label">Convert image</span>', `<span id="submit-label">${config.action}</span>`);
          if (dedicated && dedicated !== 'image') {
            workspace = workspace.replace(/<div([^>]*) data-options="([a-z]+)"([^>]*)>/g, (tag, before, option, after) => {
              const attrs = `${before} data-options="${option}"${after}`.replace(/\s+hidden(?=\s|$)/, '');
              return option === dedicated ? `<div${attrs}>` : `<div${attrs} hidden>`;
            });
            if (dedicated === 'video') workspace = workspace.replace('<p id="video-note" class="inline-note" hidden>', '<p id="video-note" class="inline-note">');
          }
          if (!dedicated) workspace = workspace.replace('<div class="desktop-tip">', `<section class="additional-tool-list"><p>More FileForge tools</p>${[...advancedTools, ...documentTools].map(tool => `<a href="/tools/${tool.slug}/">${tool.name} ↗</a>`).join('')}</section><div class="desktop-tip">`);
          result = result.replace('<fileforge-workspace></fileforge-workspace>', workspace);
        }
        const currentTool = allToolPages.find(tool => path === `/tools/${tool.slug}/`);
        if (currentTool) {
          const facts = toolUsage[currentTool.id];
          if (facts) result = result.replace(/(<div class="page-intro">[\s\S]*?<\/h1>\s*<p>)[\s\S]*?(<\/p>)/, (_, start, end) => start + facts[0] + ' ' + facts[1] + end);
          // One feedback link per tool, inside the "Before you start" note instead of an extra row above the tool.
          result = result.replace(/<aside class="limit-note">[\s\S]*?<\/aside>/, note => /<a class="text-link" href="\/contact\/">/.test(note)
            ? note.replace('<a class="text-link" href="/contact/">', `<a class="text-link" href="${feedbackLink(currentTool)}">`)
            : note.replace(/<\/aside>$/, `<a class="text-link" href="${feedbackLink(currentTool)}">Something not working? Email me →</a></aside>`));
        }
        if (currentTool) {
          // Related tools come after the guide and FAQ, so the tool and its help read as one block.
          const sidebar = result.match(/<aside class="(?:advanced-sidebar|tool-sidebar)"[\s\S]*?<\/aside>/)?.[0];
          if (sidebar && result.includes('<aside class="privacy-strip">')) {
            result = result.replace(sidebar, '').replace('<aside class="privacy-strip">', `<section class="more-tools" aria-label="More FileForge tools">${sidebar}</section><aside class="privacy-strip">`);
          }
          // Notes and the tool list sit inside <main>, so they must not be complementary landmarks (axe best practice).
          result = result
            .replace(/<aside class="(limit-note|document-note)">([\s\S]*?)<\/aside>/g, '<div class="$1">$2</div>')
            .replace(/<aside class="(advanced-sidebar|tool-sidebar)"([^>]*)>([\s\S]*?)<\/aside>/, '<nav class="$1"$2>$3</nav>');
        }
        result = result.replace(/<body([^>]*)>/, (match, attrs) => {
          const classes = attrs.match(/class="([^"]*)"/)?.[1] ?? '';
          return `<body${attrs.replace(/ ?class="[^"]*"/, '')} class="${`${classes} studio-sky menu-look`.trim()}" data-tone="${tone(path)}">`;
        });
        result = result.replace(/<meta name="theme-color" content="[^"]*">/, `<meta name="theme-color" content="${tones[tone(path)]}">`)
          .replace('</main>', `${projectMenu(path)}</main>`);
        // Every public page gets its own link preview card (scripts/render-og-images.mjs).
        const card = socialCard(path);
        if (card) {
          const alt = card.alt.replace(/[&"<>]/g, char => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[char]));
          result = result.replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${card.url}"><meta property="og:image:secure_url" content="${card.url}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="${OG_WIDTH}"><meta property="og:image:height" content="${OG_HEIGHT}"><meta property="og:image:alt" content="${alt}"><meta name="twitter:image:alt" content="${alt}">`);
        }
        if (!result.includes('property="og:locale"')) result = result.replace('</head>', '<meta property="og:locale" content="en_US"></head>');
        for (const name of ['title', 'description', 'image']) {
          const value = result.match(new RegExp(`<meta property="og:${name}" content="([^"]*)"`))?.[1];
          if (value) result = result.replace('</head>', `<meta name="twitter:${name}" content="${value}"></head>`);
        }
        const metadata = { title: result.match(/<title>([\s\S]*?)<\/title>/)?.[1], description: result.match(/<meta name="description" content="([^"]*)"/)?.[1] };
        return result.replace('</head>', `<link rel="stylesheet" href="/src/site/premium.css"><link rel="stylesheet" href="/src/site/polish.css"><link rel="stylesheet" href="/src/site/redesign.css"><link rel="stylesheet" href="/src/site/menu.css"><script type="module" src="/src/site/redesign.js"></script>${path.startsWith('/projects/') ? reviewStyles : ''}<script type="module" src="/src/site/experience.js"></script>${speculationRules}${discoveryTags(path, { ...metadata, image: card?.url, html: result })}</head>`);
      },
    },
  };
}
