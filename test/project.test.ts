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

test('imports are told apart from look-alikes', () => {
  const cases: [target: string, files: Record<string, string>, expected: string[]][] = [
    ['src/cart/index.ts', { 'src/a.ts': "import './cart/index.js';", 'src/b.ts': "import './cart/index';", 'src/c.ts': "import '@/cart';", 'src/d.ts': "import './other/index.js';" }, ['src/a.ts', 'src/b.ts', 'src/c.ts']],
    ['css/_variables.scss', { 'css/a.scss': "@use 'variables';", 'css/x/b.scss': "@import '../variables';", 'css/c.scss': "@use '_variables.scss';", 'css/d.scss': "@use 'other';" }, ['css/a.scss', 'css/x/b.scss', 'css/c.scss']],
    ['src/mod.ts', { 'src/a.ts': "import './mod';", 'b.ts': "import './src';" }, ['src/a.ts']],
    ['shop/index.py', { 'a.py': 'import shop.index', 'b.py': 'import shop' }, ['a.py']],
    ['src/utils.ts', { 'src/x/a.ts': "import '@/utils';", 'b.ts': "import 'utils';" }, ['src/x/a.ts']],
    ['src/deep/x/utils.ts', { 'src/a.ts': "import '@/utils';" }, []],
    ['src/types.d.ts', { 'src/a.ts': "import type { T } from './types';" }, ['src/a.ts']],
    ['src/Button.tsx', { 'src/a.tsx': "import './Button.css';", 'src/b.tsx': "import './Button';" }, ['src/b.tsx']],
    ['src/Button.css', { 'src/a.tsx': "import './Button';", 'src/b.tsx': "import './Button.css';" }, ['src/b.tsx']],
    ['src/user.ts', { 'src/a.ts': "import './user.service';", 'src/b.ts': "/*\nimport './user';\n*/", 'src/c.ts': "import './user.js';" }, ['src/c.ts']],
    ['src/user.service.ts', { 'src/a.ts': "import './user.service';" }, ['src/a.ts']],
    ['http/server.go', { 'a.go': 'import "net/http"', 'b.go': 'import "shop/http"' }, ['b.go']],
    ['log/log.go', { 'a.go': 'import (\n\t"log"\n)' }, []],
    ['src/store/error.rs', { 'src/a.rs': 'use crate::web::error;', 'src/b.rs': 'use crate::store::error::E;', 'src/store/mod.rs': 'mod error;', 'src/store/c.rs': 'use super::error::E;', 'src/web/mod.rs': 'mod error;' }, ['src/b.rs', 'src/store/mod.rs', 'src/store/c.rs']],
    ['src/store/mod.rs', { 'src/store/c.rs': 'use super::Store;', 'src/store/d.rs': 'use super::error::E;', 'src/main.rs': 'mod store;' }, ['src/store/c.rs', 'src/main.rs']],
    ['com/shop/Cart.java', { 'com/web/A.java': 'import com.shop.*;\nclass A { Cart c; }', 'com/web/B.java': 'import com.shop.*;\nclass B { Order o; }', 'com/shop/C.java': 'f("http://x", new Cart());', 'com/shop/D.java': 'f("Cart missing");' }, ['com/web/A.java', 'com/shop/C.java']],
    ['Models/Cart.cs', { 'A.cs': 'var x = "Cart missing";', 'B.cs': 'Open(@"C:\\", new Cart());' }, ['B.cs']],
  ];
  for (const [target, files, expected] of cases) assert.deepEqual(users(target, files).sort(), [...expected].sort(), target);
});

