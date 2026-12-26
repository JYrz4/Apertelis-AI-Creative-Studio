import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const lockPath = join(process.cwd(), 'package-lock.json');
const pkgPath = join(process.cwd(), 'package.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

const summary = {
  production: { total: 0, licenses: {} },
  development: { total: 0, licenses: {} },
  copyleftProd: [],
  weakCopyleftProd: [],
  unknownProd: [],
};

const STRONG_COPYLEFT_RE = /\b(GPL|AGPL|SSPL|CPAL|EUPL|CC-BY-NC)\b/i;
const WEAK_COPYLEFT_RE = /\bLGPL\b/i;

function detectLicense(entryPath, meta) {
  if (typeof meta.license === 'string' && meta.license.trim()) return meta.license.trim();
  const packageJsonPath = join(process.cwd(), entryPath, 'package.json');
  if (existsSync(packageJsonPath)) {
    const installed = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    if (typeof installed.license === 'string' && installed.license.trim()) return installed.license.trim();
    if (Array.isArray(installed.licenses) && installed.licenses.length > 0) {
      return installed.licenses.map(l => l.type || l.name).filter(Boolean).join(' OR ');
    }
  }
  return 'UNKNOWN';
}

const packages = lock.packages ?? {};
for (const [entryPath, meta] of Object.entries(packages)) {
  if (!entryPath) continue;
  const name = entryPath.split('node_modules/').pop() || entryPath;
  const version = meta.version ?? 'unknown';
  const license = detectLicense(entryPath, meta);
  const bucket = meta.dev ? 'development' : 'production';
  summary[bucket].total++;
  summary[bucket].licenses[license] = (summary[bucket].licenses[license] ?? 0) + 1;
  if (!meta.dev) {
    if (/(?<!L)GPL\b|\bAGPL\b|\bSSPL\b|\bCPAL\b|\bEUPL\b|\bCC-BY-NC\b/i.test(license) && STRONG_COPYLEFT_RE.test(license)) {
      summary.copyleftProd.push({ name, version, license });
    } else if (WEAK_COPYLEFT_RE.test(license)) {
      summary.weakCopyleftProd.push({ name, version, license });
    }
    if (license === 'UNKNOWN') summary.unknownProd.push({ name, version, license });
  }
}

const sortEntries = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]);

const report = {
  packageName: pkg.name,
  packageVersion: pkg.version,
  generatedAt: new Date().toISOString().slice(0, 10),
  productionTotal: summary.production.total,
  developmentTotal: summary.development.total,
  productionLicenses: Object.fromEntries(sortEntries(summary.production.licenses)),
  developmentLicenses: Object.fromEntries(sortEntries(summary.development.licenses)),
  strongCopyleftProductionPackages: summary.copyleftProd,
  weakCopyleftProductionPackages: summary.weakCopyleftProd,
  unknownProductionPackages: summary.unknownProd,
};

const writeReport = process.argv.includes('--write');
if (writeReport) {
  const outPath = join(process.cwd(), 'docs', 'LICENSE-AUDIT.md');
  mkdirSync(dirname(outPath), { recursive: true });
  const prodRows = sortEntries(summary.production.licenses).map(([lic, count]) => `| \`${lic}\` | ${count} |`).join('\n');
  const devRows = sortEntries(summary.development.licenses).map(([lic, count]) => `| \`${lic}\` | ${count} |`).join('\n');
  const flaggedRows = summary.copyleftProd.length === 0 && summary.unknownProd.length === 0
    ? 'No strong-copyleft, non-commercial, or unknown licenses were found in production npm dependencies.'
    : [...summary.copyleftProd, ...summary.unknownProd].map(p => `- \`${p.name}@${p.version}\`: \`${p.license}\``).join('\n');
  const weakRows = summary.weakCopyleftProd.length === 0
    ? 'None.'
    : summary.weakCopyleftProd.map(p => `- \`${p.name}@${p.version}\`: \`${p.license}\``).join('\n');

  const md = `# Dependency & Weight License Audit

Generated on \`${report.generatedAt}\` by \`npm run audit:licenses -- --write\` against \`package-lock.json\` for **${pkg.name} ${pkg.version}**.

## Summary

- **Production npm packages:** ${report.productionTotal}
- **Development npm packages:** ${report.developmentTotal}
- **Strong copyleft / NC / unknown in production:** ${summary.copyleftProd.length + summary.unknownProd.length}
- **Weak copyleft (dynamic native libvips bindings via \`sharp\`):** ${summary.weakCopyleftProd.length}

## Production Dependency Licenses

| SPDX / Declared License | Count |
|---|---:|
${prodRows}

## Development Dependency Licenses

| SPDX / Declared License | Count |
|---|---:|
${devRows}

## Strong Copyleft / NC / Unknown Production Packages

${flaggedRows}

## Weak Copyleft Notice (\`LGPL-3.0-or-later\`)

The packages below are optional platform-specific prebuilt bindings for \`sharp\` / \`libvips\` installed dynamically at runtime (not statically merged into Apertelis's source code). Preserve their notices when redistributing binaries or container images:

${weakRows}

## Bundled Assets

- **Geist & Geist Mono fonts** (\`src/app/fonts/\`): SIL Open Font License 1.1 (\`OFL.txt\`).
- **Studio illustrations** (\`public/lumora-logo.svg\`, \`public/lumora-horizon.webp\`): Project logo and maintainer-approved original AI-generated castle-and-valley illustration.
- **Adapted shadcn/ui primitives** (\`src/components/ui/\`): MIT notice in \`docs/licenses/shadcn-ui-MIT.txt\`.
- **Screenshots** (\`docs/capturas/*.webp\`): Generated from offline simulated demo session, stripped of EXIF/XMP metadata.

## External Software & Weights (NOT Bundled)

| Component | Declared Terms | Status |
|---|---|---|
| ComfyUI (optional external engine) | GPL-3.0 | Not bundled; invoked only over local loopback HTTP API. |
| Juggernaut XL v9 (SDXL checkpoint) | CreativeML Open RAIL-M (with commercial API clauses) | Not bundled; operator must review terms before use. |
| Pony Diffusion V6 XL & workflow LoRAs | Third-party terms vary by variant/hash | Not bundled; verify exact source & license before downloading. |
| 4x-UltraSharp upscaler | CC BY-NC-SA 4.0 (Kim2091 hash match) | Not bundled; restricted to non-commercial unless replaced. |
| Ollama / LM Studio / Cloud LLM models | Provider & model-specific licenses | Not bundled; operator supplies authorized server/API access. |

> **Repository license note:** Apertelis's own source code and associated documentation are available under the [MIT License](../LICENSE), copyright (c) 2026 JYrz4. Third-party components, assets and external model weights retain their respective terms.
`;
  writeFileSync(outPath, md, 'utf8');
}

console.log(JSON.stringify(report, null, 2));

if (summary.copyleftProd.length > 0 || summary.unknownProd.length > 0) {
  console.error('License audit flagged production packages.');
  process.exit(1);
}
