import { readFileSync } from 'node:fs';
import { discoveryTags } from './discovery.js';
import { socialCard, OG_WIDTH, OG_HEIGHT } from './social-cards.js';
import { renderConversionPicker } from './conversion-options.js';
import { renderQuickJobs } from './quick-jobs.js';
import { renderEditionChoice, renderProductDemo } from './product-content.js';
const reviewStyles = '<link rel="stylesheet" href="/src/site/product-review.css">';

import { toolPages, advancedTools, documentTools, allToolPages, renderToolDirectory } from './tool-catalog.js';
import { toolUsage, renderToolUsage } from './tool-usage.js';
export { toolPages } from './tool-catalog.js';

export const sitePaths = [
  '/', '/tools/', '/tools/fileforge/', '/tools/workspace/', ...allToolPages.map(tool => `/tools/${tool.slug}/`),
  '/projects/', '/projects/fileforge/', '/projects/repodock/', '/projects/pcb-art-studio/', '/projects/pcb-art-studio/nfc-card/', '/projects/skate-scape/',
  '/games/', '/downloads/', '/privacy/', '/contact/', '/idea-machine/', '/about/',
];
export const retiredPaths = ['/tools/product-kit/'];

function header(path) {
  const navigation = [['/', 'Home'], ['/projects/', 'Projects'], ['/tools/', 'Tools'], ['/about/', 'About']];
  const isCurrent = href => href === '/' ? path === '/' : path.startsWith(href);
  const inTools = path.startsWith('/tools/');
  const finder = inTools
    ? '<button type="button" class="tool-switcher-trigger" data-open-tools hidden aria-haspopup="dialog" title="Find a tool (Ctrl or Command + K)">Find a tool <kbd aria-hidden="true">Ctrl K</kbd></button>'
    : '';
  return `<a class="skip-link" href="#main">Skip to content</a>
<div class="site-header-band"><header class="site-header wrap hub-header">
  <a class="wordmark" href="/"><img class="brand-mark" src="/assets/monogram.svg" width="26" height="26" alt="" decoding="async"><span>umut alisoglu</span></a>
  <button class="site-menu-toggle" type="button" aria-expanded="false" aria-controls="site-navigation" hidden><span>Menu</span><span class="menu-lines" aria-hidden="true"></span></button>
  <nav id="site-navigation" aria-label="Main navigation">${navigation.map(([href, label]) => `<a href="${href}"${isCurrent(href) ? ` aria-current="${path === href ? 'page' : 'true'}"` : ''}>${label}</a>`).join('')}${finder}<a href="/contact/" class="nav-contact"${path === '/contact/' ? ' aria-current="page"' : ''}>Contact</a></nav>
</header></div>`;
}
function footer(path) {
  const inTools = path.startsWith('/tools/');
  const shortcut = inTools
    ? ''
    : '<button type="button" data-open-tools class="footer-shortcut" hidden>Find a tool <kbd aria-hidden="true">Ctrl K</kbd></button>';
  return `<footer class="site-footer wrap new-footer"><a class="footer-brand" href="/"><span class="footer-brand-row"><img class="brand-mark brand-mark-sm" src="/assets/monogram.svg" width="20" height="20" alt="" decoding="async"><span>umut alisoglu</span></span></a><div><a href="/projects/">Projects</a><a href="/tools/">Tools</a><a href="/downloads/">Downloads</a><a href="/idea-machine/">Idea machine</a><a href="/about/">About</a><a href="/contact/">Contact</a><button type="button" data-open-offline class="footer-offline">Offline tools</button><a href="/privacy/">Privacy</a><a href="/THIRD_PARTY_NOTICES.md">Credits</a></div><p class="footer-note"><span>© 2026 Umut Alisoglu</span><span class="footer-note-links">${shortcut}<a href="https://github.com/UmutAlisoglu">GitHub</a><a href="https://github.com/UmutAlisoglu/umutalisoglu.github.io">Source</a></span></p></footer>`;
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
        let result = html.replace('<site-header></site-header>', header(path)).replace('<site-footer></site-footer>', footer(path))
          .replace('</head>', '<link rel="stylesheet" href="/src/site/personal.css"><link rel="stylesheet" href="/src/fileforge/documents.css"><link rel="describedby" type="text/markdown" href="/llms.txt"><link rel="manifest" href="/manifest.webmanifest"><script type="module" src="/src/site/offline.js"></script><script type="module" src="/src/site/tool-switcher.js"></script></head>')
          .replace('<fileforge-launcher></fileforge-launcher>', readFileSync(new URL('./launcher-template.html', import.meta.url), 'utf8'))
          .replace('<fileforge-workbench></fileforge-workbench>', readFileSync(new URL('./workspace-template.html', import.meta.url), 'utf8'))
          .replace('<edition-choice></edition-choice>', renderEditionChoice())
          .replace('<product-demo data-app="fileforge"></product-demo>', renderProductDemo('fileforge'))
          .replace('<product-demo data-app="repodock"></product-demo>', renderProductDemo('repodock'))
          .replace('<quick-jobs></quick-jobs>', renderQuickJobs())
          .replace('<tool-directory></tool-directory>', renderToolDirectory())
          .replace('<conversion-picker></conversion-picker>', renderConversionPicker())
          .replace('<tool-directory data-variant="home"></tool-directory>', renderToolDirectory({ compact: true, id: 'home-tools' }))
          .replace('<advanced-tool-links></advanced-tool-links>', `<p>More FileForge tools</p><div class="tool-nav" aria-label="FileForge tools">${allToolPages.map(tool => `<a href="/tools/${tool.slug}/"${path === `/tools/${tool.slug}/` ? ' aria-current="page"' : ''}><span class="tool-symbol" aria-hidden="true">${tool.symbol}</span><span>${tool.name}<small>${tool.short}</small></span></a>`).join('')}</div>`);
        if (result.includes('<fileforge-workspace></fileforge-workspace>')) {
          let workspace = readFileSync(new URL('./fileforge-workspace.html', import.meta.url), 'utf8');
          const dedicated = result.match(/data-fileforge-tool="([a-z]+)"/)?.[1];
          if (dedicated) {
            const links = allToolPages.map(tool => `<a href="/tools/${tool.slug}/"${tool.id === dedicated ? ' aria-current="page"' : ''}><span class="tool-symbol" aria-hidden="true">${tool.symbol}</span><span>${tool.name}<small>${tool.short}</small></span></a>`).join('');
            workspace = workspace.replace(/<div class="tool-tabs"[\s\S]*?<\/div>/, `<div class="tool-nav" aria-label="More FileForge tools">${links}</div>`)
              .replace('role="tabpanel" aria-labelledby="tab-image"', 'aria-labelledby="tool-title"');
          }
          if (!dedicated) workspace = workspace.replace('<div class="desktop-tip">', `<section class="additional-tool-list"><p>More FileForge tools</p>${[...advancedTools, ...documentTools].map(tool => `<a href="/tools/${tool.slug}/">${tool.name} ↗</a>`).join('')}</section><div class="desktop-tip">`);
          result = result.replace('<fileforge-workspace></fileforge-workspace>', workspace);
        }
        if (/^\/tools\/(?!workspace\/|$)/.test(path)) result = result.replace('<div class="breadcrumbs">', '<p class="forge-tool-entry">Want to connect your tools? <a href="/tools/workspace/">Open the workspace →</a></p><div class="breadcrumbs">');
        const currentTool = allToolPages.find(tool => path === `/tools/${tool.slug}/`);
        if (currentTool) {
          const facts = toolUsage[currentTool.id];
          if (facts) result = result.replace(/(<div class="page-intro">[\s\S]*?<\/h1>\s*<p>)[\s\S]*?(<\/p>)/, (_, start, end) => start + facts[0] + ' ' + facts[1] + end);
          result = result.replace(/(<div class="page-intro">[\s\S]*?<\/div>)/, `$1${renderToolUsage(currentTool)}`);
        }
        const isPortfolio = path === '/';
        const isLightApp = isPortfolio || path.startsWith('/tools/') || path.startsWith('/projects/pcb-art-studio/');
        if (!isLightApp) {
          result = result.replace(/<body([^>]*)>/, (match, attrs) =>
            /class="/.test(attrs)
              ? `<body${attrs.replace(/class="([^"]*)"/, 'class="$1 studio-dark"')}>`
              : `<body class="studio-dark"${attrs}>`
          );
        }
        result = result.replace(/<meta name="theme-color" content="[^"]*">/, `<meta name="theme-color" content="${isPortfolio ? '#f6f5f0' : isLightApp ? '#f8f9fb' : '#0b0c0f'}">`);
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
        if (isPortfolio) {
          result = result.replace(/<link rel="stylesheet" href="\/src\/(?:site\/personal|fileforge\/documents)\.css">/g, '');
          return result.replace('</head>', discoveryTags(path, { ...metadata, image: card?.url, html: result }) + '</head>');
        }
        return result.replace('</head>', `<link rel="stylesheet" href="/src/site/premium.css"><link rel="stylesheet" href="/src/site/polish.css"><link rel="stylesheet" href="/src/site/redesign.css"><script type="module" src="/src/site/redesign.js"></script>${path.startsWith('/projects/') ? reviewStyles : ''}<script type="module" src="/src/site/experience.js"></script>${discoveryTags(path, { ...metadata, image: card?.url, html: result })}</head>`);
      },
    },
  };
}
