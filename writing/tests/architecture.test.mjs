import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const layers = {
  domain: ['domain'],
  application: ['application', 'domain'],
  adapters: ['adapters', 'application', 'domain'],
  'index.ts': ['application', 'domain'],
};

async function* sources(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, item.name);
    if (item.isDirectory()) yield* sources(path);
    else if (item.isFile() && path.endsWith('.ts')) yield path;
  }
}

test('static dependencies point toward the core; core files do not import host modules', async () => {
  for await (const path of sources(root)) {
    const name = relative(root, path);
    const layer = name.split(sep)[0];
    assert.ok(layers[layer], `Unclassified source file: ${name}`);
    const source = await readFile(path, 'utf8');
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith('.')) {
        assert.equal(layer, 'adapters', `${name} imports external module ${fileName}`);
        assert.equal(
          fileName.startsWith('@deepseek-ai/'),
          false,
          `${name} imports DSH package ${fileName}; the bundle must stay installable without resolving DSH packages`,
        );
        continue;
      }
      const destination = relative(root, resolve(dirname(path), fileName)).split(sep)[0];
      assert.ok(layers[layer].includes(destination), `${name} imports ${fileName} across a layer boundary`);
    }
  }
});

test('domain and application sources import only each other (no node built-ins, no host APIs)', async () => {
  for await (const path of sources(resolve(root, 'domain'))) {
    const source = await readFile(path, 'utf8');
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      assert.equal(fileName.startsWith('.'), true, `domain file ${path} imports external module ${fileName}`);
    }
  }
  for await (const path of sources(resolve(root, 'application'))) {
    const source = await readFile(path, 'utf8');
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      assert.equal(fileName.startsWith('.'), true, `application file ${path} imports external module ${fileName}`);
      if (!fileName.startsWith('.')) continue;
      const destination = relative(root, resolve(dirname(path), fileName)).split(sep)[0];
      assert.ok(['application', 'domain'].includes(destination), `${path} imports across ${destination}`);
    }
  }
});

test('compiled public entry and desktop plugin load without DSH or Python', async () => {
  await import('../dist/index.js');
  const plugin = await import('../dist/adapters/desktop/plugin.js');
  assert.equal(plugin.name, 'writing-core');
  assert.deepEqual(plugin.inject, ['tools']);
  assert.equal(typeof plugin.apply, 'function');
});

test('plugin runtime modules are declared in the bundle file list', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(manifest.files.includes('dist'), 'bundle files must ship the compiled plugin');
  assert.ok(manifest.files.includes('cordis.patch.yml'), 'bundle files must ship the preset patch');
});
