import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { central, importsOf, isSecret, usedBy } from '../src/core/project.ts';
import { Project } from '../src/project.ts';

const parse = (files: Record<string, string>) => Object.entries(files).map(([path, text]) => ({ path, imports: importsOf(path, text) }));
const users = (target: string, files: Record<string, string>) => usedBy(target, parse(files)).map((u) => u.path);

test('files that import another are found in each language', () => {
  const cases: [target: string, files: Record<string, string>, expected: string[]][] = [
    ['src/cart/price.ts', {
      'src/a.ts': "import { price } from './cart/price';", 'src/cart/b.tsx': "import {\n  price,\n} from './price.js';", 'src/c.js': "const p = require('./cart/price');",
      'web/d.vue': "import p from '@/cart/price'", 'src/e.ts': "const p = await import('src/cart/price');", 'src/other/f.ts': "import x from './price';",
      'src/g.ts': "import x from 'price';", 'src/h.ts': "// see './cart/price'", 'src/i.ts': "import x from './cart/price-list';",
    }, ['src/a.ts', 'src/cart/b.tsx', 'src/c.js', 'web/d.vue', 'src/e.ts']],
    ['src/cart/index.ts', { 'src/a.ts': "export * from './cart';", 'src/cart/b.ts': "import x from '.';", 'src/c.ts': "import x from './index';" }, ['src/a.ts', 'src/cart/b.ts']],
    ['src/a.css', { 'index.html': '<link rel="stylesheet" href="src/a.css">', 'src/b.scss': "@use 'a';", 'src/c.css': '@import url("./a.css");', 'src/d.ts': "import './a.css';" }, ['index.html', 'src/b.scss', 'src/c.css', 'src/d.ts']],
    ['shop/cart.py', {
      'main.py': 'from shop.cart import total', 'shop/a.py': 'from .cart import (\n  total,\n)', 'shop/b.py': 'from . import cart, x', 'shop/sub/c.py': 'from ..cart import t', 'd.py': 'import os, shop.cart as c',
      'e.py': 'from shop import (\n    cart,\n)', 'f.py': 'from shop.cartography import x', 'g.py': '# import shop.cart', 'h.py': 'from shop.cart2 import x',
    }, ['main.py', 'shop/a.py', 'shop/b.py', 'shop/sub/c.py', 'd.py', 'e.py']],
    ['shop/__init__.py', { 'main.py': 'import shop', 'shop/a.py': 'from . import x', 'b.py': 'import workshop' }, ['main.py', 'shop/a.py']],
    ['internal/cart/cart.go', { 'main.go': 'import (\n\t"fmt"\n\tc "example.com/shop/internal/cart"\n)', 'x.go': 'import "example.com/shop/internal/cartoon"', 'y.go': 'x := "example.com/internal/cart/other"' }, ['main.go']],
    ['src/main/java/com/shop/Cart.java', { 'src/main/java/com/shop/web/A.java': 'import com.shop.Cart;', 'B.java': 'import com.other.Cart;', 'src/main/java/com/shop/C.java': 'class C { Cart cart; }', 'D.java': 'class D { Cart x; }' }, ['src/main/java/com/shop/web/A.java', 'src/main/java/com/shop/C.java']],
    ['src/cart.cpp', { 'src/main.cpp': '#include "cart.h"', 'test/t.cc': '#include <src/cart.h>', 'src/x.cpp': '#include "my_cart.h"' }, ['src/main.cpp', 'test/t.cc']],
    ['src/cart.rs', { 'src/main.rs': 'mod cart;\nuse crate::cart::Total;', 'src/b.rs': 'use crate::{cart, x};', 'src/c.rs': 'use other::cartoon;' }, ['src/main.rs', 'src/b.rs']],
    ['Models/Cart.cs', { 'A.cs': 'var c = new Cart();', 'B.cs': 'var c = new CartItem();', 'C.cs': '// Cart' }, ['A.cs']],
    ['lib/cart.rb', { 'a.rb': "require_relative 'lib/cart'", 'b.rb': "require 'cart'", 'c.rb': "require 'cartoon'" }, ['a.rb', 'b.rb']],
    ['src/Models/Cart.php', { 'a.php': 'use App\\Models\\Cart;', 'b.php': "require_once 'src/Models/Cart.php';", 'c.php': 'use App\\Other\\Cart;' }, ['a.php', 'b.php']],
  ];
  for (const [target, files, expected] of cases) assert.deepEqual(users(target, files).sort(), [...expected].sort(), target);
});

