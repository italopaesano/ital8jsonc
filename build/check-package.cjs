// Checks the package people will install, not the sources: packs it, installs it in an
// empty project, and loads it with both `require` and `import`.
//
// `require` runs with ES module support for it switched off. Recent Node versions can
// `require` an ES module, but other tools cannot (Jest, for one), so without the flag a
// broken CommonJS build would go unnoticed.
//
// Then it uses the package from TypeScript, in the strictest way: `isolatedModules`, and checking its types too.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ital8jsonc-'));

/** Runs a file in the empty project and returns what it printed, parsed. */
function run(name, source, flags = []) {
	fs.writeFileSync(path.join(dir, name), source);
	const result = spawnSync(process.execPath, [...flags, name], { cwd: dir, encoding: 'utf8' });
	if (result.status !== 0) {
		throw new Error(`${name} failed on Node ${process.version} (exit ${result.status}):\n${result.stdout}${result.stderr}`);
	}
	return JSON.parse(result.stdout);
}

/** Runs an npm command; when it fails, the error carries its whole output. */
function npm(args, cwd) {
	const result = spawnSync(`npm ${args}`, { cwd, encoding: 'utf8', shell: true });
	if (result.status !== 0) {
		throw new Error(`npm ${args} failed (exit ${result.status}):\n${result.stdout}${result.stderr}`);
	}
}

function check(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
	console.log('ok - ' + message.split('\n')[0]);
}

try {
	npm(`pack --pack-destination "${dir}"`, root);
	const tarball = fs.readdirSync(dir).find(name => name.endsWith('.tgz'));
	fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "empty-project", "private": true }\n');
	npm(`install --offline --ignore-scripts --no-audit --no-fund "./${tarball}"`, dir);

	const installed = path.join(dir, 'node_modules', 'ital8jsonc');
	const files = fs.readdirSync(installed, { recursive: true })
		.map(name => name.split(path.sep).join('/'))
		.filter(name => fs.statSync(path.join(installed, name)).isFile());
	const expected = /^(package\.json|README\.md|LICENSE\.md|CHANGELOG\.md|lib\/(esm|cjs)\/(main\.js|main\.d\.ts|impl\/[\w-]+\.js)|lib\/cjs\/package\.json)$/;
	const extra = files.filter(name => !expected.test(name));
	check(extra.length === 0, `only the expected files are in the package\n  unexpected: ${extra.join(', ')}`);

	const probe = 'parse: m.parse(\'{ "a": [1, 2], /* note */ }\', [], { allowTrailingComma: true }), names: Object.keys(m).filter(n => n !== \'default\' && n !== \'__esModule\').sort()';
	const cjs = run('load.cjs', `const m = require('ital8jsonc'); console.log(JSON.stringify({ file: require.resolve('ital8jsonc'), ${probe} }));`, ['--no-experimental-require-module']);
	const esm = run('load.mjs', `import * as m from 'ital8jsonc'; console.log(JSON.stringify({ file: import.meta.resolve('ital8jsonc'), ${probe} }));`);
	for (const [how, loaded, folder] of [['require', cjs, 'cjs'], ['import', esm, 'esm']]) {
		check(loaded.file.split(path.sep).join('/').endsWith(`/lib/${folder}/main.js`), `${how} loads lib/${folder}\n  loaded: ${loaded.file}`);
		check(JSON.stringify(loaded.parse) === '{"a":[1,2]}', `${how} parses\n  result: ${JSON.stringify(loaded.parse)}`);
	}
	check(cjs.names.length > 0 && cjs.names.join() === esm.names.join(), `both export the same ${esm.names.length} names\n  require: ${cjs.names}\n  import:  ${esm.names}`);

	const enums = ['SyntaxKind', 'ScanError', 'ParseErrorCode'];
	const plain = run('enums.cjs', `const m = require('ital8jsonc'); console.log(JSON.stringify(${JSON.stringify(enums)}.map(name => typeof m[name])));`);
	check(plain.every(type => type === 'object'), `the enums are also there in JavaScript\n  found: ${plain}`);

	const source = `
import {
	DroppedComment, EditedText, EditErrorCode, InsertionOptions, insertValue, JsoncEditError, JsoncSyntaxError, parse, ParseError, ParseErrorCode, parseStrict,
	removeValue, renameKey, setValue, SyntaxKind
} from 'ital8jsonc';

const path = ['a', 0] as const;
const options: InsertionOptions = { before: 'b' };
const edited: EditedText = setValue('{}', path, 1, options);
const texts: string[] = [edited.text, insertValue('{}', ['a'], 1, { after: 'b' }).text, removeValue('{}', path).text, renameKey('{}', ['a'], 'b').text];
const dropped: DroppedComment[] = edited.droppedComments;

const errors: ParseError[] = [];
parse('{', errors, { allowUnquotedKeys: true });
const isMissing: boolean = errors.some(({ error }) => error === ParseErrorCode.CloseBraceExpected);
const kind: SyntaxKind = SyntaxKind.EOF;
try {
	parseStrict('{');
} catch (error) {
	const { line, column, code } = error as JsoncSyntaxError;
	const editCode: EditErrorCode = (error as JsoncEditError).code;
	texts.push(String(line + column), code, editCode);
}

// @ts-expect-error there is no such option
setValue('{}', ['a'], 1, { berfore: 'b' });
// @ts-expect-error only one of the two
setValue('{}', ['a'], 1, { before: 'b', after: 'b' });
// @ts-expect-error a path is an array
setValue('{}', 'a', 1);
export { dropped, isMissing, kind, texts };
`;
	const tsc = require.resolve('typescript/bin/tsc');
	for (const [name, module, moduleResolution] of [
		['use.mts', 'nodenext', 'nodenext'], ['use.cts', 'nodenext', 'nodenext'], ['use.ts', 'esnext', 'bundler'], ['use.ts', 'commonjs', 'node10']
	]) {
		fs.writeFileSync(path.join(dir, name), source);
		const compilerOptions = { noEmit: true, strict: true, isolatedModules: true, target: 'es2022', types: [], module, moduleResolution };
		fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [name] }));
		const result = spawnSync(process.execPath, [tsc, '-p', '.'], { cwd: dir, encoding: 'utf8' });
		check(result.status === 0, `TypeScript accepts it from ${name}, with ${module} and ${moduleResolution}\n${result.stdout}${result.stderr}`);
	}
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
} finally {
	fs.rmSync(dir, { recursive: true, force: true });
}
