const { spawn } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, isAbsolute, join, relative, resolve } = require('node:path');
const { createInterface } = require('node:readline');

const root = resolve(__dirname, '../..');
const skillsDir = join(root, '.agents', 'skills');

function checkLinks(file) {
  const markdown = readFileSync(file, 'utf8').replace(/^(`{3,}|~{3,}).*\r?\n[\s\S]*?^\1[ \t]*\r?$/gm, '');
  for (const [, target] of markdown.matchAll(/\]\(<?([^\s<>)]*)>?(?:\s+"[^"]*")?\)/g)) {
    if (!target || target.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(target)) continue;
    const destination = resolve(dirname(file), decodeURIComponent(target.split(/[?#]/)[0]));
    const fromRoot = relative(root, destination);
    if (isAbsolute(fromRoot) || fromRoot.split(/[\\/]/)[0] === '..' || !existsSync(destination)) {
      throw new Error(`${relative(root, file)}: unresolved project link ${target}`);
    }
  }
}

function checkMarkdown(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) checkMarkdown(file);
    if (entry.isFile() && entry.name.endsWith('.md')) checkLinks(file);
  }
}

function readProjectSkills() {
  const names = readdirSync(skillsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
    .map(entry => entry.name);
  if (names.length === 0) throw new Error('No skill directories found');

  for (const name of names) {
    if (!/^[a-z\d]+(?:-[a-z\d]+)*$/.test(name) || name.length > 64) {
      throw new Error(`Invalid skill directory name: ${name}`);
    }
    const directory = join(skillsDir, name);
    const entrypoint = join(directory, 'SKILL.md');
    if (!existsSync(entrypoint)) throw new Error(`${name}: missing SKILL.md`);
    checkMarkdown(directory);
  }
  checkLinks(join(root, 'AGENTS.md'));
  checkMarkdown(__dirname);
  return names;
}

async function discoverSkills(profile) {
  const systemVariables = /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => systemVariables.test(name)));
  const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    cwd: root,
    env: { ...env, CODEX_HOME: profile },
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 15000,
    windowsHide: true,
  });
  const close = new Promise((resolveClose, reject) => {
    child.once('error', reject);
    child.once('close', resolveClose);
  });
  let writeError;
  child.stdin.on('error', error => { writeError = error; });
  const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);

  async function request() {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'willow-skill-check', version: '1' } } });
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const reply = JSON.parse(line);
        if (reply.id !== 1 && reply.id !== 2) continue;
        if (reply.error) throw new Error(reply.error.message);
        if (reply.id === 2) return reply.result.data[0];
        send({ method: 'initialized' });
        send({ id: 2, method: 'skills/list', params: { cwds: [root], forceReload: true } });
      }
    } finally {
      child.stdin.end();
    }
  }

  const [reply, exit] = await Promise.allSettled([request(), close]);
  if (exit.status === 'rejected') throw exit.reason;
  if (reply.status === 'rejected') throw reply.reason;
  if (writeError) throw writeError;
  if (!reply.value || exit.value !== 0) throw new Error('Codex App Server did not return a valid skills/list response');
  return reply.value;
}

async function main() {
  const names = readProjectSkills();
  const profile = mkdtempSync(join(tmpdir(), 'willow-skills-'));
  try {
    const { skills, errors } = await discoverSkills(profile);
    if (errors.length) throw new Error(JSON.stringify(errors));

    for (const name of names) {
      const matches = skills.filter(skill => skill.name === name);
      const [skill] = matches;
      const expectedPath = join(skillsDir, name, 'SKILL.md');
      if (matches.length !== 1 || skill.scope !== 'repo' || !skill.enabled ||
          !skill.description?.trim() || relative(expectedPath, skill.path) !== '') {
        throw new Error(`${name}: expected one enabled repo skill with this directory name and SKILL.md`);
      }
    }
    console.log(`Validated and discovered ${names.length} repository skills:\n${names.sort().join('\n')}`);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