test('unusual files are searched quickly', () => {
  const n = 200_000;
  const fill = (text: string) => text.repeat(Math.ceil(n / text.length));
  const cases: [string, string][] = [
    ['a.html', fill('<script ')], ['a.html', fill('<link ')], ['a.ts', `import${' '.repeat(50_000)}`.repeat(3)], ['a.ts', `from${' '.repeat(n)}`], ['a.ts', fill("import'a';")], ['a.ts', fill('/*\n')],
    ['a.py', `from ${'.'.repeat(n)}`], ['a.py', `from${' '.repeat(n)}`], ['a.py', fill('from a import (\n')], ['a.rs', fill('use crate\n')], ['a.rs', fill('pub(')],
    ['a.java', fill('/*')], ['a.java', fill('\\"')], ['a.java', fill('"')], ['a.cs', fill('@"')], ['a.cs', fill('Ab ')], ['a.go', fill('import "a"\n')], ['a.cpp', fill('#include "a"\n')], ['a.php', fill('require (')], ['a.rb', `require${' '.repeat(n)}`],
  ];
  for (const [path, text] of cases) {
    const from = performance.now();
    importsOf(path, text);
    const took = performance.now() - from;
    assert.ok(took < 1000, `${path} ${JSON.stringify(text.slice(0, 20))} took ${took} ms`);
  }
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
  for (const p of ['.env', 'web/.env.local', 'prod.env', 'server.pem', 'a/id_rsa', 'x.key', 'config/credentials.json', 'aws-credentials', 'secrets.yaml', 'secrets/db.ts', 'client_secret.json', '.npmrc', '.netrc', 'a.pfx', 'clientSecret.ts', 'serviceAccountKey.json', 'passwords.txt', 'app.p8', 'key.ppk', 'terraform.tfvars', '.envrc']) assert.ok(isSecret(p), p);
  for (const p of ['.env.example', 'src/env.ts', 'keyboard.ts', 'src/key.ts', 'secretary.ts', 'README.md', 'src/PasswordInput.tsx']) assert.ok(!isSecret(p), p);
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

test('large projects are searched nearest first, and large files from the top', async (t) => {
  const files = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`far/f${i}.ts`, "import '../near/b';"]));
  const root = repo(t, { ...files, 'near/a.ts': "import './b';", 'near/b.ts': '', 'near/big.ts': `import './b';${' '.repeat(300_000)}import './a';` });
  const project = new Project(root, async () => [], 3);
  assert.deepEqual((await project.usedBy('near/b.ts')).map((u) => u.path), ['near/a.ts', 'near/big.ts']);
});

test('only files that git does not ignore may be sent', async (t) => {
  const root = repo(t, { '.gitignore': 'private.ts\nlocal/\n', 'private.ts': '', 'a.ts': '' });
  const project = new Project(root, async () => []);
  assert.deepEqual(await Promise.all(['a.ts', 'new/b.ts', 'private.ts', 'local/new.ts', '.env', '../x.ts'].map((f) => project.canSend(f))), [true, true, false, false, false, false]);
});

test('nothing is listed or sent when git should know what to ignore but fails', async (t) => {
  for (const extra of ['.gitignore', 'sub/.gitignore', '.git']) {
    const root = repo(t, { 'a.ts': '', [extra]: 'broken' }, false);
    const project = new Project(root, async () => ['a.ts', extra]);
    assert.deepEqual(await project.files(), [], extra);
    assert.equal(await project.canSend('a.ts'), false, extra);
  }
  const plain = new Project(repo(t, { 'a.ts': '' }, false), async () => ['a.ts']);
  assert.equal(await plain.canSend('new.ts'), true);
});

test('links out of the project are not followed', async (t) => {
  const outside = repo(t, { 'leak.ts': "import '../a';" }, false);
  const root = repo(t, { 'a.ts': '' });
  fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
  const project = new Project(root, async () => []);
  assert.equal(await project.read('linked/leak.ts'), null);
  assert.equal(await project.canSend('linked/leak.ts'), false);
  assert.equal(await project.canSend('linked/new.ts'), false);
  assert.deepEqual(await project.usedBy('a.ts'), []);
});

test('letter case does not matter where the system ignores it', { skip: process.platform !== 'win32' }, async (t) => {
  const project = new Project(repo(t, { 'src/a.ts': '', 'b.ts': "import './src/a';" }), async () => []);
  assert.deepEqual((await project.usedBy('SRC/A.ts')).map((u) => u.path), ['b.ts']);
});
