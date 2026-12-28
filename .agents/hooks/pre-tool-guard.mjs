import fs from 'node:fs';

const MAX_RECURSION_DEPTH = 5;

const GIT_OPTIONS_WITH_VALUE = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--exec-path',
  '--super-prefix',
  '--config-env',
]);

const SHELL_NAMES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash']);
const WRAPPER_CMDS = new Set(['env', 'sudo', 'command', 'exec', 'nohup', 'time']);

const BLOCKED_RM_TARGETS = new Set([
  '/',
  '/*',
  '/.',
  '/./',
  '/..',
  '/../',
  '~',
  '~/',
  '~/*',
  '~/.',
  '$HOME',
  '$HOME/',
  '$HOME/*',
  '$HOME/.',
  '${HOME}',
  '${HOME}/',
  '${HOME}/*',
  '${HOME}/.',
  '..',
  '../',
  '../*',
  '.git',
  '.git/',
  '.git/*',
  './.git',
  './.git/',
  './.git/*',
]);

const SAFE_ENV_FILES = new Set(['.env.example', '.env.sample', '.env.template']);
const PROTECTED_BRANCHES = new Set(['main', 'master', 'refs/heads/main', 'refs/heads/master']);
const BLOCKED_K8S_KINDS = new Set([
  'namespace',
  'namespaces',
  'ns',
  'pvc',
  'persistentvolumeclaim',
  'persistentvolumeclaims',
  'pv',
  'persistentvolume',
  'persistentvolumes',
  'cluster',
  'clusters',
]);

function allow() {
  process.stdout.write('{"decision":"allow"}\n');
  process.exit(0);
}

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: 'deny', reason }) + '\n');
  process.exit(0);
}

function splitShellSegments(command) {
  const segments = [];
  let current = '';
  let quote = null;
  let subshellDepth = 0;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];

    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      continue;
    }

    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < command.length) {
        current += command[++i];
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === '\\' && i + 1 < command.length) {
      current += ch + command[++i];
      continue;
    }

    if (ch === '$' && command[i + 1] === '(') {
      subshellDepth++;
      current += '$(';
      i++;
      continue;
    }

    if (subshellDepth > 0) {
      if (ch === '(') subshellDepth++;
      else if (ch === ')') subshellDepth--;
      current += ch;
      continue;
    }

    if (ch === ';' || ch === '\n') {
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }

    if (ch === '&' && command[i + 1] === '&') {
      if (current.trim()) segments.push(current.trim());
      current = '';
      i++;
      continue;
    }

    if (ch === '|') {
      if (command[i + 1] === '|') i++;
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }

    current += ch;
  }

  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenize(segment) {
  const tokens = [];
  let current = '';
  let hasToken = false;
  let quote = null;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < segment.length) {
        const next = segment[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next;
          i++;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    hasToken = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '\\' && i + 1 < segment.length) {
      current += segment[++i];
    } else {
      current += ch;
    }
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

function extractCommandSubstitutions(command) {
  const results = [];
  let quote = null;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];

    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }

    if (quote === '"') {
      if (ch === '\\' && i + 1 < command.length) {
        i++;
        continue;
      }
      if (ch === '"') {
        quote = null;
        continue;
      }
    } else {
      if (ch === '\\' && i + 1 < command.length) {
        i++;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
    }

    if (ch === '$' && command[i + 1] === '(') {
      let depth = 1;
      let innerQuote = null;
      const start = i + 2;
      let j = start;
      for (; j < command.length && depth > 0; j++) {
        const c = command[j];
        if (innerQuote === "'") {
          if (c === "'") innerQuote = null;
        } else if (innerQuote === '"') {
          if (c === '\\' && j + 1 < command.length) {
            j++;
          } else if (c === '"') {
            innerQuote = null;
          }
        } else {
          if (c === '\\' && j + 1 < command.length) {
            j++;
          } else if (c === "'" || c === '"') {
            innerQuote = c;
          } else if (c === '(') {
            depth++;
          } else if (c === ')') {
            depth--;
            if (depth === 0) break;
          }
        }
      }
      if (depth === 0) {
        results.push(command.slice(start, j));
        i = j;
      }
      continue;
    }

    if (ch === '`') {
      const start = i + 1;
      let j = start;
      for (; j < command.length; j++) {
        if (command[j] === '\\' && j + 1 < command.length) {
          j++;
          continue;
        }
        if (command[j] === '`') {
          break;
        }
      }
      if (j < command.length && command[j] === '`') {
        results.push(command.slice(start, j));
        i = j;
      }
    }
  }

  return results;
}