test('a file does not use itself, and the importing lines are given', () => {
  assert.deepEqual(usedBy('a.ts', parse({ 'a.ts': "import './a';", 'b.ts': "\nimport './a';\nexport * from './a';" })), [{ path: 'b.ts', lines: [2, 3] }]);
});

test('central files are those imported most, then likely starting points', () => {
  const files = parse({ 'src/main.ts': "import './a'; \nimport './b';", 'src/a.ts': "import './b';", 'src/b.ts': '', 'src/lonely.ts': '', 'deep/x/main.ts': '' });
  assert.deepEqual(central(files, 3), ['src/b.ts', 'src/a.ts', 'src/main.ts']);
  assert.deepEqual(central(files, 1), ['src/b.ts']);
});

test('files that may hold secrets are recognised', () => {
  for (const p of ['.env', 'web/.env.local', 'prod.env', 'server.pem', 'a/id_rsa', 'x.key', 'config/credentials.json', 'aws-credentials', 'secrets.yaml', 'secrets/db.ts', 'client_secret.json', '.npmrc', '.netrc', 'a.pfx']) assert.ok(isSecret(p), p);
  for (const p of ['.env.example', 'src/env.ts', 'keyboard.ts', 'src/key.ts', 'secretary.ts', 'README.md']) assert.ok(!isSecret(p), p);
});

function repo(t: { after(f: () => void): void }, files: Record<string, string>, git = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  if (git) execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

test('a project lists its files without ignored ones and secrets', async (t) => {
  const root = repo(t, { '.gitignore': 'dist/\n', 'dist/x.js': '', '.env': 'KEY=1', 'src/é a.ts': '', 'README.md': '# Hi' });
  const project = new Project(root, async () => assert.fail('git was not used'));
  assert.deepEqual((await project.files()).sort(), ['.gitignore', 'README.md', 'src/é a.ts']);
  assert.equal(await project.read('README.md'), '# Hi');
  assert.equal(await project.read('.env'), null);
  assert.equal(await project.read('../x'), null);
});

test('without git the other way of listing files is used', async (t) => {
  const root = repo(t, { 'a.ts': "import './b';", 'b.ts': '' }, false);
  const project = new Project(root, async () => ['a.ts', 'b.ts', '.env', 'node_modules/x/a.js']);
  assert.deepEqual(await project.files(), ['a.ts', 'b.ts']);
  assert.deepEqual(await project.usedBy('b.ts'), [{ path: 'a.ts', lines: [1] }]);
});

test('new and changed files are noticed after a refresh', async (t) => {
  const root = repo(t, { 'a.ts': '', 'b.ts': '' });
  const project = new Project(root, async () => []);
  assert.deepEqual(await project.usedBy('b.ts'), []);
  fs.writeFileSync(path.join(root, 'a.ts'), "import './b';");
  fs.writeFileSync(path.join(root, 'c.ts'), "import './b';");
  project.refresh();
  assert.deepEqual((await project.usedBy('b.ts')).map((u) => u.path), ['a.ts', 'c.ts']);
});

test('large projects are searched nearest first, within limits', async (t) => {
  const files = Object.fromEntries(Array.from({ length: 3200 }, (_, i) => [`far/f${i}.ts`, '']));
  const root = repo(t, { ...files, 'near/a.ts': "import './b';", 'near/b.ts': '', 'near/big.ts': `import './b';${' '.repeat(300_000)}` });
  const project = new Project(root, async () => []);
  const from = Date.now();
  assert.deepEqual((await project.usedBy('near/b.ts')).map((u) => u.path), ['near/a.ts']);
  assert.ok(Date.now() - from < 5000);
});
