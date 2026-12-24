// The simulated computer behind the Repodock demo. index.html is the app's real dashboard page; this file answers its
// /api requests the way the app does (see app.py and runner.py in the Repodock source), with sample projects and
// written-out command output. Nothing is downloaded, installed or run, and a reload starts over.
"use strict";
const demo = (() => {
  const ROOT = "C:\\Users\\you\\repodock";
  const CLI = "C:\\Users\\you\\AppData\\Local\\Programs\\repodock\\repodock-cli.exe";
  const VENV = "python -m venv .venv && .venv\\Scripts\\python.exe -m pip install -r requirements.txt";
  const MB = 1024 ** 2;
  const now = () => Date.now() / 1000;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const freePort = () => 50000 + Math.floor(Math.random() * 9000);
  const time = () => new Date().toTimeString().slice(0, 8);

  // Sample projects ------------------------------------------------------------
  // A script is a list of [milliseconds to wait, line]. Ways to run a project ("candidates") have:
  //   output(port, repo)  what it prints when it starts; ends with a number to exit with that code
  //   page                what the browser window shows
  //   request             how it logs a page view
  const staticSite = (page, files) => ({
    label: "Static website", kind: "static", command: "{repodock} static . --port {port}", url: "http://localhost:{port}/", cpu: 0.2, rss: 19 * MB, procs: 2, page,
    output: port => [[500, `Serving . at http://localhost:${port}/`]],
    request: () => ["/", ...files].map(path => `127.0.0.1 - - [${time()}] "GET ${path} HTTP/1.1" 200 -`),
  });
  const pip = (packages, seconds) => [
    [1600, `Collecting ${packages[0]}`],
    ...packages.slice(1).map(name => [260, `Collecting ${name}`]),
    [500, `Installing collected packages: ${packages.join(", ")}`],
    [seconds * 1000, `Successfully installed ${packages.join(" ")}`],
  ];
  const livePage = (name, text, href, link) => `<style>main{min-height:100%;display:grid;place-content:center;gap:14px;padding:32px;text-align:center;color:#172026;font:16px/1.55 system-ui,sans-serif}h1{margin:0;font-size:32px}p{margin:0 auto;max-width:42ch;color:#5f6b76}a{color:#0f766e;font-weight:600}</style><main><h1>${name}</h1><p>${text}</p><p><a href="${href}" target="_blank" rel="noopener">${link}</a></p></main>`;

  const CATALOG = {
    "mdn/beginner-html-site": {
      language: "HTML", description: "A simple one page website created to help complete beginners learn HTML basics.", size: 0.1 * MB,
      candidates: [staticSite(`<style>main{padding:20px 28px;color:#111;font:17px/1.5 Georgia,serif}h1{font-size:32px;margin:8px 0}</style><main><h1>Mozilla is cool</h1><p>At Mozilla, we’re a global community of</p><ul><li>technologists</li><li>thinkers</li><li>builders</li></ul><p>working together to keep the Internet alive and accessible, so people worldwide can be informed contributors and creators of the Web.</p></main>`, ["/images/firefox-icon.png"])],
    },
    "UmutAlisoglu/skate-scape": {
      language: "TypeScript", description: "Unofficial THPS-meets-skate. fan game in the 2009 RuneScape world, in the browser.", size: 2 * MB,
      candidates: [{
        label: "npm run dev", kind: "node", command: "npm run dev", notes: ["runs: vite"], deps: "npm ci", depsName: "node_modules", depsSize: 142 * MB, cpu: 1.4, rss: 164 * MB, procs: 3,
        install: [[3800, ""], [100, "added 103 packages, and audited 104 packages in 4s"], [100, ""], [80, "found 0 vulnerabilities"]],
        output: () => [[500, ""], [0, "> skate-scape@0.0.1 dev"], [0, "> vite"], [900, ""], [100, "  VITE v8.3.4  ready in 612 ms"], [60, ""], [0, "  ➜  Local:   http://localhost:5173/"], [0, "  ➜  Network: use --host to expose"]],
        page: livePage("Skate Scape", "On your computer, the game would be running here. There is a finished build to play on this site.", "/projects/skate-scape/", "See Skate Scape"),
      }, staticSite(livePage("Skate Scape", "On your computer, the project's files would be served here.", "/projects/skate-scape/", "See Skate Scape"), [])],
    },
    "UmutAlisoglu/fileforge": {
      language: "Python", description: "Local file tools for Windows.", size: 10 * MB,
      candidates: [{
        label: "uvicorn app.main:app", kind: "python", command: "{python} -m uvicorn app.main:app --port {port}", url: "http://localhost:{port}/docs", deps: VENV, depsName: ".venv", depsSize: 318 * MB, cpu: 0.6, rss: 96 * MB, procs: 2,
        install: pip(["fastapi", "uvicorn", "python-multipart", "Pillow", "openpyxl", "reportlab", "pypdf", "numpy", "onnxruntime", "vtracer", "pypdfium2"], 2.6),
        output: port => [[900, "INFO:     Started server process [14820]"], [60, "INFO:     Waiting for application startup."], [300, "INFO:     Application startup complete."], [40, `INFO:     Uvicorn running on http://127.0.0.1:${port} (Press CTRL+C to quit)`]],
        request: () => ["/docs", "/openapi.json"].map(path => `INFO:     127.0.0.1:${freePort()} - "GET ${path} HTTP/1.1" 200 OK`),
        page: livePage("FileForge", "On your computer, FileForge's own server would answer here. The browser version is part of this site.", "/tools/", "Open the FileForge tools"),
      }],
    },
    "charmbracelet/glow": {
      language: "Go", description: "Render markdown on the CLI, with pizzazz!", size: 1.9 * MB,
      candidates: [{
        label: "go run .", kind: "go", command: "go run .", tool: "Go", cpu: 0.3, rss: 31 * MB, procs: 2,
        output: (port, repo) => repo.terminal ? [[200, "Running in its own terminal window."]]
          : [[700, "go: downloading github.com/charmbracelet/bubbletea"], [300, "go: downloading github.com/charmbracelet/glamour"], [1900, "Error: could not open a new TTY"], [40, "exit status 1"], 1],
      }],
    },
    "example/weather-station": {
      language: "Python", description: "A made-up project that needs an API key before it starts.", size: 0.2 * MB, madeUp: true,
      envExample: [["WEATHER_API_KEY", "paste-any-text-here"], ["CITY", "Berlin"]],
      actions: { Test: [[700, "....."], [500, "----------------------------------------------------------------------"], [0, "Ran 5 tests in 0.412s"], [0, ""], [0, "OK"], 0] },
      candidates: [{
        label: "python main.py", kind: "python", command: "{python} main.py", cpu: 0.4, rss: 38 * MB, procs: 2,
        output: (port, repo) => {
          const env = Object.fromEntries(repo.env);
          if (!env.WEATHER_API_KEY) return [[600, "Traceback (most recent call last):"], [0, '  File "main.py", line 12, in <module>'], [0, '    key = os.environ["WEATHER_API_KEY"]'], [0, "          ~~~~~~~~~~^^^^^^^^^^^^^^^^^^^"], [0, "KeyError: 'WEATHER_API_KEY'"], 1];
          return [[600, `Weather station for ${env.CITY || "Berlin"}`], [300, `Dashboard on http://localhost:${port}`]];
        },
        every: [4000, repo => `${time()}  ${Object.fromEntries(repo.env).CITY || "Berlin"}: ${(3 + Math.random() * 2).toFixed(1)} °C, wind ${8 + Math.floor(Math.random() * 9)} km/h`],
        request: () => [`${time()}  GET / 200`],
        page: `<style>main{min-height:100%;display:grid;place-content:center;text-align:center;background:#dcebf5;color:#16364a;font:17px/1.5 system-ui,sans-serif}b{display:block;font-size:84px;line-height:1.1;font-weight:650}</style><main><b>4 °C</b>Light wind. Sample data from a made-up project.</main>`,
      }],
    },
    // Not installed at the start: these can be added.
    "1j01/jspaint": {
      language: "JavaScript", description: "Classic MS Paint clone with extra features", size: 88 * MB,
      candidates: [{
        label: "npm run dev", kind: "node", command: "npm run dev", notes: ["runs: run-p watch-css dev:start-server"], deps: "npm ci", depsName: "node_modules", depsSize: 890 * MB, cpu: 2.1, rss: 188 * MB, procs: 6,
        install: [[2400, "npm warn deprecated inflight@1.0.6: This module is not supported"], [4200, ""], [100, "added 1897 packages, and audited 1898 packages in 7s"]],
        output: () => [[500, ""], [0, "> jspaint@1.1.0 dev"], [0, "> run-p watch-css dev:start-server"], [900, ""], [0, "> jspaint@1.1.0 dev:start-server"], [700, 'Serving "jspaint" at http://127.0.0.1:1999'], [40, "Ready for changes"]],
        page: livePage("JS Paint", "On your computer, JS Paint would be running here. Its author hosts it online too.", "https://jspaint.app/", "Open jspaint.app"),
      }, staticSite(livePage("JS Paint", "On your computer, JS Paint would be running here. Its author hosts it online too.", "https://jspaint.app/", "Open jspaint.app"), [])],
    },
    "UmutAlisoglu/repodock": {
      language: "Python", description: "Paste a GitHub link, and repodock downloads the project and runs it from a local dashboard.", size: 3 * MB,
      candidates: [{ ...staticSite(livePage("Repodock", "On your computer, Repodock's small website would be served here.", "https://umutalisoglu.github.io/repodock/", "Open it online"), ["/style.css", "/icon.png"]), command: "{repodock} static site --port {port}", output: port => [[500, `Serving site at http://localhost:${port}/`]] }],
    },
  };
  const TOOLS = { Go: { tool: "Go", page: "https://go.dev/dl/", command: "winget install --id GoLang.Go -e --source winget --accept-source-agreements --accept-package-agreements" } };

  // State ----------------------------------------------------------------------
  const repos = new Map(), jobs = new Map(), toolJobs = new Map(), installedTools = new Set(), events = [], restarts = new Map();
  let settings = { theme: "system", accent: "#0f766e", view: "grid", group: "none", sort: "favorite", notify: true, check_updates: true, close_to_tray: true };
  let lineNumber = 0, eventId = 0;

  function addProject(key, fields = {}) {
    const [owner, name] = key.split("/"), { language, description, size, envExample } = CATALOG[key];
    repos.set(key, { key, owner, name, language, description, source: size, status: "ready", env: [], envExample: envExample || [], tags: [], actions: [], approved: new Set(), depsInstalled: false, behind: 0, saved: [], ...fields });
  }
  addProject("mdn/beginner-html-site", { favorite: true });
  addProject("UmutAlisoglu/skate-scape", { favorite: true, tags: ["games"] });
  addProject("UmutAlisoglu/fileforge", { behind: 2, tags: ["tools"] });
  addProject("charmbracelet/glow", { tags: ["tools"] });
  addProject("example/weather-station", { actions: [{ name: "Test", command: "python -m unittest" }] });

  function fill(command, repo, port) {
    const venv = repo.depsInstalled || (chosen(repo).candidate?.depsName === ".venv" && !repo.depsSkipped);
    return command.replace("{repodock}", CLI).replace("{python}", venv ? ".venv\\Scripts\\python.exe" : "python").replace("{port}", port);
  }
  function chosen(repo) {
    const { candidates } = CATALOG[repo.key], command = repo.command || candidates[0].command;
    return { command, candidate: candidates.find(c => c.command === command) };
  }
  const needsDeps = (repo, candidate) => !!candidate?.deps && !repo.depsInstalled && !repo.depsSkipped;
  const missingTool = candidate => candidate?.tool && !installedTools.has(candidate.tool) ? candidate.tool : null;
  const diskUse = repo => repo.source + (repo.depsInstalled ? CATALOG[repo.key].candidates.find(c => c.depsSize)?.depsSize || 0 : 0);

  function view(repo) {
    const job = jobs.get(repo.key), { command, candidate } = chosen(repo), port = repo.port || "PORT", tool = missingTool(candidate);
    const { env, envExample, saved, approved, source, ...fields } = repo;
    return {
      ...fields, exists: repo.status === "ready", git: true, html_url: `https://github.com/${repo.key}`, size: repo.status === "ready" ? diskUse(repo) : null,
      job: job ? jobView(job) : null, stats: job?.running && job.pid ? stats(job) : null, command, custom: !candidate, command_preview: fill(command, repo, port),
      candidates: repo.status === "ready" ? CATALOG[repo.key].candidates.map(c => ({ command: c.command, label: c.label, kind: c.kind, preview: fill(c.command, repo, port) })) : [],
      deps: candidate?.deps || null, needs_deps: needsDeps(repo, candidate), missing_tool: tool, tool_install: tool ? TOOLS[tool] : null, notes: candidate?.notes || [],
    };
  }
  const jobView = ({ kind, command, label, running, started, ended, exit_code, error, url, seq, stopping, pid }) => ({ kind, command, label, running, started, ended, exit_code, error, url, seq, stopping, pid });
  function stats(job) {
    const { cpu = 0.5, rss = 24 * MB, procs = 1 } = job.usage || {}, busy = job.kind === "install" || now() - job.started < 3;
    return { cpu: Number(((busy ? 14 : cpu) * (0.6 + Math.random() * 0.8)).toFixed(1)), rss: Math.round(rss * (0.97 + Math.random() * 0.05)), procs };
  }
  const state = () => ({
    version: DEMO_VERSION, root: ROOT, me: null, git: true, platform: "win32", app: { mode: "window", tray: false, can_quit: false, autostart_supported: false, links_supported: false },
    link_request: null, settings, events, tools: Object.fromEntries([...toolJobs].map(([name, job]) => [name, jobView(job)])), repos: [...repos.values()].map(view),
  });

  // Jobs: a command that prints its script over time ----------------------------
  function log(job, text) {
    job.seq = ++lineNumber;
    job.lines.push([job.seq, text]);
    const url = job.kind === "run" && !job.url && text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/?/);
    if (url) job.url = url[0];
  }
  function start(key, kind, command, script, options = {}) {
    const before = jobs.get(key);
    const job = { key, kind, command, label: null, running: true, started: now(), ended: null, exit_code: null, error: null, url: null, stopping: false, pid: 4000 + Math.floor(Math.random() * 20000), ...options, lines: before ? [...before.lines] : [], seq: before?.seq || 0 };
    job.first = job.seq;
    (kind === "tool" ? toolJobs : jobs).set(key, job);
    if (command) log(job, `$ ${command}`);
    play(job, script);
    return job;
  }
  async function play(job, script) {
    for (const step of script) {
      if (typeof step === "number") return finish(job, step);
      await wait(step[0]);
      if (!job.running) return;
      log(job, step[1]);
    }
    if (job.kind !== "run") return finish(job, 0);
    const [interval, line] = job.every || [];
    while (line && job.running) {
      await wait(interval);
      if (job.running) log(job, line(repos.get(job.key)));
    }
  }
  function finish(job, code) {
    if (!job.running) return;
    Object.assign(job, { running: false, ended: now(), exit_code: code });
    const repo = repos.get(job.key);
    if (job.pid) log(job, job.stopping ? "Stopped." : `Exited with code ${code}.`);
    if (repo && job.pid) repo.saved = [{ name: `${stamp(job.started)}-${(job.label || job.kind).toLowerCase().replace(/[^\w-]+/g, "-")}.log`, time: job.ended, text: `# ${job.command}\n${job.lines.filter(([n]) => n > job.first).map(([, line]) => line).join("\n")}` }, ...repo.saved].slice(0, 5);
    if (!job.stopping) job.done?.(code);
    if (repo && job.kind === "run" && !job.stopping && code) crashed(job, repo, code);
  }
  function stamp(seconds) {
    const d = new Date(seconds * 1000), two = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  }
  function crashed(job, repo, code) {
    const event = message => events.push({ id: ++eventId, time: now(), type: "crash", key: repo.key, message });
    if (job.lines.some(([n, line]) => n > job.first && /could not open a new tty/i.test(line))) repo.needs_terminal = true;
    event(`${repo.key} stopped with an error (exit code ${code}). ${job.label || "It"} ran for ${Math.floor(job.ended - job.started)} s.`);
    if (!repo.auto_restart || job.label) return;
    const count = (restarts.get(repo.key) || 0) + 1;
    if (count > 3) return event(`${repo.key} keeps crashing, so repodock stopped restarting it.`);
    restarts.set(repo.key, count);
    setTimeout(() => {
      if (repos.get(repo.key) !== repo || jobs.get(repo.key)?.running) return;
      launch(repo);
      log(jobs.get(repo.key), `repodock: restarted after a crash (${count} of 3)`);
    }, 2000);
  }
  function stop(job) {
    if (!job?.running || !job.pid) return false;
    job.stopping = true;
    setTimeout(() => finish(job, 1), 500);
    return true;
  }

  function launch(repo, action) {
    const { command, candidate } = action ? { command: action.command } : chosen(repo), port = repo.port || freePort(), key = repo.key;
    const known = action ? CATALOG[key].actions?.[action.name] : candidate?.output(port, repo);
    // Commands a visitor typed can't be simulated, so the log says that instead of making something up.
    const script = known || [[400, "This is the browser demo, so your command did not run. In the app, its output shows here."], 0];
    repo.last_run = now();
    start(key, "run", fill(command, repo, port), script, { label: action?.name || null, url: candidate?.url?.replace("{port}", port) || null, usage: candidate, every: candidate?.every, candidate });
  }
  function install(repo, then) {
    const { candidate } = chosen(repo);
    start(repo.key, "install", candidate.deps, [...candidate.install, 0], { usage: { rss: 120 * MB, procs: 4 }, done: () => { repo.depsInstalled = true; if (then) setTimeout(then, 200); } });
  }

  // What the dashboard can ask for ------------------------------------------------
  const fail = message => { throw new Error(message); };
  const find = key => repos.get(key) || fail(`${key} is not in repodock`);
  const idle = key => { if (jobs.get(key)?.running) fail("stop it first"); return find(key); };
  const summary = key => {
    const [owner, name] = key.split("/"), { language, description, size } = CATALOG[key];
    return { full_name: key, owner, name, language, description, size_kb: size / 1024, fork: false, archived: false, present: repos.has(key), suggested: !repos.has(key) };
  };
  const onGitHub = Object.keys(CATALOG).filter(key => !CATALOG[key].madeUp);
  const SAMPLES_ONLY = "The demo isn't connected to GitHub, so it can only add its sample projects. Try 1j01/jspaint.";

  function add(key) {
    const found = onGitHub.find(k => k.toLowerCase() === key.toLowerCase()) || fail(SAMPLES_ONLY);
    if (repos.has(found)) fail(`${found} is already in repodock`);
    addProject(found, { status: "downloading" });
    const size = CATALOG[found].size / MB, objects = Math.round(400 + size * 90);
    const script = [[0, `Cloning into '${ROOT}\\${found.replace("/", "\\")}'...`], [700, `remote: Enumerating objects: ${objects}, done.`], [300, `remote: Total ${objects} (delta 0), reused 0 (delta 0)`],
      ...[24, 61, 100].map(n => [300 + size * 6, `Receiving objects: ${n}% (${Math.round(objects * n / 100)}/${objects}), ${(size * n / 100).toFixed(1)} MiB${n === 100 ? ", done." : ""}`]), [200, "Resolving deltas: 100%, done."]];
    start(found, "clone", `git clone --progress https://github.com/${found}.git`, script, { pid: null, done: () => { const repo = repos.get(found); if (repo) repo.status = "ready"; } });
    return found;
  }
  function parse(text) {
    const m = text.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:|@)?([a-z0-9][a-z0-9-]*)(?:\/([\w.-]+?)(?:\.git)?(?:\/.*)?)?\/?$/i);
    return m ? { owner: m[1], repo: m[2] } : fail(`not a GitHub link, owner/repo or username: ${text.trim()}`);
  }
  function update(key) {
    const repo = idle(key);
    start(key, "update", "git pull --ff-only", [[900, `From https://github.com/${key}`], [300, "Updating 3f1c2a9..b81d0e4"], [0, "Fast-forward"], [500, " 4 files changed, 61 insertions(+), 12 deletions(-)"]], { pid: null, done: () => { repo.behind = 0; } });
  }

  const routes = {
    "/api/state": state,
    "/api/export": () => ({ repodock: DEMO_VERSION, settings, repos: [...repos.values()].map(r => ({ full_name: r.key, tags: r.tags, favorite: !!r.favorite })) }),
    "/api/add": ({ input }) => {
      const { owner, repo } = parse(input);
      if (repo) return { kind: "repo", key: add(`${owner}/${repo}`) };
      const found = onGitHub.filter(key => key.toLowerCase().startsWith(`${owner.toLowerCase()}/`));
      return found.length ? { kind: "user", owner: found[0].split("/")[0], repos: found.map(summary) } : fail(SAMPLES_ONLY);
    },
    "/api/add-many": ({ repos: names }) => {
      const added = [], errors = {};
      for (const name of names) try { added.push(add(name)); } catch (error) { errors[name] = error.message; }
      return { added, errors };
    },
    // Every search shows the sample projects, best matches first.
    "/api/search": ({ query }) => {
      const words = query.toLowerCase().split(/\s+/), score = key => words.filter(w => `${key} ${CATALOG[key].description} ${CATALOG[key].language}`.toLowerCase().includes(w)).length;
      return { repos: onGitHub.slice().sort((a, b) => score(b) - score(a) || repos.has(a) - repos.has(b)).map(summary) };
    },
    "/api/run": ({ key, action: name, confirmed, install: withDeps }) => {
      const repo = find(key);
      if (jobs.get(key)?.running) fail(`${key} is already running`);
      const action = name ? repo.actions.find(a => a.name === name) || fail(`no ${name} button`) : null;
      const { command, candidate } = action ? { command: action.command } : chosen(repo), needs = needsDeps(repo, candidate);
      if (!confirmed && !repo.approved.has(command)) return { confirm: { command: fill(command, repo, repo.port || freePort()), owned: false, owner: repo.owner, action: name, deps: needs ? candidate.deps : null, missing_tool: missingTool(candidate) } };
      if (needs && withDeps === undefined) return { install: { command: candidate.deps } };
      repo.approved.add(command);
      restarts.delete(key);
      if (!action && missingTool(candidate)) {
        repo.last_run = now();
        start(key, "run", command, [[300, `'${command.split(" ")[0]}' is not recognized as an internal or external command,`], [0, "operable program or batch file."], 1]);
      } else if (needs && withDeps) install(repo, () => launch(repo));
      else { if (needs) repo.depsSkipped = true; launch(repo, action); }
      return {};
    },
    "/api/install": ({ key }) => { install(idle(key)); },
    "/api/stop": ({ key }) => ({ stopped: stop(jobs.get(key)) }),
    "/api/stop-all": () => ({ stopped: [...jobs.values()].filter(stop).length }),
    "/api/command": ({ key, command }) => { find(key).command = (command || "").trim() || null; },
    "/api/configure": ({ key, fields }) => {
      const repo = find(key), changes = { ...fields };
      if (changes.port && !(changes.port >= 1 && changes.port <= 65535)) fail("the port must be between 1 and 65535");
      if (changes.tags) changes.tags = [...new Set(changes.tags.map(tag => tag.toLowerCase().slice(0, 24)))].slice(0, 10);
      for (const { name, command } of changes.actions || []) if (!name || !command) fail(name ? `the ${name} button needs a command` : "every button needs a name");
      if (changes.terminal) repo.needs_terminal = false;
      Object.assign(repo, changes);
    },
    "/api/env": ({ key }) => { const { env, envExample } = find(key); return { exists: env.length > 0, vars: env, example: envExample, example_name: envExample.length ? ".env.example" : null }; },
    "/api/set-env": ({ key, vars }) => { find(key).env = vars; },
    "/api/update": ({ key }) => update(key),
    "/api/update-all": () => {
      const waiting = [...repos.values()].filter(r => r.behind).map(r => r.key), busy = key => !!jobs.get(key)?.running, updating = waiting.filter(key => !busy(key)), skipped = waiting.filter(busy);
      updating.forEach(update);
      return { updating, skipped };
    },
    "/api/check-updates": () => ({ checking: [] }),
    "/api/redetect": () => ({}),
    "/api/delete": ({ key }) => {
      find(key);
      const job = jobs.get(key);
      if (job?.running && !job.pid) fail("wait for the download to finish");
      if (job) job.running = false;
      repos.delete(key); jobs.delete(key);
    },
    "/api/open": ({ key, which }) => fail(`In the app, this opens ${which === "releases" ? "the downloads folder" : `${ROOT}\\${key.replace("/", "\\")}`} in Explorer.`),
    "/api/open-url": ({ url }) => openUrl(url),
    "/api/releases": () => fail("The demo isn't connected to GitHub. In the app, this lists the project's downloads."),
    "/api/log": ({ key, after }) => ({ lines: (jobs.get(key)?.lines || []).filter(([n]) => n > Number(after)) }),
    "/api/logs": ({ key }) => ({ logs: find(key).saved.map(({ name, time: at }) => ({ name, time: at })) }),
    "/api/log-file": ({ key, name }) => ({ text: (find(key).saved.find(l => l.name === name) || fail("no such log")).text }),
    "/api/cleanable": ({ key }) => { const found = find(key).depsInstalled && CATALOG[key].candidates.find(c => c.depsName); return { items: found ? [{ name: found.depsName, size: found.depsSize }] : [] }; },
    "/api/clean": ({ key }) => { const repo = idle(key), before = diskUse(repo); repo.depsInstalled = false; return { freed: before - diskUse(repo) }; },
    "/api/install-tool": ({ tool }) => {
      start(tool, "tool", TOOLS[tool].command, [[4500, "Successfully installed"]], { done: () => { installedTools.add(tool); events.push({ id: ++eventId, time: now(), type: "tool", key: tool, message: `${tool} is installed.` }); } });
    },
    "/api/settings": ({ changes }) => { settings = { ...settings, ...changes }; return { settings }; },
    "/api/import": ({ library }) => {
      const added = [], updated = [], errors = {};
      for (const { full_name: key, tags = [], favorite = false } of library.repos || fail("that isn't a repodock library file")) {
        try { if (repos.has(key)) updated.push(key); else added.push(add(key)); Object.assign(repos.get(key), { tags, favorite }); } catch (error) { errors[key] = error.message; }
      }
      return { added, updated, errors };
    },
  };

  const realFetch = window.fetch.bind(window);
  window.fetch = async (path, options) => {
    if (typeof path !== "string" || !path.startsWith("/api/")) return realFetch(path, options);
    const url = new URL(path, "http://localhost"), input = options?.body ? JSON.parse(options.body) : Object.fromEntries(url.searchParams);
    const answer = (data, status) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    try { return answer((routes[url.pathname] || fail("not found"))(input) || {}, 200); }
    catch (error) { return answer({ error: error.message }, 400); }
  };

  // The browser window for a running app --------------------------------------------
  function openUrl(url) {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) {
      const madeUp = Object.keys(CATALOG).find(key => CATALOG[key].madeUp && url.endsWith(key));
      if (madeUp) { toast(`${madeUp} is made up for this demo, so it has no GitHub page.`); return; }
      const link = document.createElement("a");
      Object.assign(link, { href: url, target: "_blank", rel: "noopener" }).click();
      return;
    }
    const job = [...jobs.values()].find(j => j.running && j.url === url);
    const page = job?.candidate?.page;
    if (!page) return;
    const dialog = document.createElement("dialog"), bar = document.createElement("div"), address = document.createElement("span"), close = document.createElement("button"), site = document.createElement("div");
    dialog.className = "demo-browser"; dialog.setAttribute("aria-label", `${job.key} in the browser`);
    bar.className = "bar"; address.className = "address mono"; address.textContent = url; site.className = "site";
    close.type = "button"; close.textContent = "Close"; close.addEventListener("click", () => dialog.close());
    // The app has its own styles, separate from the dashboard's.
    site.attachShadow({ mode: "open" }).innerHTML = page;
    bar.append(address, close); dialog.append(bar, site); document.body.append(dialog);
    dialog.addEventListener("keydown", event => event.stopPropagation()); // the dashboard's shortcuts are for the dashboard
    dialog.addEventListener("close", () => dialog.remove());
    dialog.showModal();
    for (const line of job.candidate.request?.() || []) log(job, line);
  }

  function avatar(owner) {
    const hue = [...owner].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="hsl(${hue},45%,45%)"/><text x="20" y="27" font-family="Segoe UI,sans-serif" font-size="20" font-weight="600" fill="#fff" text-anchor="middle">${owner.charAt(0).toUpperCase()}</text></svg>`);
  }

  // One project is already running when the demo opens.
  const first = repos.get("mdn/beginner-html-site");
  first.approved.add(chosen(first).command);
  launch(first);

  const note = document.createElement("div");
  note.className = "demo-note";
  note.innerHTML = '<span>This is Repodock’s real dashboard with sample projects. Their output is simulated, so nothing is installed or run.</span><button type="button">Start over</button><a href="/projects/repodock/#download" target="_top">Get the app</a>';
  note.querySelector("button").addEventListener("click", () => location.reload());
  document.getElementById("scroll").prepend(note);
  document.getElementById("add-input").placeholder = "Paste a GitHub link, e.g. 1j01/jspaint";
  addEventListener("DOMContentLoaded", () => { if (innerWidth > 900) { openLogs.add(first.key); refresh(); } });

  return { avatar };
})();