function findCommandIndex(tokens, name) {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) continue;
    const base = tok.split('/').pop();
    if (WRAPPER_CMDS.has(base)) continue;
    if (base === name) return i;
    break;
  }
  return -1;
}

function checkGitPush(tokens) {
  const gitIdx = findCommandIndex(tokens, 'git');
  if (gitIdx === -1) return;

  let pushIdx = -1;
  for (let i = gitIdx + 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'push') {
      pushIdx = i;
      break;
    }
    if (GIT_OPTIONS_WITH_VALUE.has(tok)) {
      i++;
      continue;
    }
    if (!tok.startsWith('-')) {
      break;
    }
  }
  if (pushIdx === -1) return;

  const pushArgs = tokens.slice(pushIdx + 1);
  const hasForce = pushArgs.some(
    (t) => t === '--force' || /^-[A-Za-z]*f[A-Za-z]*$/.test(t)
  );
  if (hasForce) {
    deny('Non-lease force push (--force / -f) is blocked. Use --force-with-lease on a feature branch.');
  }

  for (const arg of pushArgs) {
    if (arg.startsWith('-')) continue;
    const cleaned = arg.replace(/^\+/, '');
    if (PROTECTED_BRANCHES.has(cleaned)) {
      deny(`Direct git push to ${cleaned} is blocked. Push a feature branch and open a PR instead.`);
    }
    if (cleaned.includes(':')) {
      const dest = cleaned.split(':').slice(1).join(':');
      if (PROTECTED_BRANCHES.has(dest)) {
        deny(`Direct git push targeting ${dest} is blocked. Push a feature branch and open a PR instead.`);
      }
    }
  }
}

function checkGcloudDelete(tokens) {
  const idx = findCommandIndex(tokens, 'gcloud');
  if (idx === -1) return;
  const rest = tokens.slice(idx + 1);
  if (rest.includes('delete')) {
    deny('Destructive gcloud delete operations are blocked by pre-tool-guard.');
  }
}

function checkAwsDestructive(tokens) {
  const idx = findCommandIndex(tokens, 'aws');
  if (idx === -1) return;
  const rest = tokens.slice(idx + 1).filter((t) => !t.startsWith('-') || t === '--force');
  for (const tok of rest) {
    if (/^delete-[a-z0-9-]+$/i.test(tok)) {
      deny(`Destructive AWS operation '${tok}' is blocked by pre-tool-guard.`);
    }
    if (tok === 'terminate-instances') {
      deny('Destructive AWS terminate-instances operation is blocked by pre-tool-guard.');
    }
  }
  const hasS3 = rest.includes('s3');
  const hasRb = rest.includes('rb');
  const hasForce = tokens.slice(idx + 1).some((t) => t === '--force' || t === '-f');
  if (hasS3 && hasRb && hasForce) {
    deny('Destructive AWS s3 rb --force is blocked by pre-tool-guard.');
  }
}

function checkIacDestroy(tokens) {
  let idx = findCommandIndex(tokens, 'terraform');
  let tool = 'terraform';
  if (idx === -1) {
    idx = findCommandIndex(tokens, 'tofu');
    tool = 'tofu';
  }
  if (idx === -1) return;

  for (let i = idx + 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith('-chdir=')) continue;
    if (tok === '-chdir') {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (tok === 'destroy') {
      deny(`Destructive '${tool} destroy' is blocked by pre-tool-guard.`);
    }
    break;
  }
}

