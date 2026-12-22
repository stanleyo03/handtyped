import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writtenFiles } from '../src/core/shell.ts';

const cwd = path.resolve('/work/app');
const files = (command: string, tool: 'Bash' | 'PowerShell' = 'Bash') =>
  writtenFiles(tool, command, cwd).map((f) => (path.relative(cwd, f) || '.').replaceAll('\\', '/'));

test('redirects and heredocs', () => {
  assert.deepEqual(files("cat > index.html <<'EOF'\n<p>a > b.js</p>\nEOF\ncat >>styles.css << EOF\nx\nEOF"), ['index.html', 'styles.css']);
  assert.deepEqual(files('mkdir -p src && echo "x" > "src/my file.ts"'), ['src/my file.ts']);
  assert.deepEqual(files("cat <<-'EOF' | tee -a a.js b.js >/dev/null\n\tcode\n\tEOF"), ['a.js', 'b.js']);
});

test('commands that only read, run or discard output', () => {
  for (const c of [
    'npm test 2>&1 | tail -5', 'ls > /dev/null 2>&1', 'node a.js &>/dev/null', "grep -n '=> x' a.ts", 'echo "a > b.ts"',
    "sed -n '1,5p' a.ts", 'git commit -m "write > read"', 'node --test tests/app.test.js', 'cat a.ts # > b.ts',
    '[[ 3 > 2 ]]', 'cat a.ts b.ts',
  ]) assert.deepEqual(files(c), [], c);
});

test('in-place edits', () => {
  assert.deepEqual(files("sed -i 's/a/b/' a.ts src/b.ts"), ['a.ts', 'src/b.ts']);
  assert.deepEqual(files("sed -E -i.bak -e 's/a/b/' a.ts"), ['a.ts']);
  assert.deepEqual(files("perl -pi -e 's/a/b/' a.ts"), ['a.ts']);
  assert.deepEqual(files("grep -rl x src | xargs sed -i 's/a/b/'"), ['.']);
  assert.deepEqual(files('for f in a.ts b.ts; do sed -i s/a/b/ "$f"; done'), ['a.ts']);
});

test('patches', () => {
  assert.deepEqual(files("git apply <<'EOF'\ndiff\nEOF"), ['.']);
  assert.deepEqual(files('patch -p1 < x.diff'), ['.']);
  assert.deepEqual(files('git apply --check x.diff'), []);
});

test('copying in from outside counts; moving project files around does not', () => {
  assert.deepEqual(files('cp /elsewhere/gen.ts src/gen.ts'), ['src/gen.ts']);
  assert.deepEqual(files('mv a.ts b.ts'), []);
});

test('cd, variables and home are followed', () => {
  assert.deepEqual(files('cd src && cat > a.ts <<E\nx\nE'), ['src/a.ts']);
  assert.deepEqual(files('D=lib; echo x > "$D/a.ts"'), ['lib/a.ts']);
  assert.equal(writtenFiles('Bash', 'echo x > ~/a.ts', cwd)[0], path.join(os.homedir(), 'a.ts'));
  assert.deepEqual(files('echo x > "$UNSET_THING/a.ts"'), []);
});

test('Git Bash paths are understood on Windows', { skip: process.platform !== 'win32' }, () => {
  assert.equal(writtenFiles('Bash', 'echo x > /c/work/a.ts', cwd)[0], 'C:\\work\\a.ts');
  assert.equal(writtenFiles('Bash', 'echo x > /tmp/a.ts', cwd)[0], path.join(os.tmpdir(), 'a.ts'));
});

test('scripts that write to files named in the command', () => {
  assert.deepEqual(
    files("cat > /tmp/fix.py <<'EOF'\nimport sys\nfor f in sys.argv[1:]:\n    open(f,'w').write('x')\nEOF\npython /tmp/fix.py lessons.js app.js")
      .filter((f) => !f.startsWith('..')),
    ['lessons.js', 'app.js'],
  );
  assert.deepEqual(files("python - <<'EOF'\np='src/a.py'\nopen(p, 'w').write('x')\nEOF"), ['src/a.py']);
  assert.deepEqual(files(`node -e "require('fs').writeFileSync('a.js', 'x')"`), ['a.js']);
  assert.deepEqual(files(`python -c "print(open('a.py').read())"`), []);
});

test('PowerShell', () => {
  const ps = (c: string) => files(c, 'PowerShell');
  assert.deepEqual(ps("@'\nx > y.ts\n'@ | Set-Content -Path src\\a.ts -Encoding utf8"), ['src/a.ts']);
  assert.deepEqual(ps("'x' | Out-File a.ts"), ['a.ts']);
  assert.deepEqual(ps("Set-Content -Encoding utf8 a.ts 'x'"), ['a.ts']);
  assert.deepEqual(ps("Set-Content a.ts 'x'; Add-Content -LiteralPath 'b c.ts' 'y'"), ['a.ts', 'b c.ts']);
  assert.deepEqual(ps("'x' > a.ts"), ['a.ts']);
  assert.deepEqual(ps("[IO.File]::WriteAllText('a.ts', 'x')"), ['a.ts']);
  assert.deepEqual(ps('Get-Content a.ts | Select-Object -First 5; npm test 2>$null'), []);
});
