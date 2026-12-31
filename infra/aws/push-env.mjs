#!/usr/bin/env node
// Upload a .env file to SSM Parameter Store as SecureString. Values are never printed.
// Usage: node infra/aws/push-env.mjs ~/chingiringi-prod.env
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Values are literal: everything after the first "=", minus one pair of surrounding
// quotes. A dotenv parser would cut a password at "#".
function readEnv(text) {
  const out = {};
  text.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*(#.*)?$/.test(line)) return;
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!match) {
      console.warn(`warning: line ${index + 1} is not KEY=value and was ignored`);
      return;
    }
    let value = match[2].trim();
    if (value.length > 1 && /^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    out[match[1]] = value;
  });
  return out;
}

const [file] = process.argv.slice(2);
if (!file) {
  console.error('usage: node infra/aws/push-env.mjs <env-file>');
  process.exit(2);
}
const region = process.env.AWS_REGION || 'ap-south-1';
const prefix = process.env.PARAM_PREFIX || '/chingiringi/prod';
const env = readEnv(readFileSync(file, 'utf8'));

// These two come from the task definition; ECS rejects a name defined twice.
const fromTaskDefinition = new Set(['NODE_ENV', 'PORT']);

if (env.SMTP_HOST && env.RESEND_API_KEY) {
  console.warn('warning: SMTP_HOST is set, so email will use SMTP and ignore RESEND_API_KEY.');
}

let written = 0;
for (const [name, value] of Object.entries(env)) {
  if (fromTaskDefinition.has(name) || value === '') {
    console.log(`skip ${name}`);
    continue;
  }
  // The value travels over stdin so it never appears in the process list.
  execFileSync(
    'aws',
    ['ssm', 'put-parameter', '--region', region, '--cli-input-json', 'file:///dev/stdin'],
    {
      input: JSON.stringify({ Name: `${prefix}/${name}`, Value: value, Type: 'SecureString', Overwrite: true }),
      stdio: ['pipe', 'ignore', 'inherit'],
    },
  );
  console.log(`set  ${name}`);
  written += 1;
}
console.log(`${written} parameters written under ${prefix} (${region})`);