function checkKubectlAndHelm(tokens) {
  const kIdx = findCommandIndex(tokens, 'kubectl');
  if (kIdx !== -1) {
    const rest = tokens.slice(kIdx + 1);
    const delIdx = rest.indexOf('delete');
    if (delIdx !== -1) {
      const delArgs = rest.slice(delIdx + 1);
      if (delArgs.includes('--all')) {
        deny('Destructive kubectl delete --all is blocked by pre-tool-guard.');
      }
      for (const arg of delArgs) {
        if (arg.startsWith('-')) continue;
        const kind = arg.split('/')[0].toLowerCase();
        if (BLOCKED_K8S_KINDS.has(kind)) {
          deny(`Destructive kubectl delete targeting '${arg}' is blocked by pre-tool-guard.`);
        }
        break;
      }
    }
  }

  const hIdx = findCommandIndex(tokens, 'helm');
  if (hIdx !== -1) {
    const rest = tokens.slice(hIdx + 1);
    if (rest.includes('uninstall') || rest.includes('delete')) {
      deny('Destructive helm uninstall is blocked by pre-tool-guard.');
    }
  }
}

function checkDestructiveRm(tokens) {
  const rmIdx = findCommandIndex(tokens, 'rm');
  if (rmIdx === -1) return;

  const args = tokens.slice(rmIdx + 1);
  let hasRecursive = false;
  let hasForce = false;
  let afterDoubleDash = false;
  const targets = [];

  for (const arg of args) {
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
    } else if (!afterDoubleDash && arg === '--recursive') {
      hasRecursive = true;
    } else if (!afterDoubleDash && arg === '--force') {
      hasForce = true;
    } else if (!afterDoubleDash && /^-[A-Za-z]+$/.test(arg)) {
      if (arg.includes('r') || arg.includes('R')) hasRecursive = true;
      if (arg.includes('f')) hasForce = true;
    } else if (afterDoubleDash || !arg.startsWith('-')) {
      targets.push(arg);
    }
  }

  if (!hasRecursive) return;

  for (const target of targets) {
    const normalized = target.replace(/\/+/g, '/');
    const isGitDir = normalized === '.git' || normalized.endsWith('/.git') || normalized.includes('/.git/');
    if (hasForce && (BLOCKED_RM_TARGETS.has(normalized) || isGitDir)) {
      deny(`Destructive recursive rm targeting '${target}' is blocked by pre-tool-guard.`);
    }
    if (BLOCKED_RM_TARGETS.has(normalized) && (normalized === '/' || normalized === '~' || normalized === '$HOME' || normalized === '${HOME}')) {
      deny(`Destructive recursive rm targeting '${target}' is blocked by pre-tool-guard.`);
    }
  }
}

