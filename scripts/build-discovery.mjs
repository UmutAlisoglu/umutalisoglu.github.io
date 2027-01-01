import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { allToolPages, toolCatalog } from '../src/site/tool-catalog.js';
import { toolUsage } from '../src/site/tool-usage.js';
import { sitePaths } from '../src/site/templates.js';

const privacy = 'FileForge is free to use without an account. Selected files, pasted text and results are processed on the visitor’s device, not uploaded to a conversion server or saved by this website. Download results before leaving the tab. Ordinary page visits download code and engines from the host, which receives connection information. Optional settings are stored locally only after opt-in; optional offline mode caches public code, not visitor files. The separately hosted game uses its own storage and game-data downloads.';
const summaries = {
  '/': ['Umut Alisoglu', 'Portfolio and project showcase of Umut Alisoglu: PCB Art Studio and NFC Card Builder (client-side image-to-Gerber and Web NFC pipelines), FileForge (25 local-first browser file tools plus Windows app), Repodock (Windows local GitHub project launcher), and Skate Scape (3D browser skateboarding experiment). Currently building a PCB AIO Tool.'],
  '/about/': ['About Umut Alisoglu', 'Umut Alisoglu builds local-first web apps, Windows developer utilities, and image-to-Gerber hardware pipelines, including PCB Art Studio, NFC Card Builder, FileForge, Repodock, and Skate Scape. Public profile: https://github.com/UmutAlisoglu. Contact: umut@alisoglu.com.'],
  '/tools/': ['Free FileForge browser tools', toolCatalog.map(tool => `- [${tool.name}](https://alisoglu.com/tools/${tool.slug}/): ${tool.description}`).join('\n')],
  '/tools/workspace/': ['FileForge connected workspace', 'Choose a file and the workspace suggests compatible tools. Results pass to the next tool in memory, without uploading or downloading and reselecting. Clear all releases the current session.'],
  '/privacy/': ['Privacy and file handling', privacy + '\n\nRead the full privacy notes for image metadata, optional local storage, hosting, the separate game and external links. This site uses GitHub Pages. It adds no analytics or advertising scripts.'],
  '/projects/': ['Projects', 'FileForge: free browser file tools and a separate Windows app. Repodock: a Windows app to run local GitHub projects. PCB Art Studio: a browser tool that turns images into orderable circuit board art (Gerber files). Games include Skate Scape, an unofficial fan skating project.'],
  '/games/': ['Games', 'Free browser games by Umut Alisoglu. Skate Scape is an unofficial fan-made 3D skateboarding sandbox: https://alisoglu.com/skate-scape/. Details: https://alisoglu.com/projects/skate-scape/. Stoop is a game in development in which you fly a peregrine falcon over Manhattan; it needs a computer with a dedicated graphics card: https://alisoglu.com/stoop/. Kettlefall is a turn-based artillery game with teams of kettles for one to four players at one keyboard, in German, for computers: https://alisoglu.com/kettlefall/.'],
  '/projects/fileforge/': ['FileForge browser and Windows tools', 'Free browser file tools and FileForge Windows 0.3.1, released 27 November 2026. Fixes native XLSX-to-PDF exports that could miss cells when a workbook reported incorrect worksheet dimensions. The Windows x64 ZIP bundles the connected workspace and its local engines, plus nine native converters for larger jobs. WebView2 is required; native video needs installed FFmpeg/FFprobe. Extract the full ZIP and keep the workspace folder beside FileForge.exe. Office PDF exports use flattened page images and may differ from Microsoft Office. Download: https://github.com/UmutAlisoglu/fileforge/releases/tag/v0.3.1.'],
  '/projects/repodock/': ['Repodock, local project dashboard', 'Repodock 0.3.0, released 27 October 2026, manages local GitHub projects with reviewed run commands, process controls and logs. Windows x64 installer or portable ZIP; WebView2 is used for the app window, with browser fallback. Projects need their own runtimes and configuration. Project links ask before importing; they do not run code automatically. Release notes: https://github.com/UmutAlisoglu/repodock/releases/tag/v0.3.0'],
  '/projects/pcb-art-studio/': ['PCB Art Studio, image to Gerber', 'A free browser tool that turns images into a printed circuit board design. Images are cropped on the board by dragging and zooming (business card 85 × 55 mm or any custom size), and the front and back are designed separately. Text can be added in bundled fonts (straight, turned or along an arc), and templates for a business card, round badge, coaster and bookmark start a design with editable text. Tones map to solder mask over board, solder mask over copper, exposed metal (ENIG gold or HASL silver), bare board or silkscreen. It shows the finished board in 3D and flat, in common solder mask colours, keeps the current board in the browser between visits, and downloads a Gerber ZIP (copper, solder mask and silkscreen for the top and, when the back has artwork, mirrored bottom layers, plus the outline and optional non-plated mounting holes) for upload to a PCB maker. Every download is checked against JLCPCB and PCBWay minimums (copper lines and gaps at least 0.15 mm, silkscreen at least 0.15 mm, copper 0.3 mm from the edge) and too-thin details are widened automatically. Images are processed on the visitor’s device. Boards are decorative and have no circuit.'],
  '/projects/pcb-art-studio/nfc-card/': ['NFC Card Builder, PCB business card with NFC', 'A free browser tool that makes an 85 × 55 mm circuit board business card with a built-in NFC tag (NXP NTAG I2C plus NT3H2111, LCSC C2654884) and a tuned round 6-turn antenna. Visitors type a name, monogram, up to three contact lines with icons, a tagline, a back title and a link; the tool fits the text around the antenna, draws a QR code, previews both sides in five solder mask colours with silver (HASL) or gold (ENIG) metal, and downloads vector Gerber files, a drill file, order notes, and BOM and CPL files for JLCPCB assembly. Every download passes a manufacturing check (0.15 mm copper and silkscreen, 0.1 mm mask dams). After the cards arrive, the link can be written to the blank chip from the same page with Web NFC in Chrome on Android, or with the NXP TagWriter app. Everything runs in the browser.'],
  '/projects/skate-scape/': ['Skate Scape, fan project', 'An unofficial fan-made browser skating game with tricks and combos. Plays by touch on phones, or with keyboard or gamepad on a computer. First use downloads game data from an external source; game data and progress use local browser storage. It is a fan project, not an official release or endorsement.'],
  '/contact/': ['Contact Umut Alisoglu', 'Email: umut@alisoglu.com. The feedback form prepares a draft locally. Visitors choose whether to send it using their own email app or review and submit it on GitHub. Public GitHub issues should not include private files or passwords.'],
};
const full = [];
for (const path of sitePaths) {
  const tool = allToolPages.find(tool => path === `/tools/${tool.slug}/`);
  const html = (await readFile(`dist${path}index.html`, 'utf8')).replace(/href="\/tools\/_assets\/llms-[^"]+\.txt"/g, 'href="/llms.txt"');
  await writeFile(`dist${path}index.html`, html);
  const title = tool?.name || summaries[path]?.[0] || html.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replaceAll('&amp;', '&') || 'Alisoglu';
  const description = tool?.description || summaries[path]?.[1] || html.match(/<meta name="description" content="([^"]*)"/)?.[1]?.replaceAll('&amp;', '&') || '';
  const facts = tool && toolUsage[tool.id];
  let content = `# ${title}\n\n${description}\n\nOriginal page: https://alisoglu.com${path}\n`;
  if (facts) content += `\n## Formats and limits\n\n${facts[0]}\n\n${facts[1]}\n`;
  const related = tool && allToolPages.filter(candidate => candidate.id !== tool.id && candidate.category === tool.category).slice(0, 5);
  if (related?.length) content += `\n## Related tools\n\n${related.map(candidate => `- [${candidate.name}](https://alisoglu.com/tools/${candidate.slug}/): ${candidate.description}`).join('\n')}\n`;
  const faq = html.match(/<section class="faq-section"[\s\S]*?<\/section>/)?.[0];
  if (faq) {
    const text = value => value.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
    const answers = [...faq.matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, question, answer]) => `### ${text(question)}\n\n${text(answer)}`);
    if (answers.length) content += `\n## Questions and answers\n\n${answers.join('\n\n')}\n`;
  }
  if (path.startsWith('/tools/')) content += `\n## Cost and file handling\n\n${privacy}\n`;
  content += '\n## Links\n\n- [Privacy](https://alisoglu.com/privacy/)\n- [Contact](https://alisoglu.com/contact/)\n- [Tools](https://alisoglu.com/tools/)\n';
  await mkdir(`dist${path}`, { recursive: true }); await writeFile(`dist${path}index.md`, content);
  full.push(content);
}
await cp('llms.txt', 'dist/llms.txt');
await cp('llms.txt', 'dist/llm.txt');
await writeFile('dist/llms-full.txt', full.join('\n---\n\n'));
console.log('Discovery ready: llms.txt, llm.txt compatibility alias, llms-full.txt and Markdown summaries for all public pages.');