function checkSecretAccess(text) {
  if (/application_default_credentials\.json/i.test(text)) {
    deny('Accessing application_default_credentials.json is blocked by pre-tool-guard.');
  }

  if (/[^\s/"']*service-account[^\s/"']*\.json/i.test(text)) {
    deny('Accessing service-account JSON credentials is blocked by pre-tool-guard.');
  }

  if (/\.aws\/credentials\b/i.test(text)) {
    deny('Accessing .aws/credentials is blocked by pre-tool-guard.');
  }

  if (/(?:^|[\s/"'=:(`{])kubeconfig(?=$|[\s/"';&|)`}])/i.test(text)) {
    deny('Accessing kubeconfig is blocked by pre-tool-guard.');
  }

  const tfstateMatches = text.match(
    /(?:^|[\s/"'=:(`{])([^\s/"'=:(`{]*\.tfstate(?:\.[A-Za-z0-9_.-]+)?)(?=$|[\s/"';&|)`}])/gi
  );
  if (tfstateMatches) {
    deny(`Accessing Terraform state file '${tfstateMatches[0].trim()}' is blocked by pre-tool-guard.`);
  }

  const tfvarsMatches = text.match(
    /(?:^|[\s/"'=:(`{])([^\s/"'=:(`{]*\.tfvars(?:\.[A-Za-z0-9_.-]+)?)(?=$|[\s/"';&|)`}])/gi
  );
  if (tfvarsMatches) {
    for (const raw of tfvarsMatches) {
      const cleaned = raw.replace(/^[\s/"'=:(`{]+/, '');
      if (!cleaned.toLowerCase().endsWith('.tfvars.example')) {
        deny(`Accessing secret Terraform vars file '${cleaned}' is blocked by pre-tool-guard.`);
      }
    }
  }

  const envMatches = text.match(
    /(?:^|[\s/"'=:(`{])(\.env(?:[._-][A-Za-z0-9_.-]+)?)(?=$|[\s/"';&|)`}])/g
  );
  if (envMatches) {
    for (const raw of envMatches) {
      const cleaned = raw.replace(/^[\s/"'=:(`{]+/, '');
      if (!SAFE_ENV_FILES.has(cleaned)) {
        deny(`Accessing secret environment file '${cleaned}' is blocked by pre-tool-guard.`);
      }
    }
  }

  if (/(?:^|[\s/"'=:(`{])(id_rsa|id_ed25519)(?=$|[\s/"';&|)`}])/.test(text)) {
    deny('Accessing SSH private key files (id_rsa / id_ed25519) is blocked by pre-tool-guard.');
  }

  if (/[^\s"';&|()`{}]+\.pem(?=$|[\s"';&|)`}])/.test(text)) {
    deny('Accessing .pem key/certificate files is blocked by pre-tool-guard.');
  }
}

function checkSubshells(tokens, depth) {
  if (depth >= MAX_RECURSION_DEPTH) return;

  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx++;
      continue;
    }
    const base = tok.split('/').pop();
    if (WRAPPER_CMDS.has(base)) {
      idx++;
      continue;
    }
    break;
  }

  if (idx >= tokens.length) return;

  const cmdBase = tokens[idx].split('/').pop();

  if (cmdBase === 'eval') {
    const rest = tokens.slice(idx + 1);
    if (rest[0] === '--') rest.shift();
    if (rest.length > 0) {
      inspectCommand(rest.join(' '), depth + 1);
    }
    return;
  }

  if (SHELL_NAMES.has(cmdBase)) {
    for (let i = idx + 1; i < tokens.length; i++) {
      const flag = tokens[i];
      if (flag === '--') break;
      if (
        flag === '-o' ||
        flag === '+o' ||
        /^-[A-Za-z]*o$/.test(flag) ||
        flag === '--rcfile' ||
        flag === '--init-file'
      ) {
        i++;
        continue;
      }
      if (flag === '-c' || /^-[A-Za-z]*c[A-Za-z]*$/.test(flag)) {
        if (i + 1 < tokens.length) {
          inspectCommand(tokens[i + 1], depth + 1);
        }
        break;
      }
      if (!flag.startsWith('-')) {
        break;
      }
    }
  }
}

function inspectCommand(command, depth = 0) {
  if (!command || depth > MAX_RECURSION_DEPTH) return;

  checkSecretAccess(command);

  if (depth < MAX_RECURSION_DEPTH) {
    for (const sub of extractCommandSubstitutions(command)) {
      inspectCommand(sub, depth + 1);
    }
  }

  for (const segment of splitShellSegments(command)) {
    if (segment.startsWith('(') && segment.endsWith(')') && depth < MAX_RECURSION_DEPTH) {
      inspectCommand(segment.slice(1, -1), depth + 1);
    }
    const tokens = tokenize(segment);
    if (tokens.length === 0) continue;
    checkSecretAccess(tokens.join(' '));
    checkGitPush(tokens);
    checkGcloudDelete(tokens);
    checkAwsDestructive(tokens);
    checkIacDestroy(tokens);
    checkKubectlAndHelm(tokens);
    checkDestructiveRm(tokens);
    checkSubshells(tokens, depth);
  }
}

let rawInput = '';
try {
  rawInput = fs.readFileSync(0, 'utf8');
} catch {
  allow();
}

if (!rawInput.trim()) {
  allow();
}

let payload;
try {
  payload = JSON.parse(rawInput);
} catch {
  allow();
}

const filePath = String(
  payload?.toolCall?.args?.Path ??
    payload?.toolCall?.args?.AbsolutePath ??
    payload?.tool_input?.file_path ??
    payload?.file_path ??
    ''
).trim();

if (filePath) {
  checkSecretAccess(filePath);
}

const command = String(
  payload?.toolCall?.args?.CommandLine ??
    payload?.tool_input?.command ??
    payload?.CommandLine ??
    ''
).trim();

if (command) {
  inspectCommand(command, 0);
}

allow();
